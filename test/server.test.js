// Runs the built server against a real TexOwl backend with an empty data folder.
//   git clone https://github.com/MatilyLabs/TexOwl && (cd TexOwl/backend && npm ci)
//   TEXOWL_SOURCE=/path/to/TexOwl npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { encodePng } from '../src/pdf.js';

const source = process.env.TEXOWL_SOURCE;
const options = { skip: source ? false : 'set TEXOWL_SOURCE to a TexOwl checkout' };
const entry = path.resolve('dist/index.js');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-mcp-'));
let backend;
let mcp;
let port;

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address();
    server.close(() => resolve(free));
  });
});
const connect = async (onPort) => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...process.env, TEXOWL_PORT: String(onPort) } }));
  return client;
};
const call = async (name, args = {}, client = mcp) => {
  const result = await client.callTool({ name, arguments: args });
  return { error: Boolean(result.isError), text: result.content.find((c) => c.type === 'text')?.text, images: result.content.filter((c) => c.type === 'image') };
};
const ok = async (name, args) => {
  const result = await call(name, args);
  assert.equal(result.error, false, `${name}: ${result.text}`);
  return result;
};
const fails = async (name, args, pattern) => {
  const result = await call(name, args);
  assert.equal(result.error, true, `${name} should fail: ${result.text}`);
  assert.match(result.text, pattern);
};
const versionOf = (reply) => reply.text.match(/version (\S+)/)[1].replace(/\.$/, '');

before(async () => {
  if (!source) return;
  port = await freePort();
  backend = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(source, 'backend'), stdio: 'ignore',
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: path.join(scratch, 'data'), NODE_ENV: 'production' },
  });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  mcp = await connect(port);
});
after(async () => {
  await mcp?.close();
  backend?.kill();
  if (backend) await new Promise((r) => backend.once('exit', r));
  fs.rmSync(scratch, { recursive: true, force: true });
});

test('says so when TexOwl is not running', async () => {
  const lonely = await connect(await freePort());
  const result = await call('list_projects', {}, lonely);
  await lonely.close();
  assert.equal(result.error, true);
  assert.match(result.text, /TexOwl is not running/);
});

test('status and an empty project list', options, async () => {
  assert.match((await ok('texowl_status')).text, /TexOwl is running/);
  assert.match((await ok('list_projects')).text, /no projects yet/);
});

test('create, read, edit, compile, view', options, async () => {
  await ok('create_project', { name: 'Paper é', template: 'article' });
  assert.match((await ok('get_project', { project: 'paper é' })).text, /main\.tex/);
  const main = '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\nHello owl.\n\\input{parts/two words}\n\\end{document}\n';
  await fails('write_file', { project: 'Paper é', path: 'main.tex', content: main }, /already exists/);
  const version = versionOf(await ok('read_file', { project: 'Paper é', path: 'main.tex' }));
  await ok('write_file', { project: 'Paper é', path: 'main.tex', content: main, base_version: version });
  await fails('write_file', { project: 'Paper é', path: 'main.tex', content: 'x', base_version: 'stale' }, /changed in another window/);
  await ok('write_file', { project: 'Paper é', path: 'parts/two words.tex', content: 'Second part with $E=mc^2$.\n' });
  await ok('edit_file', { project: 'Paper é', path: 'main.tex', edits: [{ old_text: 'Hello owl.', new_text: 'Hello $&owl.' }] });
  assert.match((await ok('read_file', { project: 'Paper é', path: 'main.tex', start_line: 4, end_line: 4 })).text, /4\tHello \$&owl\./);
  await ok('edit_file', { project: 'Paper é', path: 'main.tex', edits: [{ old_text: 'Hello $&owl.', new_text: 'Hello brave owl.' }] });
  assert.match((await ok('search_project', { project: 'Paper é', query: 'BRAVE' })).text, /main\.tex:4/);
  const compiled = await ok('compile', { project: 'Paper é' });
  assert.match(compiled.text, /^Compiled/);
  assert.match(compiled.text, /PDF: 1 page\./);
  assert.match((await ok('read_pdf_text', { project: 'Paper é' })).text, /Hello brave owl/);
  const view = await ok('view_pdf', { project: 'Paper é' });
  assert.equal(view.images.length, 1);
  assert.equal(Buffer.from(view.images[0].data, 'base64').readUInt32BE(16), 1000);
  if (process.env.KEEP_PNG) fs.writeFileSync(process.env.KEEP_PNG, Buffer.from(view.images[0].data, 'base64'));
  await fails('view_pdf', { project: 'Paper é', pages: [9] }, /no page 9/);
});

test('edits are refused when they are ambiguous or do not match', options, async () => {
  await ok('write_file', { project: 'Paper é', path: 'notes.txt', content: 'a a\n' });
  await fails('edit_file', { project: 'Paper é', path: 'notes.txt', edits: [{ old_text: 'a', new_text: 'b' }] }, /occurs 2 times/);
  await fails('edit_file', { project: 'Paper é', path: 'notes.txt', edits: [{ old_text: 'a a', new_text: 'c' }, { old_text: 'zzz', new_text: 'b' }] }, /Edit 2.*Nothing was changed/);
  assert.match((await ok('read_file', { project: 'Paper é', path: 'notes.txt' })).text, /1\ta a/);
  await ok('edit_file', { project: 'Paper é', path: 'notes.txt', edits: [{ old_text: 'a', new_text: 'b', replace_all: true }] });
  await fails('read_file', { project: 'Paper é', path: '../../database.sqlite' }, /./);
});

test('compile errors name the file and line', options, async () => {
  await ok('write_file', { project: 'Paper é', path: 'broken.tex', content: '\\documentclass{article}\n\\begin{document}\n\\nosuchcommand\n\\end{document}\n' });
  const result = await ok('compile', { project: 'Paper é', file: 'broken.tex' });
  assert.match(result.text, /Errors \(\d+\):\n- broken\.tex:3/);
});

test('figures and PDF export', options, async () => {
  const figure = path.join(scratch, 'dot.png');
  fs.writeFileSync(figure, encodePng(new Uint8Array(16).fill(200), 2, 2));
  assert.match((await ok('add_figure', { project: 'Paper é', local_path: figure, folder: 'figures' })).text, /figures\/dot\.png/);
  await fails('add_figure', { project: 'Paper é', local_path: figure, folder: 'figures' }, /already exists/);
  await fails('add_figure', { project: 'Paper é', local_path: '/etc/passwd' }, /file types/);
  const target = path.join(scratch, 'out.pdf');
  await ok('export_pdf', { project: 'Paper é', destination: target });
  assert.equal(fs.readFileSync(target).subarray(0, 5).toString(), '%PDF-');
  await fails('export_pdf', { project: 'Paper é', destination: target }, /already exists/);
});

test('versions, moves, deletes and restores', options, async () => {
  const id = (await ok('save_version', { project: 'Paper é', label: 'Before' })).text.match(/\((\w+)\)/)[1];
  await ok('edit_file', { project: 'Paper é', path: 'main.tex', edits: [{ old_text: 'brave', new_text: 'tired' }] });
  assert.match((await ok('show_changes', { project: 'Paper é', version: id, path: 'main.tex' })).text, /\+Hello tired owl/);
  await ok('move_file', { project: 'Paper é', from: 'notes.txt', to: 'misc/notes.txt' });
  await ok('delete_file', { project: 'Paper é', path: 'misc/notes.txt' });
  assert.match((await ok('list_history', { project: 'Paper é' })).text, /\[Before\]/);
  await ok('restore_version', { project: 'Paper é', version: id });
  assert.match((await ok('read_file', { project: 'Paper é', path: 'main.tex' })).text, /brave/);
  assert.match((await ok('get_project', { project: 'Paper é' })).text, /- notes\.txt/);
});

test('project settings and names', options, async () => {
  await ok('update_project', { project: 'Paper é', name: 'Renamed', compiler: 'xelatex' });
  assert.match((await ok('list_projects')).text, /Renamed .*xelatex/);
  await fails('get_project', { project: 'Paper é' }, /Projects: "Renamed"/);
  await fails('update_project', { project: 'Renamed' }, /at least one/);
});
