/**
 * Text extraction for uploaded study material.
 *
 * Supported input: PDF, plain text/Markdown, Word (.docx and Word 97-2003
 * .doc), OpenDocument (.odt) and RTF (.rtf). Extraction NEVER executes,
 * renders or evaluates uploaded content - it only reads text out of the bytes
 * and returns plain strings.
 *
 * Two rules this module follows everywhere:
 *  1. Detect the format from the bytes, not the extension. Word happily saves
 *     RTF with a .doc name, and students rename files constantly; trusting the
 *     extension is what produces "corrupted file" errors for perfectly good
 *     files.
 *  2. Never fail silently. Every lossy outcome (a scanned page, a damaged text
 *     layer, a truncated document, a page-count cap) comes back as a warning
 *     that the UI shows.
 */
import path from 'node:path';
import { detectLanguage } from '../retrieval/tokenize.js';
import { docxToText, odtToText, legacyDocToText, rtfToText, detectDocumentFormat } from './office.js';
import { detectTables } from './tables.js';
import { renderPdfPages, countPageImages, canvasAvailable } from './render.js';
import { extractPdfFigures } from './figures.js';
import { mergeScriptRuns } from './mathtext.js';
import { repairBanglaSpacing } from './ocr.js';

const PAGE_LIMIT = 600;
const MAX_CHARS = 4_000_000;

/** Extensions we can actually read, used by the API and the UI. */
export const SUPPORTED_EXTENSIONS = [
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.docx',
  '.doc',
  '.docm',
  '.rtf',
  '.odt',
  '.png',
  '.jpg',
  '.jpeg',
];

/** Control chars, zero-width and bidi-override characters. */
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function normaliseText(input) {
  return String(input)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(ZERO_WIDTH, '')
    .replace(CONTROL, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Ratio of characters that indicate a broken encoding or a bad text layer. */
function damageRatio(text) {
  if (!text) return 1;
  const bad = (text.match(/[\uFFFD\u25A1]/g) ?? []).length;
  return bad / text.length;
}

/**
 * Detect the common legacy Bengali PDF font mapping failure.
 *
 * Some PDFs paint Bengali glyphs correctly but expose a non-Unicode text layer:
 * pre-base vowel signs appear before consonants (for example, "েদহ"), and
 * Latin glyph codes can be spliced into Bengali words. Those strings look like
 * Bengali to a language detector, so they used to be indexed as if they were
 * sound. This conservative check only flags repeated orthographically
 * impossible vowel placement or repeated mixed-script word fragments.
 */
export function hasLegacyBanglaMapping(input) {
  const text = String(input ?? '');
  const letters = (text.match(/[\u0985-\u09B9\u09DC-\u09DF\u09F0-\u09F1]/g) ?? []).length;
  if (letters < 40) return false;

  const leadingVowels = (text.match(/(?:^|[^\u0980-\u09FF])[\u09BE-\u09CC\u09D7\u09E2\u09E3](?=[\u0985-\u09B9\u09DC-\u09DF])/g) ?? []).length;
  const latinInsideBangla = (text.match(/[\u0980-\u09FF][A-Za-z][\u0980-\u09FF]/g) ?? []).length;
  return (leadingVowels >= 3 && leadingVowels / letters >= 0.003) || latinInsideBangla >= 2;
}

/** Find legacy-mapped pages in an already stored passage list. */
export function legacyBanglaPagesFromPassages(passages) {
  const pageText = new Map();
  const correctedPages = new Set();
  for (const passage of Array.isArray(passages) ? passages : []) {
    const pageNumber = Number(passage?.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) continue;
    if (passage.source === 'corrected') {
      correctedPages.add(pageNumber);
      continue;
    }
    if (passage.source === 'figure') continue;
    const chunks = pageText.get(pageNumber) ?? [];
    chunks.push({ index: Number(passage.index) || 0, text: String(passage.text ?? '') });
    pageText.set(pageNumber, chunks);
  }

  const pages = new Set();
  for (const [pageNumber, chunks] of pageText) {
    if (correctedPages.has(pageNumber)) continue;
    const text = chunks.sort((a, b) => a.index - b.index).map((chunk) => chunk.text).join('\n');
    if (hasLegacyBanglaMapping(text)) pages.add(pageNumber);
  }
  return pages;
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  let nul = 0;
  for (const byte of sample) if (byte === 0) nul += 1;
  return sample.length > 0 && nul / sample.length > 0.01;
}

/**
 * Decode a text file, honouring a byte-order mark and falling back to Windows
 * Notepad's 8-bit encodings when the bytes are not valid UTF-8.
 */
function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes('\uFFFD')) {
    // Not UTF-8 after all: read it as Windows-1252, which is what a Bangla or
    // accented file typed in an old editor will actually be.
    let fallback = '';
    for (const byte of buffer) {
      fallback +=
        byte >= 0x80 && byte <= 0x9f
          ? String.fromCharCode(
              [
                0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152,
                0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122,
                0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
              ][byte - 0x80],
            )
          : String.fromCharCode(byte);
    }
    return fallback;
  }
  return text;
}

async function loadPdfJs() {
  // The legacy build is the one that works under plain Node without a DOM.
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

/**
 * Whole-document summary (overview line) for a PDF, used by the summary
 * service to write the "Overview" lead sentence without asking the model.
 */
export async function pdfOverviewText(buffer) {
  const pdfjs = await loadPdfJs();
  // Keep the loading task, not just the document proxy: pdfjs v6 tears a PDF
  // down through the task. Opening a second task to destroy (as this used to)
  // left the first parsed document in memory until the process ended.
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => {});
    // If we cannot even open the PDF, fall back to an empty overview.
    return '';
  }
  const limit = Math.min(doc.numPages, 3);
  const parts = [];
  try {
    for (let pageNumber = 1; pageNumber <= limit; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = itemsToText(content.items);
      if (text) parts.push(text);
      page.cleanup();
    }
  } finally {
    await task.destroy().catch(() => {});
  }
  return normaliseText(parts.join('\n')).slice(0, 1400);
}

/**
 * Rebuild readable lines from pdfjs text items using their y positions.
 *
 * Joining every item with a space looks harmless on English PDFs, where one
 * item is usually a whole word. Bangla (and other scripts with many combining
 * glyphs) arrive as several items per word, so that join turned
 * "সালোকসংশ্লেষণ" into "সা েলা ক সং ে ষণ" and no search term could ever match
 * it. The gap between two items now decides: a real word space is wider than a
 * fraction of the font size, while glyphs inside one word sit next to each
 * other.
 */
/** Join the runs of one line into readable text. */
function joinLineParts(parts) {
  let text = '';
  let previous = null;
  for (const part of [...parts].sort((a, b) => a.x - b.x)) {
    if (previous && text && !/\s$/.test(text) && !/^\s/.test(part.str)) {
      const gap = part.x - (previous.x + previous.width);
      if (!part.script) {
        // A power or index belongs to the word before it, so the space after
        // one is judged against the exponent's own width, not the line's: the
        // next letter of H₂O sits as close as that, while "² = ..." keeps the
        // normal word gap.
        // 0.15em is wider than normal kerning and narrower than a word space.
        const limit = previous.script ? previous.size * 0.5 : previous.size * 0.15;
        if (gap > limit) text += ' ';
      }
    }
    text += part.str;
    previous = part;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function itemsToText(items) {
  const lines = new Map();
  for (const item of items) {
    if (typeof item?.str !== 'string') continue;
    const y = Math.round((item.transform?.[5] ?? 0) * 2) / 2;
    const line = lines.get(y) ?? [];
    line.push({
      x: item.transform?.[4] ?? 0,
      width: Number(item.width) || 0,
      // The text matrix's vertical scale is the font size for horizontal text.
      size: Math.hypot(item.transform?.[2] ?? 0, item.transform?.[3] ?? 0) || item.height || 10,
      str: item.str,
    });
    lines.set(y, line);
  }

  const grouped = [...lines.entries()]
    .sort((a, b) => b[0] - a[0]) // PDF y grows upward
    .map(([y, parts]) => ({
      y,
      parts: parts.sort((a, b) => a.x - b.x),
      size: parts.reduce((max, part) => Math.max(max, part.size), 0),
    }));

  // A power or an index is drawn as its own smaller run, often on a slightly
  // different baseline. Reattach it so "E = mc" and "2" read as one equation
  // rather than two unrelated lines.
  return mergeScriptRuns(grouped)
    .map((line) => joinLineParts(line.parts))
    .filter((line) => line.length > 0)
    .join('\n');
}

async function extractPdf(buffer, { ocr = null, figures = null, onProgress = null } = {}) {
  const warnings = [];
  const pdfjs = await loadPdfJs();

  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false, // never eval font programs from an untrusted file
    useSystemFonts: false,
    disableFontFace: true,
    // Silences pdfjs's own console chatter; real errors still throw.
    verbosity: 0,
  });

  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = err?.name ?? '';
    if (name === 'PasswordException') {
      throw Object.assign(new Error('This PDF is password protected.'), {
        code: 'pdf_encrypted',
      });
    }
    if (name === 'InvalidPDFException') {
      throw Object.assign(new Error('This file is not a readable PDF.'), { code: 'pdf_invalid' });
    }
    throw err;
  }

  const pageCount = doc.numPages;
  const pages = [];
  const tables = [];
  const pagesWithoutText = [];
  const legacyBanglaPages = [];
  const imagePages = [];
  const imageCountByPage = new Map();
  let imageCount = 0;

  try {
    const limit = Math.min(pageCount, PAGE_LIMIT);
    if (pageCount > PAGE_LIMIT) {
      warnings.push({
        code: 'page_limit',
        message: `Only the first ${PAGE_LIMIT} of ${pageCount} pages were indexed.`,
      });
    }
    for (let pageNumber = 1; pageNumber <= limit; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      // A table's cells are pulled out of the plain text, so they are cited as
      // a table instead of being read as a broken sentence.
      const { tables: pageTables, tableItemIndexes } = detectTables(content.items, pageNumber);
      const plainItems = tableItemIndexes.size > 0
        ? content.items.filter((item, index) => !tableItemIndexes.has(index))
        : content.items;
      const text = normaliseText(repairBanglaSpacing(itemsToText(plainItems)));
      const tableText = pageTables.flatMap((table) => table.rows.flat()).join(' ');
      if (hasLegacyBanglaMapping(`${text}\n${tableText}`)) legacyBanglaPages.push(pageNumber);
      if (text) pages.push({ pageNumber, text, source: 'text' });
      else if (pageTables.length === 0) pagesWithoutText.push(pageNumber);
      for (const table of pageTables) tables.push(table);

      // Per-page progress. Reading page 300 of a 400-page book used to look
      // like a frozen request with no way to tell it apart from a failure.
      if (onProgress) await onProgress({ stage: 'reading', page: pageNumber, pageCount: limit });

      const images = await countPageImages(page, pdfjs);
      imageCountByPage.set(pageNumber, images);
      if (images > 0) {
        imageCount += images;
        imagePages.push(pageNumber);
      }
      page.cleanup();
    }
  } finally {
    // pdfjs v6 exposes teardown on the loading task, not on the document proxy.
    // Releasing it matters: the parsed document holds the whole file in memory.
    await task.destroy().catch(() => {});
  }

  const ocrInfo = {
    applied: false,
    pages: [],
    languages: ocr?.languages ?? null,
    confidence: null,
    failed: [],
    lowConfidencePages: [],
    legacyBanglaPages,
    recoveredLegacyBanglaPages: [],
    unresolvedLegacyBanglaPages: [],
  };
  const minConfidence = Number.isFinite(ocr?.minConfidence) ? ocr.minConfidence : 60;

  // A page with neither text nor an embedded image is blank (or vector-only).
  // Rendering and OCRing it wastes seconds and then reports a false failure.
  const blankPages = pagesWithoutText.filter((pageNumber) => (imageCountByPage.get(pageNumber) ?? 0) === 0);
  const scannedPages = pagesWithoutText.filter((pageNumber) => (imageCountByPage.get(pageNumber) ?? 0) > 0);
  const pagesNeedingOcr = [...new Set([...scannedPages, ...legacyBanglaPages])].sort((a, b) => a - b);
  if (blankPages.length > 0) {
    warnings.push({
      code: 'blank_page',
      message: `Page(s) ${blankPages.join(', ')} have no text layer and no embedded image. They look blank and were not OCR-processed.`,
    });
  }
  if (pagesNeedingOcr.length > 0 && ocr) {
    if (!ocr.enabled) {
      warnings.push({
        code: 'ocr_disabled',
        message: legacyBanglaPages.length > 0
          ? `OCR is off. The Bengali text layer on page(s) ${legacyBanglaPages.join(', ')} uses an unreliable legacy font mapping.`
          : 'This PDF has pages with no text layer, and OCR is turned off on this server. Those pages cannot be searched until OCR is enabled.',
      });
    } else {
      const wanted = pagesNeedingOcr.slice(0, ocr.maxPages);
      if (onProgress) await onProgress({ stage: 'ocr', page: 0, pageCount: wanted.length });
      if (pagesNeedingOcr.length > wanted.length) {
        warnings.push({
          code: 'ocr_page_limit',
          message: `Only the first ${wanted.length} of ${pagesNeedingOcr.length} scanned or unreadable pages were OCR-processed (limit OCR_MAX_PAGES).`,
        });
      }
      const rendered = await renderPdfPages(buffer, {
        pageNumbers: wanted,
        scale: ocr.scale ?? 2,
        maxPages: ocr.maxPages,
      });
      if (!rendered.available) {
        warnings.push({
          code: 'ocr_unavailable',
          message: 'The OCR renderer is not installed on this server, so scanned or unreadable pages could not be read.',
        });
      } else {
        const recognition = await ocr.recognizeMany(
          rendered.pages,
          onProgress
            ? {
                onPage: async ({ done, total }) => {
                  await onProgress({ stage: 'ocr', page: done, pageCount: total });
                },
              }
            : undefined,
        );
        const pagesByNumber = new Map(pages.map((page) => [page.pageNumber, page]));
        const legacySet = new Set(legacyBanglaPages);
        for (const result of recognition.results) {
          const confidence = Math.round(result.confidence);
          const text = normaliseText(repairBanglaSpacing(result.text));
          const isLegacyPage = legacySet.has(result.pageNumber);
          if (confidence < minConfidence) ocrInfo.lowConfidencePages.push(result.pageNumber);

          if (isLegacyPage) {
            const original = pagesByNumber.get(result.pageNumber)?.text ?? '';
            const sourceBangla = (original.match(/[\u0980-\u09FF]/g) ?? []).length;
            const recognisedBangla = (text.match(/[\u0980-\u09FF]/g) ?? []).length;
            const enoughBangla = recognisedBangla >= Math.min(24, Math.max(8, Math.floor(sourceBangla * 0.2)));
            const usable = confidence >= minConfidence && enoughBangla && !hasLegacyBanglaMapping(text);
            if (!usable) {
              ocrInfo.failed.push(result.pageNumber);
              continue;
            }
            const existing = pagesByNumber.get(result.pageNumber);
            if (existing) {
              existing.text = text;
              existing.source = 'ocr';
              existing.ocrConfidence = confidence;
            } else {
              const page = { pageNumber: result.pageNumber, text, source: 'ocr', ocrConfidence: confidence };
              pages.push(page);
              pagesByNumber.set(result.pageNumber, page);
            }
            // Tables extracted from the same broken text layer must not survive
            // beside the corrected OCR reading.
            for (let index = tables.length - 1; index >= 0; index -= 1) {
              if (tables[index].pageNumber === result.pageNumber) tables.splice(index, 1);
            }
            ocrInfo.recoveredLegacyBanglaPages.push(result.pageNumber);
          } else {
            const page = { pageNumber: result.pageNumber, text, source: 'ocr', ocrConfidence: confidence };
            pages.push(page);
            pagesByNumber.set(result.pageNumber, page);
          }
          ocrInfo.pages.push(result.pageNumber);
        }
        ocrInfo.failed = [...new Set([...ocrInfo.failed, ...recognition.failed, ...rendered.failed])];
        const recovered = new Set(ocrInfo.recoveredLegacyBanglaPages);
        ocrInfo.unresolvedLegacyBanglaPages = legacyBanglaPages.filter((pageNumber) => !recovered.has(pageNumber));
        if (recognition.error === 'ocr_unavailable') {
          warnings.push({
            code: 'ocr_unavailable',
            message: 'The OCR engine is not available on this server, so scanned pages could not be read.',
          });
        }
        if (ocrInfo.pages.length > 0) {
          ocrInfo.applied = true;
          const confidence =
            recognition.results.reduce((sum, item) => sum + item.confidence, 0) / recognition.results.length;
          ocrInfo.confidence = Math.round(confidence);
          warnings.push({
            code: 'ocr_applied',
            message: `OCR read page(s) ${ocrInfo.pages.join(', ')} (${recognition.languages}). OCR text can contain errors; open the cited page to check it.`,
          });
          if (ocrInfo.lowConfidencePages.length > 0) {
            warnings.push({
              code: 'ocr_low_confidence',
              message: `OCR confidence is low on page(s) ${ocrInfo.lowConfidencePages.join(', ')}. Check those pages against the original image before relying on the text; the summary and answers use the OCR text as written.`,
            });
          }
        }
        if (recognition.available && ocrInfo.failed.length > 0) {
          warnings.push({
            code: 'ocr_failed',
            message: `OCR could not read page(s) ${ocrInfo.failed.join(', ')}. Those pages are not searchable.`,
          });
        }
      }
    }
  }

  if (legacyBanglaPages.length > 0) {
    if (ocrInfo.recoveredLegacyBanglaPages.length > 0) {
      warnings.push({
        code: 'legacy_bangla_ocr_replaced',
        pages: ocrInfo.recoveredLegacyBanglaPages,
        message: `OCR replaced the legacy Bengali text layer on page(s) ${ocrInfo.recoveredLegacyBanglaPages.join(', ')}. Check the cited page against the original before relying on it.`,
      });
    }
    const unresolved = ocrInfo.unresolvedLegacyBanglaPages.length > 0
      ? ocrInfo.unresolvedLegacyBanglaPages
      : legacyBanglaPages.filter((pageNumber) => !ocrInfo.recoveredLegacyBanglaPages.includes(pageNumber));
    if (unresolved.length > 0) {
      ocrInfo.unresolvedLegacyBanglaPages = unresolved;
      warnings.push({
        code: 'legacy_bangla_text_layer',
        pages: unresolved,
        message: `Page(s) ${unresolved.join(', ')} use a legacy Bengali font mapping. The text is not reliable and was kept for review, not AI answers.`,
      });
    }
  }

  // Figure extraction. This is a second, separate pass over the PDF: it needs
  // the operator list of each page, and it must never make an upload fail, so
  // every failure becomes a warning and an empty figure list.
  let figureInfo = { available: true, items: [], skipped: [], warnings: [], pages: [] };
  if (figures && figures.enabled !== false) {
    try {
      figureInfo = await extractPdfFigures(buffer, { limits: figures });
    } catch {
      figureInfo = {
        available: false,
        items: [],
        skipped: [],
        warnings: [
          {
            code: 'figures_unavailable',
            message: 'Figures in this PDF could not be extracted. Its text and tables are unchanged.',
          },
        ],
        pages: [],
      };
    }
    warnings.push(...figureInfo.warnings);
    const skippedReasons = {};
    for (const entry of figureInfo.skipped) skippedReasons[entry.reason] = (skippedReasons[entry.reason] ?? 0) + 1;
    if (figureInfo.skipped.length > 0) {
      warnings.push({
        code: 'figure_skipped',
        message: `${figureInfo.skipped.length} figure(s) could not be extracted (${Object.keys(skippedReasons).join(', ')}).`,
      });
    }
  }

  pages.sort((a, b) => a.pageNumber - b.pageNumber);
  const charCount = pages.reduce((sum, p) => sum + p.text.length, 0);
  // A table-only page has no plain text by design, but it does have content.
  if (charCount === 0 && tables.length === 0) {
    warnings.push({
      code: 'no_extractable_text',
      message: ocrInfo.applied
        ? 'OCR ran, but it found no readable text on these pages.'
        : 'No selectable text was found. This looks like a scanned or image-only PDF, so it needs OCR before it can be searched.',
    });
  }

  const damagedPages = pages.filter((page) => damageRatio(page.text) > 0.02).map((page) => page.pageNumber);
  if (damagedPages.length > 0) {
    warnings.push({
      code: 'poor_text_quality',
      pages: damagedPages,
      message: `The PDF text layer on page(s) ${damagedPages.join(', ')} is partly damaged, so those passages may look garbled.`,
    });
  }

  const unresolvedLegacy = new Set(ocrInfo.unresolvedLegacyBanglaPages ?? []);
  if (unresolvedLegacy.size > 0 && !warnings.some((warning) => warning.code === 'poor_text_quality' && warning.pages?.some((page) => unresolvedLegacy.has(page)))) {
    warnings.push({
      code: 'poor_text_quality',
      pages: [...unresolvedLegacy],
      message: `The Bengali text layer on page(s) ${[...unresolvedLegacy].join(', ')} could not be recovered reliably. Those passages were kept for review, not AI answers.`,
    });
  }

  return {
    kind: 'pdf',
    pageCount,
    pages,
    warnings,
    charCount,
    tables,
    images: { count: imageCount, pages: imagePages },
    ocr: ocrInfo,
    // `items` carry the crop bytes; ingestion stores them as blobs and keeps
    // only the record. Nothing here is described or sent anywhere.
    figures: {
      available: figureInfo.available,
      count: figureInfo.items.length,
      pages: figureInfo.pages,
      items: figureInfo.items,
    },
  };
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

function imageKind(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC)) return 'png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  return null;
}

/**
 * Read a photo or screenshot of notes. An image has no text layer at all, so
 * OCR is the only reader; without it the file is stored and the learner is told
 * plainly that it cannot be searched.
 */
async function extractImage(buffer, { ocr = null, onProgress = null } = {}) {
  const warnings = [];
  const ocrInfo = {
    applied: false,
    pages: [],
    languages: ocr?.languages ?? null,
    confidence: null,
    failed: [],
    lowConfidencePages: [],
  };
  const minConfidence = Number.isFinite(ocr?.minConfidence) ? ocr.minConfidence : 60;
  const pages = [];

  if (!ocr) {
    warnings.push({
      code: 'ocr_unavailable',
      message: 'Image files need OCR, and OCR is not enabled on this server. The image was kept, but it cannot be searched.',
    });
  } else if (!ocr.enabled) {
    warnings.push({
      code: 'ocr_disabled',
      message: 'OCR is turned off on this server, so this image cannot be read. Enable OCR to search it.',
    });
  } else {
    const canvas = await canvasAvailable();
    if (!canvas) {
      warnings.push({
        code: 'ocr_unavailable',
        message: 'The image decoder needed for OCR is not installed on this server, so the image cannot be read.',
      });
    } else {
      const recognition = await ocr.recognizeMany([{ pageNumber: 1, png: buffer }]);
      if (recognition.results.length > 0) {
        const text = normaliseText(recognition.results[0].text);
        pages.push({ pageNumber: 1, text, source: 'ocr', ocrConfidence: Math.round(recognition.results[0].confidence) });
        if (onProgress) await onProgress({ stage: 'ocr', page: 1, pageCount: 1 });
        ocrInfo.applied = true;
        ocrInfo.pages.push(1);
        ocrInfo.confidence = Math.round(recognition.results[0].confidence);
        if (ocrInfo.confidence < minConfidence) ocrInfo.lowConfidencePages.push(1);
        warnings.push({
          code: 'ocr_applied',
          message: `OCR read this image (${recognition.languages}). OCR text can contain errors; compare it with the original image.`,
        });
        if (ocrInfo.lowConfidencePages.length > 0) {
          warnings.push({
            code: 'ocr_low_confidence',
            message: `OCR confidence is low (${ocrInfo.confidence}). Compare the extracted text with the original image before relying on it.`,
          });
        }
      } else if (recognition.error === 'ocr_unavailable') {
        warnings.push({
          code: 'ocr_unavailable',
          message: 'The OCR engine is not available on this server, so the image could not be read.',
        });
      }
      if (recognition.available && recognition.failed.length > 0) {
        ocrInfo.failed = recognition.failed;
        warnings.push({ code: 'ocr_failed', message: 'OCR could not read text from this image.' });
      }
    }
  }

  const charCount = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (charCount === 0) {
    warnings.push({
      code: 'no_extractable_text',
      message: 'No readable text was found in this image.',
    });
  }

  return {
    kind: 'image',
    pageCount: 1,
    pages,
    warnings,
    charCount,
    tables: [],
    images: { count: 0, pages: [] },
    ocr: ocrInfo,
  };
}

/**
 * Split extracted document text into pages on the form feeds the readers emit.
 * A reader with no page information yields exactly one page, which keeps
 * citations honest instead of inventing page numbers.
 */
function textToPages(text) {
  return String(text)
    .split('\f')
    .map((pageText, index) => ({ pageNumber: index + 1, text: normaliseText(pageText) }))
    .filter((page) => page.text.length > 0);
}

function extractPlainText(buffer, filename) {
  const warnings = [];
  if (looksBinary(buffer)) {
    throw Object.assign(new Error('This file looks like a binary file, not plain text.'), {
      code: 'binary_not_text',
    });
  }
  const text = normaliseText(decodeText(buffer));

  if (!text) {
    warnings.push({ code: 'empty_document', message: 'This file contains no readable text.' });
  } else if (damageRatio(text) > 0.02) {
    warnings.push({
      code: 'poor_text_quality',
      message: 'This file is not valid UTF-8, so some characters could not be read correctly.',
    });
  }

  const kind = path.extname(filename).toLowerCase() === '.md' ? 'markdown' : 'text';
  return {
    kind,
    pageCount: 1,
    pages: text ? [{ pageNumber: 1, text }] : [],
    warnings,
    charCount: text.length,
  };
}

/**
 * Extract from one of the rich document formats, converting to the same page
 * structure a PDF produces so the rest of the pipeline needs no special cases.
 */
function extractRichDocument(buffer, format, filename) {
  const warnings = [];
  let text = '';
  let kind = format;

  switch (format) {
    case 'docx': {
      // .docm is the same container with macros, which we never execute.
      text = docxToText(buffer).text;
      kind = 'docx';
      warnings.push({
        code: 'docx_no_layout',
        message:
          'Word stores text, not pages, so page numbers come from the breaks Word last recorded. Sections without one are reported as a single page.',
      });
      break;
    }
    case 'odt': {
      text = odtToText(buffer).text;
      warnings.push({
        code: 'odt_no_layout',
        message: 'Page numbers in .odt files come from saved page breaks, not from the original layout.',
      });
      break;
    }
    case 'doc': {
      const result = legacyDocToText(buffer);
      text = result.text;
      warnings.push(...result.warnings);
      warnings.push({
        code: 'doc_formatting_lost',
        message:
          'The old .doc format stores formatting separately from text, so tables and headings may read as plain lines.',
      });
      break;
    }
    case 'rtf': {
      const result = rtfToText(buffer);
      text = result.text;
      warnings.push({
        code: 'rtf_formatting_lost',
        message: 'RTF formatting codes are not text, so emphasis and colours were not kept.',
      });
      break;
    }
    default:
      throw Object.assign(new Error(`Unsupported document format "${format}".`), { code: 'unsupported_type' });
  }

  const pages = textToPages(text);
  const charCount = pages.reduce((sum, page) => sum + page.text.length, 0);

  if (charCount === 0) {
    warnings.push({
      code: 'no_extractable_text',
      message: 'No text could be read out of this document. It may be empty or contain only images or drawings.',
    });
  } else if (damageRatio(text) > 0.02) {
    warnings.push({
      code: 'poor_text_quality',
      message: 'Part of this document could not be decoded cleanly, so some characters may look wrong.',
    });
  }

  return { kind, pageCount: Math.max(1, pages.length), pages, warnings, charCount };
}

/** Drop pages past the character budget, and say so. */
function applyCharLimit(result) {
  if (result.charCount <= MAX_CHARS) return result;
  const pages = [];
  let used = 0;
  for (const page of result.pages) {
    if (used >= MAX_CHARS) break;
    const remaining = MAX_CHARS - used;
    const text = page.text.length <= remaining ? page.text : page.text.slice(0, remaining);
    pages.push({ pageNumber: page.pageNumber, text });
    used += text.length;
  }
  return {
    ...result,
    pages,
    charCount: used,
    warnings: [
      ...result.warnings,
      {
        code: 'truncated',
        message: `This document is larger than the ${Math.round(MAX_CHARS / 1000)}k character indexing limit, so only its first part was indexed.`,
      },
    ],
  };
}

/** Dominant language of the document, from the text itself. */
function detectDocumentLanguage(result) {
  const sample = result.pages
    .slice(0, 20)
    .map((page) => page.text.slice(0, 4000))
    .join('\n');
  return detectLanguage(sample);
}

/** Declared as an Office document: the bytes have to back that up. */
const OFFICE_EXTENSIONS = new Set(['.docx', '.docm', '.doc', '.odt']);

function typeError(message) {
  return Object.assign(new Error(message), { code: 'unsupported_type' });
}

/**
 * Decide how to read the file from its bytes, and refuse anything whose content
 * contradicts its extension with a message that says how to fix it. Trusting
 * the extension alone is what turns a mislabelled file into a confusing
 * "corrupted document" error.
 */
function resolveFormat(buffer, ext, filename, mimeType) {
  const detected = detectDocumentFormat(buffer, ext);
  const looksZip = buffer.subarray(0, 2).toString('latin1') === 'PK';

  const rescueZip = () => {
    try {
      docxToText(buffer);
      return 'docx';
    } catch {
      try {
        odtToText(buffer);
        return 'odt';
      } catch {
        return null;
      }
    }
  };

  if (OFFICE_EXTENSIONS.has(ext)) {
    if (detected === 'doc') return 'doc';
    if (detected === 'odt') return 'odt';
    if (looksZip) {
      const rescued = rescueZip();
      if (rescued) return rescued;
      throw typeError(
        'This file is a ZIP archive, but not a Word or OpenDocument document (an installer or a spreadsheet looks similar). Upload the document itself.',
      );
    }
    const label = ext === '.odt' ? 'OpenDocument' : 'Word';
    throw typeError(
      `This file is named "${ext}" but does not contain a ${label} document. Re-export it as ${ext} and upload it again.`,
    );
  }

  // An image has no text layer, so it is only readable through OCR. Bytes are
  // checked, not just the name, for the same reason as the other formats.
  if (imageKind(buffer)) return 'image';
  if (IMAGE_EXTENSIONS.has(ext)) {
    throw typeError(
      `This file is named "${ext}" but does not contain a PNG or JPEG image. Re-export the image and upload it again.`,
    );
  }

  if (detected === 'zip') {
    const rescued = rescueZip();
    if (rescued) return rescued;
    throw typeError(
      'This file is a ZIP archive, but not a Word or OpenDocument document (an installer or a spreadsheet looks similar). Upload the document itself.',
    );
  }
  if (detected === 'doc' || detected === 'odt' || detected === 'rtf') return detected;

  // A file named .pdf that is not a PDF would otherwise be read as text and
  // indexed as garbage, so it is rejected with the real reason instead.
  if (ext === '.pdf' && detected !== 'pdf') {
    throw Object.assign(
      new Error('This file is named .pdf but does not contain PDF data, so its text could not be read.'),
      { code: 'pdf_invalid' },
    );
  }
  if (detected === 'pdf') return 'pdf';

  const isText = detected === 'text' || detected === 'markdown';
  if (!isText) {
    throw typeError(`Unsupported file type "${ext || mimeType || filename || 'unknown'}".`);
  }
  return detected;
}

/**
 * @param {{ buffer: Buffer, filename: string, mimeType?: string }} input
 * @returns {Promise<{kind:string,pageCount:number,pages:{pageNumber:number,text:string}[],warnings:{code:string,message:string}[],charCount:number,language:'en'|'bn'}>}
 */
export async function extractText({ buffer, filename, mimeType = '', ocr = null, figures = null, onProgress = null }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw Object.assign(new Error('The uploaded file is empty.'), { code: 'empty_file' });
  }

  const ext = path.extname(filename).toLowerCase();
  const format = resolveFormat(buffer, ext, filename, mimeType);
  const isPlain = format === 'text' || format === 'markdown';

  const result =
    format === 'pdf'
      ? await extractPdf(buffer, { ocr, figures, onProgress })
      : format === 'image'
        ? await extractImage(buffer, { ocr, onProgress })
        : isPlain
          ? extractPlainText(buffer, filename)
          : extractRichDocument(buffer, format, filename);

  // One shape for every format, so the ingest path never special-cases PDFs.
  const withExtras = {
    ...result,
    tables: result.tables ?? [],
    images: result.images ?? { count: 0, pages: [] },
    ocr: result.ocr ?? { applied: false, pages: [], languages: null, confidence: null, failed: [] },
    figures: result.figures ?? { available: true, count: 0, pages: [], items: [] },
  };

  const limited = applyCharLimit(withExtras);
  return { ...limited, language: detectDocumentLanguage(limited) };
}

export default extractText;
