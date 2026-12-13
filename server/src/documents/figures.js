/**
 * Figure extraction (Phase 6, Stage 0).
 *
 * A figure is a picture inside a document. This module finds the pictures a
 * PDF draws and crops each one to its own small image, with the page number and
 * the source object name kept. It does NOT describe or understand a figure:
 * Stage 0 only extracts, re-encodes and stores. No network call is made.
 *
 * How it works:
 *  1. Walk the page's operator list and keep every image paint operator with
 *     the current transformation matrix, so the drawn rectangle is known.
 *  2. A page whose drawing is vector-only (a plotted chart) has no image
 *     operator. When such a page has few paths and almost no text, the whole
 *     page is offered as a labelled page crop instead.
 *  3. The page is rendered once at 2x and each rectangle is cropped out of it.
 *     Rendering is what decodes the embedded image, so this module never
 *     decodes an untrusted image itself (no decompression bomb of our own).
 *  4. Every crop is downscaled to a bounded size and re-encoded. A crop that
 *     cannot fit the limit is skipped with a reason, never sent huge.
 *
 * Limits are hard caps, not suggestions: they bound upload time and the size
 * of anything a later stage could send to a vision provider.
 */
import crypto from 'node:crypto';

/** Reject a crop region above this many pixels before allocating a canvas. */
export const MAX_CROP_PIXELS = 40_000_000;

/** Defaults; `config.figures` overrides them. */
export const FIGURE_LIMITS = Object.freeze({
  maxFigures: 20,
  maxPages: 60,
  minDrawnWidth: 120,
  minDrawnHeight: 90,
  maxSide: 1024,
  maxBytes: 900_000,
  padPoints: 6,
  renderScale: 2,
  vectorFallback: true,
  minPathOps: 5,
  maxTextCharsForVector: 120,
});

export const FIGURE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

let canvasPromise = null;

/** Load @napi-rs/canvas lazily: a deployment without it still reads text PDFs. */
async function loadCanvas() {
  if (!canvasPromise) {
    canvasPromise = import('@napi-rs/canvas')
      .then((module) => (typeof module.createCanvas === 'function' ? module : null))
      .catch(() => null);
  }
  return canvasPromise;
}

/** Multiply two PDF affine matrices: `first` then `second`. */
export function multiplyMatrix(first, second) {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

/**
 * The axis-aligned box covered by the unit square under `matrix`.
 * A rotated image yields a slightly larger box; that only adds white margin,
 * which is harmless for a figure.
 */
export function rectFromMatrix(matrix) {
  const [a, b, c, d, e, f] = matrix;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Read one page's operator list and return the drawn images plus a count of
 * path operators (used only to recognise a vector-only chart page).
 *
 * @param {{fnArray:number[], argsArray:any[][]}} operatorList
 * @param {object} OPS pdfjs operator constants
 * @returns {{images:{objectName:string,rect:object}[], pathOps:number}}
 */
export function collectPageImages(operatorList, OPS) {
  const images = [];
  const pathOps = new Set(
    [OPS.constructPath, OPS.fill, OPS.eoFill, OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke].filter(
      (value) => typeof value === 'number',
    ),
  );

  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let pathCount = 0;
  const fnArray = operatorList?.fnArray ?? [];
  const argsArray = operatorList?.argsArray ?? [];

  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] ?? [];
    if (fn === OPS.save) {
      stack.push(ctm);
    } else if (fn === OPS.restore) {
      if (stack.length > 0) ctm = stack.pop();
    } else if (fn === OPS.transform) {
      if (args.length >= 6 && args.slice(0, 6).every((n) => typeof n === 'number')) {
        ctm = multiplyMatrix(ctm, args.slice(0, 6));
      }
    } else if (fn === OPS.paintFormXObjectBegin) {
      // A form XObject has its own coordinate system; the matrix is relative
      // to the current one.
      stack.push(ctm);
      const matrix = Array.isArray(args[0]) ? args[0] : null;
      if (matrix && matrix.length >= 6) ctm = multiplyMatrix(ctm, matrix.slice(0, 6));
    } else if (fn === OPS.paintFormXObjectEnd) {
      if (stack.length > 0) ctm = stack.pop();
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintJpegXObject ||
      fn === OPS.paintInlineImageXObject
    ) {
      const inline = fn === OPS.paintInlineImageXObject;
      const objectName = inline ? 'inline' : typeof args[0] === 'string' ? args[0] : 'unknown';
      const rect = rectFromMatrix(ctm);
      // A tiny drawn image is a rule, a bullet, a spacer or a logo, not a
      // figure. The check is on the drawn size, which is what the learner sees.
      if (rect.width > 0 && rect.height > 0) images.push({ objectName, rect });
    } else if (pathOps.has(fn)) {
      pathCount += 1;
    }
  }

  return { images, pathOps: pathCount };
}

/**
 * Crop, downscale and re-encode one region of a rendered page.
 *
 * Returns `null` when the region cannot be turned into an acceptable image: it
 * is degenerate, too large to allocate, or still above the byte limit after
 * one downscale. A caller records that as a skipped figure with a reason.
 *
 * @param {any} canvasModule the loaded @napi-rs/canvas module
 * @param {any} sourceCanvas the rendered page
 * @param {{x:number,y:number,width:number,height:number}} box in source pixels
 * @param {object} limits
 */
export function encodeFigureCrop(canvasModule, sourceCanvas, box, limits = FIGURE_LIMITS) {
  const sx = Math.max(0, Math.floor(box.x));
  const sy = Math.max(0, Math.floor(box.y));
  const sw = Math.min(sourceCanvas.width - sx, Math.ceil(box.width));
  const sh = Math.min(sourceCanvas.height - sy, Math.ceil(box.height));
  if (sw < 8 || sh < 8) return null;
  if (sw * sh > MAX_CROP_PIXELS) return null;

  const largest = Math.max(sw, sh);
  let scale = Math.min(1, limits.maxSide / largest);
  let width = Math.max(1, Math.round(sw * scale));
  let height = Math.max(1, Math.round(sh * scale));

  const attempt = (w, h, type, quality) => {
    const canvas = canvasModule.createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    // A white background stops a transparent PNG from becoming black when it
    // is re-encoded as JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, w, h);
    return type === 'image/jpeg' ? canvas.toBuffer('image/jpeg', quality) : canvas.toBuffer('image/png');
  };

  let buffer = attempt(width, height, 'image/png');
  let mimeType = 'image/png';

  if (buffer.length > limits.maxBytes) {
    buffer = attempt(width, height, 'image/jpeg', 82);
    mimeType = 'image/jpeg';
  }
  if (buffer.length > limits.maxBytes) {
    // One more downscale, then give up. A figure that is still too big is
    // reported as skipped; it is never stored oversized.
    scale = Math.min(scale, 0.6) * 0.75;
    width = Math.max(1, Math.round(sw * scale));
    height = Math.max(1, Math.round(sh * scale));
    buffer = attempt(width, height, 'image/jpeg', 78);
    mimeType = 'image/jpeg';
  }
  if (buffer.length === 0 || buffer.length > limits.maxBytes) return null;

  return {
    buffer,
    mimeType,
    width,
    height,
    bytes: buffer.length,
    imageHash: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

function limitValue(limits, key) {
  const value = limits?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : FIGURE_LIMITS[key];
}

/**
 * Extract every figure from a PDF.
 *
 * @param {Buffer} buffer PDF bytes
 * @param {{limits?:object}} [options]
 * @returns {Promise<{
 *   available:boolean,
 *   items:{pageNumber:number,figureNumber:number,objectName:string,source:'raster'|'page',
 *     buffer:Buffer,mimeType:string,width:number,height:number,bytes:number,imageHash:string,
 *     duplicate:boolean,duplicateOf:string|null}[],
 *   skipped:{pageNumber:number,reason:string}[],
 *   warnings:{code:string,message:string}[],
 *   pages:number[],
 * }>}
 */
export async function extractPdfFigures(buffer, { limits = FIGURE_LIMITS } = {}) {
  const canvasModule = await loadCanvas();
  if (!canvasModule) {
    return {
      available: false,
      items: [],
      skipped: [],
      warnings: [
        {
          code: 'figures_unavailable',
          message: 'The image renderer is not installed on this server, so figures in this PDF could not be extracted.',
        },
      ],
      pages: [],
    };
  }

  const maxFigures = limitValue(limits, 'maxFigures');
  const maxPages = limitValue(limits, 'maxPages');
  const minDrawnWidth = limitValue(limits, 'minDrawnWidth');
  const minDrawnHeight = limitValue(limits, 'minDrawnHeight');
  const padPoints = limitValue(limits, 'padPoints');
  const renderScale = limitValue(limits, 'renderScale');
  const vectorFallback = limits?.vectorFallback !== false;
  const minPathOps = limitValue(limits, 'minPathOps');
  const maxTextCharsForVector = limitValue(limits, 'maxTextCharsForVector');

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
    return { available: true, items: [], skipped: [], warnings: [], pages: [] };
  }

  const items = [];
  const skipped = [];
  const warnings = [];
  const seenHashes = new Map();

  try {
    const pageLimit = Math.min(doc.numPages, maxPages);
    if (doc.numPages > maxPages) {
      warnings.push({
        code: 'figure_page_limit',
        message: `Only the first ${maxPages} of ${doc.numPages} pages were scanned for figures.`,
      });
    }

    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      if (items.filter((item) => !item.duplicate).length >= maxFigures) {
        warnings.push({
          code: 'figure_limit',
          message: `Only the first ${maxFigures} figures were extracted; the rest were left out of this document.`,
        });
        break;
      }

      let page;
      let operatorList;
      try {
        page = await doc.getPage(pageNumber);
        operatorList = await page.getOperatorList();
      } catch {
        skipped.push({ pageNumber, reason: 'unreadable_page' });
        page?.cleanup?.();
        continue;
      }

      let candidates;
      try {
        const collected = collectPageImages(operatorList, pdfjs.OPS);
        candidates = collected.images.map((image) => ({ ...image, source: 'raster' }));

        if (candidates.length === 0 && vectorFallback && collected.pathOps >= minPathOps) {
          let textChars = 0;
          try {
            const content = await page.getTextContent();
            textChars = (content.items ?? []).reduce(
              (sum, entry) => sum + (typeof entry?.str === 'string' ? entry.str.length : 0),
              0,
            );
          } catch {
            textChars = 0;
          }
          if (textChars <= maxTextCharsForVector) {
            const viewport = page.getViewport({ scale: 1 });
            candidates.push({
              objectName: 'page',
              source: 'page',
              rect: {
                x: 0,
                y: 0,
                width: viewport.width,
                height: viewport.height,
              },
            });
          }
        }
      } catch {
        skipped.push({ pageNumber, reason: 'unreadable_page' });
        page.cleanup();
        continue;
      }

      const usable = candidates.filter(
        (candidate) =>
          candidate.source === 'page' ||
          (candidate.rect.width >= minDrawnWidth && candidate.rect.height >= minDrawnHeight),
      );
      for (const candidate of candidates) {
        if (!usable.includes(candidate)) skipped.push({ pageNumber, reason: 'too_small' });
      }

      if (usable.length === 0) {
        page.cleanup();
        continue;
      }

      let rendered;
      try {
        const viewport = page.getViewport({ scale: renderScale });
        const canvas = canvasModule.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        rendered = { canvas, viewport };
      } catch {
        skipped.push({ pageNumber, reason: 'render_failed' });
        page.cleanup();
        continue;
      } finally {
        page.cleanup();
      }

      for (const candidate of usable) {
        if (items.filter((item) => !item.duplicate).length >= maxFigures) break;
        // The rect is in PDF points; the viewport maps points to canvas pixels.
        const corners = [
          [candidate.rect.x, candidate.rect.y],
          [candidate.rect.x + candidate.rect.width, candidate.rect.y],
          [candidate.rect.x, candidate.rect.y + candidate.rect.height],
          [candidate.rect.x + candidate.rect.width, candidate.rect.y + candidate.rect.height],
        ].map(([x, y]) => rendered.viewport.convertToViewportPoint(x, y));
        const xs = corners.map((point) => point[0]);
        const ys = corners.map((point) => point[1]);
        const pad = padPoints * renderScale;
        const box = {
          x: Math.min(...xs) - pad,
          y: Math.min(...ys) - pad,
          width: Math.max(...xs) - Math.min(...xs) + pad * 2,
          height: Math.max(...ys) - Math.min(...ys) + pad * 2,
        };

        const encoded = encodeFigureCrop(canvasModule, rendered.canvas, box, limits);
        if (!encoded) {
          skipped.push({ pageNumber, reason: 'too_large' });
          continue;
        }

        const figureNumber = items.length + 1;
        const duplicateOf = seenHashes.get(encoded.imageHash) ?? null;
        if (!duplicateOf) seenHashes.set(encoded.imageHash, figureNumber);
        items.push({
          pageNumber,
          figureNumber,
          objectName: candidate.objectName,
          source: candidate.source,
          ...encoded,
          duplicate: Boolean(duplicateOf),
          duplicateOf,
        });
      }
    }
  } finally {
    await task.destroy().catch(() => {});
  }

  const pages = [...new Set(items.map((item) => item.pageNumber))].sort((a, b) => a - b);
  return { available: true, items, skipped, warnings, pages };
}

export default { extractPdfFigures, collectPageImages, encodeFigureCrop };
