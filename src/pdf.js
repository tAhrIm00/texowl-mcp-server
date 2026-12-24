// Renders PDF pages to PNG and extracts their text, using PDFium (WebAssembly).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { PDFiumLibrary } from '@hyzyla/pdfium';

let library = null;
const pdfium = () => {
  // The build copies pdfium.wasm next to the bundled server.
  library ??= PDFiumLibrary.init({ wasmBinary: new Uint8Array(fs.readFileSync(new URL('./pdfium.wasm', import.meta.url))).buffer });
  return library;
};

async function withDocument(bytes, work) {
  const document = await (await pdfium()).loadDocument(bytes);
  try { return await work(document); } finally { document.destroy(); }
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** An RGB PNG from RGBA pixels. */
export function encodePng(rgba, width, height) {
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    let to = y * stride + 1;
    let from = y * width * 4;
    for (let x = 0; x < width; x += 1, from += 4) {
      rows[to++] = rgba[from];
      rows[to++] = rgba[from + 1];
      rows[to++] = rgba[from + 2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const pageCount = (bytes) => withDocument(bytes, (document) => document.getPageCount());

const checkPages = (pages, count) => {
  const wrong = pages.filter((n) => n > count);
  if (wrong.length) throw new Error(`The PDF has ${count} page${count === 1 ? '' : 's'}; there is no page ${wrong.join(', ')}.`);
};

// Claude refuses tool results over about 1 MB, and base64 adds a third.
const MAX_IMAGE_BYTES = 650_000;

/** PNGs of the pages (1-based), made smaller until they fit in one reply. */
export function renderPages(bytes, pages, width) {
  return withDocument(bytes, async (document) => {
    const count = document.getPageCount();
    checkPages(pages, count);
    for (let target = width; ; target = Math.round(target * 0.75)) {
      const images = [];
      for (const number of pages) {
        const page = document.getPage(number - 1);
        const { originalWidth, originalHeight } = page.getOriginalSize();
        const image = await page.render({ width: target, height: Math.max(1, Math.round(target * (originalHeight / originalWidth))) });
        page.close();
        images.push({ page: number, png: encodePng(image.data, image.width, image.height) });
      }
      const total = images.reduce((sum, { png }) => sum + png.length, 0);
      if (total <= MAX_IMAGE_BYTES || target < 400) return { count, images, width: target };
    }
  });
}

export function extractText(bytes, pages) {
  return withDocument(bytes, (document) => {
    const count = document.getPageCount();
    const wanted = pages?.length ? pages : Array.from({ length: count }, (_, i) => i + 1);
    checkPages(wanted, count);
    return { count, pages: wanted.map((number) => ({ page: number, text: document.getPage(number - 1).getText().replace(/\r\n/g, '\n').trim() })) };
  });
}
