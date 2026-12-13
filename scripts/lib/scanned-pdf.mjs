/**
 * Minimal PDF writers for Phase 3 tests.
 *
 * These produce genuine PDF bytes:
 *   - an image-only page (a "scan"),
 *   - a page with both real text and an image,
 *   - an image file on its own.
 *
 * They exist so OCR, image detection and mixed-document handling are tested
 * against real files rather than a mock. No dependency beyond @napi-rs/canvas,
 * which the OCR renderer already needs.
 */
import zlib from 'node:zlib';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;

function escapeText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Draw lines onto a white page-sized canvas and return PNG bytes. */
export function renderTextPng(lines, { font = '30px sans-serif', width = 1240, height = 1754 } = {}) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#111111';
  ctx.font = font;
  lines.forEach((line, index) => {
    ctx.fillText(String(line), 60, 120 + index * 70);
  });
  return canvas.toBuffer('image/png');
}

/** Decode any supported image to raw RGB bytes for a PDF image XObject. */
async function imageRgb(png) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  const rgb = Buffer.alloc((data.length / 4) * 3);
  for (let i = 0, j = 0; i < data.length; i += 4) {
    rgb[j++] = data[i];
    rgb[j++] = data[i + 1];
    rgb[j++] = data[i + 2];
  }
  return { width: image.width, height: image.height, rgb };
}

/** Assemble numbered objects (with nulls filled) into a real PDF file. */
function serialisePdf(objects, { rootNum = 1, totalHint } = {}) {
  let file = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 0; i < objects.length; i += 1) {
    offsets[i] = Buffer.byteLength(file, 'latin1');
    file += `${i + 1} 0 obj\n`;
    file += objects[i].toString('latin1');
    file += '\nendobj\n';
  }
  const xref = Buffer.byteLength(file, 'latin1');
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, '0')} 00000 n \n`;
  file += table;
  file += `trailer\n<< /Size ${objects.length + 1} /Root ${rootNum} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

/**
 * @param {string[] | string[][]} pages one list of lines per page
 * @param {{font?:string}} options
 * @returns {Promise<Buffer>}
 */
export async function makeScannedPdf(pages, { font = '30px sans-serif' } = {}) {
  const pageLines = Array.isArray(pages[0]) ? pages : [pages];
  const images = [];
  for (const lines of pageLines) images.push(await imageRgb(renderTextPng(lines, { font })));

  const objects = [];
  const add = (buffer) => {
    objects.push(buffer);
    return objects.length;
  };
  const catalogNum = add(null);
  const pagesNum = add(null);
  const fontNum = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 'latin1'));

  const pageNums = [];
  for (const image of images) {
    const imageNum = add(null);
    const contentNum = add(null);
    const pageNum = add(null);
    pageNums.push(pageNum);

    const compressed = zlib.deflateSync(image.rgb);
    objects[imageNum - 1] = Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
        'latin1',
      ),
      compressed,
      Buffer.from('\nendstream', 'latin1'),
    ]);

    const content = `q ${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm /Im0 Do Q`;
    objects[contentNum - 1] = Buffer.from(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`, 'latin1');
    objects[pageNum - 1] = Buffer.from(
      `<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /XObject << /Im0 ${imageNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
      'latin1',
    );
  }

  objects[catalogNum - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesNum} 0 R >>`, 'latin1');
  objects[pagesNum - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNums.length} >>`, 'latin1');
  return serialisePdf(objects, { rootNum: catalogNum });
}

/** A page with a real text layer and an image on the same page. */
export async function makeMixedPdf(text, imageLines) {
  const image = await imageRgb(renderTextPng(imageLines));
  const objects = [];
  const add = (buffer) => {
    objects.push(buffer);
    return objects.length;
  };
  const catalogNum = add(null);
  const pagesNum = add(null);
  const fontNum = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 'latin1'));
  const imageNum = add(null);
  const contentNum = add(null);
  const pageNum = add(null);

  const compressed = zlib.deflateSync(image.rgb);
  objects[imageNum - 1] = Buffer.concat([
    Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
      'latin1',
    ),
    compressed,
    Buffer.from('\nendstream', 'latin1'),
  ]);

  const content = [
    `BT /F1 12 Tf 72 ${PAGE_HEIGHT - 60} Td (${escapeText(text)}) Tj ET`,
    `q 300 0 0 400 72 200 cm /Im0 Do Q`,
  ].join('\n');
  objects[contentNum - 1] = Buffer.from(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`, 'latin1');
  objects[pageNum - 1] = Buffer.from(
    `<< /Type /Page /Parent ${pagesNum} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /XObject << /Im0 ${imageNum} 0 R >> /Font << /F1 ${fontNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
    'latin1',
  );
  objects[catalogNum - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesNum} 0 R >>`, 'latin1');
  objects[pagesNum - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageNum} 0 R] /Count 1 >>`, 'latin1');
  return serialisePdf(objects, { rootNum: catalogNum });
}

/** A PNG file of rendered text, used to test image upload. */
export { GlobalFonts };
