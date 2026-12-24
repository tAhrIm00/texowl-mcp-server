// Talks to the backend that the TexOwl desktop app runs on this computer.
// TexOwl asks for this port first and uses a random one only when it is taken.
const DEFAULT_PORT = 18741;

const configuredPort = () => {
  const port = Number.parseInt(process.env.TEXOWL_PORT || '', 10);
  return port > 0 && port < 65536 ? port : DEFAULT_PORT;
};

export class TexOwlError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

export class TexOwlClient {
  constructor({ port = configuredPort() } = {}) {
    this.port = port;
    this.base = `http://127.0.0.1:${port}/api`;
  }

  async request(method, path, { json, form, raw = false } = {}) {
    // TexOwl requires this header on every change. It keeps web pages from
    // driving the app; a program the user runs on this computer may send it.
    const headers = { 'X-TexOwl': '1' };
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;

    let response;
    try {
      response = await fetch(this.base + path, { method, headers, body });
    } catch (error) {
      if (error?.cause?.code === 'ECONNREFUSED') {
        throw new TexOwlError(`TexOwl is not running (nothing answers on 127.0.0.1:${this.port}). Open the TexOwl app and try again. `
          + 'If it is already open, another program held its usual port when it started: close both and reopen TexOwl.');
      }
      throw new TexOwlError(`The request to TexOwl failed: ${error?.cause?.message || error.message}`);
    }

    if (raw && response.ok) return response;
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch {
        throw new TexOwlError(`Port ${this.port} answered with something that is not TexOwl's API.`, { status: response.status });
      }
    }
    if (!response.ok) {
      throw new TexOwlError(payload?.message || `TexOwl answered with status ${response.status}.`, { status: response.status, body: payload });
    }
    return payload;
  }

  async health() {
    const reply = await this.request('GET', '/health');
    if (!/texowl/i.test(reply?.message || '')) throw new TexOwlError(`The program on port ${this.port} is not TexOwl.`);
    return reply;
  }

  async texStatus() { return (await this.request('GET', '/tex/status')).data; }

  async listProjects() { return (await this.request('GET', '/projects')).data; }

  /** A project by id or by name (case-insensitive when that is unambiguous). */
  async findProject(reference) {
    const projects = await this.listProjects();
    const wanted = reference.trim();
    const byId = projects.find((p) => p.id === wanted);
    if (byId) return byId;
    let matches = projects.filter((p) => p.name === wanted);
    if (!matches.length) matches = projects.filter((p) => p.name.toLowerCase() === wanted.toLowerCase());
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new TexOwlError(`${matches.length} projects are called "${wanted}". Use an id instead: ${matches.map((p) => p.id).join(', ')}`);
    }
    const names = projects.slice(0, 20).map((p) => `"${p.name}"`).join(', ');
    throw new TexOwlError(`No TexOwl project is called "${wanted}". ${names ? `Projects: ${names}` : 'There are no projects yet.'}`);
  }

  async createProject(fields) { return (await this.request('POST', '/projects', { json: fields })).data; }

  async updateProject(id, fields) { return (await this.request('PUT', `/projects/${id}`, { json: fields })).data; }

  /** Every file of a project as a flat list of { path, size }. */
  async listFiles(id) {
    const tree = (await this.request('GET', `/projects/${id}/files`)).data;
    const files = [];
    const walk = (nodes) => {
      for (const node of nodes) {
        if (node.type === 'folder') walk(node.children);
        else files.push({ path: node.path, size: node.size });
      }
    };
    walk(tree);
    return files;
  }

  /** Text of a file with "\n" line ends, and the version a save must name. */
  async readText(id, path) {
    const response = await this.request('GET', `/projects/${id}/files/${encodePath(path)}`, { raw: true });
    if (!(response.headers.get('content-type') || '').includes('application/json')) {
      await response.body?.cancel();
      throw new TexOwlError(`${path} is not a text file.`);
    }
    const { data, version } = await response.json();
    return { content: data.replace(/\r\n/g, '\n'), version };
  }

  /**
   * TexOwl refuses the save when the file no longer has baseVersion. No
   * clientId is sent: with one, TexOwl would let this server overwrite its own
   * newer saves from an old version.
   */
  async saveText(id, path, content, baseVersion) {
    return this.request('PUT', `/projects/${id}/files/${encodePath(path)}`, { json: { content, baseVersion } });
  }

  async moveFile(id, from, to) {
    return this.request('PATCH', `/projects/${id}/files/${encodePath(from)}/move`, { json: { newPath: to } });
  }

  async deleteFile(id, path) { return this.request('DELETE', `/projects/${id}/files/${encodePath(path)}`); }

  async uploadFile(id, { bytes, name, folder }) {
    const form = new FormData();
    if (folder) form.append('path', folder);
    form.append('files', new Blob([bytes]), name);
    return this.request('POST', `/projects/${id}/files/upload`, { form });
  }

  async compile(id, options) {
    return (await this.request('POST', '/compile', { json: { projectId: id, ...options } })).data;
  }

  async pdf(id, { file, draft } = {}) {
    const query = new URLSearchParams();
    if (file) query.set('file', file);
    if (draft) query.set('draft', '1');
    const response = await this.request('GET', `/projects/${id}/pdf?${query}`, { raw: true });
    return new Uint8Array(await response.arrayBuffer());
  }

  async history(id, limit) { return (await this.request('GET', `/projects/${id}/history?limit=${limit}`)).data; }

  async diff(id, revision, path) {
    const query = path ? `?path=${encodeURIComponent(path)}` : '';
    return (await this.request('GET', `/projects/${id}/history/${encodeURIComponent(revision)}/diff${query}`)).data;
  }

  async saveVersion(id, label) { return (await this.request('POST', `/projects/${id}/history/checkpoints`, { json: { label } })).data; }

  async restore(id, revision, path) {
    return (await this.request('POST', `/projects/${id}/history/${encodeURIComponent(revision)}/restore`, { json: { path } })).data;
  }
}
