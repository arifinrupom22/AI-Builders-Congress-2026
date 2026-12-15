/**
 * Manual correction of one extracted page, with re-chunking and re-indexing.
 *
 * OCR can read a scan fluently and still be wrong. A student who compares the
 * text with the original page must be able to fix it, and the fix has to reach
 * everything built on that page: retrieval, summaries and the AI Teacher.
 *
 * Two rules keep this honest:
 *   - the original extracted text is kept on the material record, so the app
 *     can always show what the scan produced beside what the student typed,
 *   - only the corrected page is replaced. Every other page, table and figure
 *     passage is untouched.
 */
import AppError from '../errors.js';
import { chunkPages } from './chunk.js';

/** One corrected page may hold this much text. */
export const MAX_PAGE_TEXT_CHARS = 40000;

/** The text of one page, as it currently stands, in reading order. */
export function pageTextOf(passages, pageNumber) {
  return (Array.isArray(passages) ? passages : [])
    .filter((passage) => Number(passage?.pageNumber) === pageNumber && passage?.source !== 'figure')
    .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
    .map((passage) => String(passage.text ?? ''))
    .join('\n\n');
}

/**
 * Replace one page's text, re-chunk it and re-index the document.
 *
 * @returns {Promise<{material:object, passages:object[], originalText:string, correctedPassages:number}>}
 */
export async function correctPageText({
  store,
  retrieval = null,
  config = null,
  logger = null,
  learnerId,
  materialId,
  pageNumber,
  text,
  embedder = null,
}) {
  const material = await store.getMaterial(materialId, learnerId);
  if (!material) throw AppError.notFound('That material is not in your library.');

  const pageCount = Number(material.pageCount) || 0;
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw AppError.badRequest('Give a page number of 1 or more.');
  }
  if (pageCount > 0 && pageNumber > pageCount) {
    throw AppError.badRequest(`This document has ${pageCount} page(s), so page ${pageNumber} does not exist.`);
  }

  const cleaned = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (cleaned.length > MAX_PAGE_TEXT_CHARS) {
    throw AppError.badRequest(`One page can hold at most ${MAX_PAGE_TEXT_CHARS} characters. Split the text or correct it in two steps.`);
  }

  const current = await store.readPassages(materialId);
  // A page corrected twice keeps the text the reader first produced, not the
  // student's earlier correction: "original" must always mean the machine's
  // output, never a previous edit.
  const previousOriginal = current.find(
    (passage) => Number(passage.pageNumber) === pageNumber && typeof passage.pageOriginalText === 'string',
  )?.pageOriginalText;
  const originalText = previousOriginal ?? pageTextOf(current, pageNumber);

  // Everything except this page's own text and table passages is kept. Figure
  // passages stay: a description of a picture is not the page's text.
  const kept = current.filter(
    (passage) => Number(passage.pageNumber) !== pageNumber || passage.source === 'figure',
  );

  const corrected = cleaned
    ? chunkPages([{ pageNumber, text: cleaned, source: 'corrected' }], {
        materialId,
        documentName: material.name,
      })
    : [];

  // The machine's original reading travels with the page, on its first chunk,
  // so the review panel can always show both versions. Keeping it here rather
  // than on the material record means the library list never carries page text.
  const correctedAt = new Date().toISOString();
  if (corrected.length > 0) {
    corrected[0].pageOriginalText = originalText;
    corrected[0].correctedAt = correctedAt;
  }

  // Vectors are optional. A failure here leaves the corrected text searchable by
  // keywords, which is a working mode, not an error.
  if (corrected.length > 0 && embedder?.enabled) {
    const vectors = await embedder
      .embedDocuments(corrected.map((passage) => `${passage.heading ?? ''} ${passage.text}`.trim()))
      .catch(() => null);
    if (vectors) {
      corrected.forEach((passage, index) => {
        if (Array.isArray(vectors[index]) && vectors[index].length > 0) passage.embedding = vectors[index];
      });
    } else {
      logger?.warn?.('corrected page embeddings unavailable; it stays keyword-searchable', {
        materialId,
        pageNumber,
      });
    }
  }

  const passages = [...kept, ...corrected].sort(
    (a, b) =>
      (Number(a.pageNumber) || 0) - (Number(b.pageNumber) || 0) ||
      (Number(a.index) || 0) - (Number(b.index) || 0) ||
      String(a.id).localeCompare(String(b.id)),
  );
  await store.savePassages(materialId, passages);

  const correctedPages = [...new Set([...(material.correctedPages ?? []), pageNumber])].sort((a, b) => a - b);
  const indexedPassages = passages.filter((passage) => passage.source !== 'quarantined');
  const charCount = indexedPassages.reduce(
    (sum, passage) => sum + (Number(passage.charCount) || String(passage.text ?? '').length),
    0,
  );
  const warnings = (material.warnings ?? []).flatMap((warning) => {
    if (!['poor_text_quality', 'legacy_bangla_text_layer'].includes(warning?.code) || !Array.isArray(warning.pages)) {
      return [warning];
    }
    const remaining = warning.pages.filter((page) => Number(page) !== pageNumber);
    return remaining.length > 0
      ? [{ ...warning, pages: remaining, message: `${warning.code === 'legacy_bangla_text_layer' ? 'Legacy Bengali text' : 'Damaged text'} still needs review on page(s) ${remaining.join(', ')}.` }]
      : [];
  });
  const ocr = material.ocr
    ? {
        ...material.ocr,
        lowConfidencePages: (material.ocr.lowConfidencePages ?? []).filter((page) => Number(page) !== pageNumber),
        unresolvedLegacyBanglaPages: (material.ocr.unresolvedLegacyBanglaPages ?? []).filter((page) => Number(page) !== pageNumber),
        failed: (material.ocr.failed ?? []).filter((page) => Number(page) !== pageNumber),
      }
    : material.ocr;
  const update = {
    passageCount: indexedPassages.length,
    charCount,
    correctedPages,
    correctedAt,
    warnings,
    ocr,
    // A page that was quarantined can now be answered from. Other quarantined
    // pages stay out of search until they are reviewed too.
    status: indexedPassages.length > 0 ? 'ready' : 'empty',
    error: indexedPassages.length > 0 ? null : material.error,
  };
  const updated = (await store.updateMaterial(materialId, learnerId, update)) ?? material;

  if (retrieval?.invalidate) await retrieval.invalidate(learnerId);

  logger?.info?.('page text corrected', {
    materialId,
    pageNumber,
    originalChars: originalText.length,
    correctedChars: cleaned.length,
    passageCount: passages.length,
  });

  return { material: updated, passages, originalText, correctedPassages: corrected.length };
}

export default correctPageText;
