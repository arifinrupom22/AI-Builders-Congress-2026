/**
 * PDF page rendering for OCR.
 *
 * A scanned PDF has no text layer, so the only way to read it is to draw the
 * page and recognise the image. Pages are rendered with pdfjs and encoded as
 * PNG by @napi-rs/canvas (MIT, prebuilt binary, no native build step).
 *
 * The import is lazy: a deployment without the optional canvas package still
 * starts and still reads text PDFs. OCR simply reports that it is unavailable.
 */

let canvasPromise = null;

async function loadCanvas() {
  if (!canvasPromise) {
    canvasPromise = import('@napi-rs/canvas')
      .then((module) => (typeof module.createCanvas === 'function' ? module : null))
      .catch(() => null);
  }
  return canvasPromise;
}

export async function canvasAvailable() {
  return Boolean(await loadCanvas());
}

/** The canvas module, or null when the optional package is missing. */
export async function loadCanvasModule() {
  return loadCanvas();
}

/**
 * Render selected pages to PNG.
 *
 * @param {Buffer} buffer PDF bytes
 * @param {{pageNumbers:number[], scale?:number, maxPages?:number}} options
 * @returns {Promise<{available:boolean, pages:{pageNumber:number, png:Buffer}[], failed:number[]}>}
 */
export async function renderPdfPages(buffer, { pageNumbers, scale = 2, maxPages = 10 } = {}) {
  const canvasModule = await loadCanvas();
  if (!canvasModule) return { available: false, pages: [], failed: [] };

  const wanted = [...new Set(pageNumbers)].slice(0, maxPages);
  if (wanted.length === 0) return { available: true, pages: [], failed: [] };

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => {});
    return { available: true, pages: [], failed: wanted };
  }

  const pages = [];
  const failed = [];
  try {
    for (const pageNumber of wanted) {
      try {
        const page = await doc.getPage(pageNumber);
        const viewport = page.getViewport({ scale });
        const canvas = canvasModule.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        pages.push({ pageNumber, png: canvas.toBuffer('image/png') });
        page.cleanup();
      } catch {
        failed.push(pageNumber);
      }
    }
  } finally {
    await task.destroy().catch(() => {});
  }
  return { available: true, pages, failed };
}

/**
 * Count image objects drawn on a page.
 *
 * This is detection, not understanding: the number says "there is a picture
 * here", and the page number says where. No label or description is invented.
 */
export async function countPageImages(page, pdfjs) {
  try {
    const operators = await page.getOperatorList();
    const { OPS } = pdfjs;
    let count = 0;
    for (const fn of operators.fnArray) {
      if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject || fn === OPS.paintInlineImageXObject) {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

export default { renderPdfPages, countPageImages, canvasAvailable };
