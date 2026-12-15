/**
 * Whole-document summary routes.
 *
 * A summary is generated on demand. When a material id is known, the result is
 * also saved against that material and the signed-in learner, so the notes can
 * be reopened later and regenerated in place. A saved summary is always scoped
 * to its owner: a foreign id answers 404 exactly as if it did not exist.
 */
import express from 'express';
import { z } from 'zod';
import AppError from '../errors.js';
import { parseBody } from './validate.js';
import { assertSafeId } from '../storage/store.js';
import { SUMMARY_LENGTHS, SUMMARY_STYLES, DEFAULT_SUMMARY_LENGTH } from '../ai/prompts.js';
import { cleanOcrText } from '../documents/ocr.js';
import { isUsefulKeyTerm } from '../ai/keyterms.js';

const summarySchema = z.object({
  materialIds: z.array(z.string().trim()).max(50).nullable().optional(),
  // Absent means "use the detail the student's class suggests"; an explicit
  // choice from the form still wins.
  length: z.enum(SUMMARY_LENGTHS.map((l) => l.id)).nullable().optional(),
  // What each summary section covers: the whole document, a chapter, a page
  // range, a topic, or exam-focused notes. Absent means the original behaviour.
  style: z.enum(SUMMARY_STYLES.map((s) => s.id)).default('overview'),
  // null means "use the language the material is written in".
  language: z.enum(['en', 'bn']).nullable().optional(),
  focus: z.string().trim().max(300).optional().default(''),
});

/**
 * Split one combined result into one record per document, so every material
 * keeps its own summary instead of one record that mixes several files.
 */
export function buildSavedSummaries({ learnerId, result, request }) {
  const records = [];
  const coverage = Array.isArray(result.coverage) ? result.coverage : [];
  const documents = Array.isArray(result.documents) ? result.documents : [];
  const pages = Array.isArray(result.pages) ? result.pages : [];
  const citations = Array.isArray(result.citations) ? result.citations : [];
  const keyTerms = Array.isArray(result.keyTerms) ? result.keyTerms : [];

  const targets = coverage.length > 0
    ? coverage
    : documents.map((name) => ({ materialId: null, documentName: name, pageCount: 0 }));

  for (const entry of targets) {
    const materialId = entry.materialId ?? null;
    if (!materialId) continue;
    const documentName = entry.documentName ?? 'Document';
    const ownPages = pages.filter((page) => page.documentId === materialId);
    const ownCitations = citations.filter((citation) => citation.materialId === materialId);
    // A one-document result can carry pages without a documentId (older store
    // rows). Those pages belong to that document.
    const pagesForDocument = ownPages.length > 0 ? ownPages : targets.length === 1 ? pages : [];
    const summary = pagesForDocument.map((page) => page.summary).filter(Boolean).join('\n\n') ||
      (targets.length === 1 ? result.summary : '');
    if (!summary) continue;

    records.push({
      learnerId,
      materialId,
      materialName: documentName,
      title: `Summary of ${documentName}`,
      summary,
      pages: pagesForDocument,
      citations: ownCitations,
      keyTerms: keyTerms.filter((term) => !term.documentName || term.documentName === documentName),
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      // The page uses one shape for a generated and a saved summary: an array
      // of per-document coverage entries.
      coverage: [entry],
      verification: result.verification ?? null,
      language: result.language ?? null,
      length: result.length ?? null,
      style: result.style ?? null,
      level: result.level ?? null,
      generationMode: result.generationMode ?? 'demo',
      provider: result.provider ?? null,
      provenance: result.provenance ?? '',
      stats: {
        documents: [documentName],
        passagesUsed: targets.length === 1 ? result.stats?.passagesUsed ?? 0 : ownCitations.length,
        summaryPages: pagesForDocument.length,
        pageCount: entry.pageCount ?? 0,
        processedPages: entry.processedPages ?? [],
        missingPages: entry.missingPages ?? [],
        reviewPages: entry.reviewPages ?? [],
      },
      request: {
        length: request.length ?? null,
        style: request.style ?? 'overview',
        language: request.language ?? null,
        focus: request.focus ?? '',
      },
    });
  }
  return records;
}

/**
 * Clean a saved summary written before OCR noise was filtered at the source,
 * so reopening an old summary does not show "A", "N" or watermark lines as
 * its citation excerpts or "ii", "গ" as key terms.
 */
export function sanitiseSavedSummary(record) {
  if (!record || typeof record !== 'object') return record;
  const cleanCitation = (citation) => {
    if (!citation || typeof citation !== 'object') return citation;
    if (citation.source !== 'ocr') return citation;
    return { ...citation, snippet: cleanOcrText(citation.snippet ?? '') };
  };
  const cleanKeyTerms = (terms) =>
    Array.isArray(terms) ? terms.filter((term) => isUsefulKeyTerm(term?.term)) : terms;
  return {
    ...record,
    citations: Array.isArray(record.citations) ? record.citations.map(cleanCitation) : record.citations,
    keyTerms: cleanKeyTerms(record.keyTerms),
    pages: Array.isArray(record.pages)
      ? record.pages.map((page) => ({
          ...page,
          citations: Array.isArray(page.citations) ? page.citations.map(cleanCitation) : page.citations,
        }))
      : record.pages,
  };
}

export function summaryRouter({ summaryService, store = null }) {
  const router = express.Router();

  router.post('/', async (req, res) => {
    const body = parseBody(summarySchema, req.body);
    const materialIds =
      body.materialIds && body.materialIds.length > 0
        ? body.materialIds.map((id) => assertSafeId(id, 'material id'))
        : null;

    const result = await summaryService.summarise({
      learnerId: req.learnerId,
      materialIds,
      length: body.length ?? null,
      language: body.language ?? null,
      focus: body.focus,
      style: body.style,
    });

    if (!result.ok) {
      return res.status(422).json({
        error: { code: result.code, message: result.message, requestId: req.id },
      });
    }

    // Save one summary per document. A failure to save must not lose the
    // summary the student just waited for; it is returned regardless.
    let saved = [];
    if (store && typeof store.saveSummary === 'function') {
      try {
        for (const record of buildSavedSummaries({
          learnerId: req.learnerId,
          result,
          request: body,
        })) {
          const row = await store.saveSummary(record);
          if (row) saved.push({ id: row.id, materialId: row.materialId, updatedAt: row.updatedAt });
        }
      } catch (err) {
        req.log?.warn?.('summary could not be saved', { message: err?.message ?? null });
      }
    }

    req.log.info('summary returned', {
      mode: result.generationMode,
      language: result.language,
      documents: result.stats.documents.length,
      passages: result.stats.passagesUsed,
      citations: result.citations.length,
      saved: saved.length,
    });

    return res.json({
      title: result.title,
      documents: result.documents,
      summary: result.summary,
      pages: result.pages,
      coverage: result.coverage ?? [],
      generationMode: result.generationMode,
      provider: result.provider,
      fallback: result.fallback,
      citations: result.citations,
      keyTerms: result.keyTerms,
      warnings: result.warnings,
      unsupportedQuotes: result.unsupportedQuotes,
      verification: result.verification,
      language: result.language,
      length: result.length,
      style: result.style,
      level: result.level,
      provenance: result.provenance,
      stats: result.stats,
      saved,
    });
  });

  /** The learner's saved summaries, newest first, without the long text. */
  router.get('/saved', async (req, res) => {
    if (!store || typeof store.listSavedSummaries !== 'function') {
      return res.json({ summaries: [] });
    }
    res.json({ summaries: await store.listSavedSummaries(req.learnerId) });
  });

  router.get('/saved/:id', async (req, res) => {
    if (!store || typeof store.getSavedSummary !== 'function') {
      throw AppError.notFound('That saved summary was not found.');
    }
    const id = assertSafeId(String(req.params.id), 'summary id');
    const summary = await store.getSavedSummary(id, req.learnerId);
    if (!summary) throw AppError.notFound('That saved summary was not found.');
    const { learnerId: _owner, ...safe } = summary;
    res.json({ summary: sanitiseSavedSummary(safe) });
  });

  router.delete('/saved/:id', async (req, res) => {
    if (!store || typeof store.deleteSavedSummary !== 'function') {
      throw AppError.notFound('That saved summary was not found.');
    }
    const id = assertSafeId(String(req.params.id), 'summary id');
    const removed = await store.deleteSavedSummary(id, req.learnerId);
    if (!removed) throw AppError.notFound('That saved summary was not found.');
    res.json({ deleted: true, summaryId: id });
  });

  router.get('/meta/options', (req, res) => {
    res.json({ lengths: SUMMARY_LENGTHS, styles: SUMMARY_STYLES, defaultLength: DEFAULT_SUMMARY_LENGTH });
  });

  return router;
}

export default summaryRouter;
