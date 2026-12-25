/**
 * Retrieval service.
 *
 * Owns the in-memory index. One index per learner, built lazily from that
 * learner's own ready materials only - a query can never reach another
 * learner's passages because the documents are never loaded into their index
 * in the first place. The learner filter is applied at build time, not at
 * query time, so it cannot be bypassed by a crafted request.
 *
 * Two signals, one gate:
 *
 *   BM25 (always on)  - keyword evidence. Its IDF-weighted coverage is the
 *                       honesty gate: if the material does not contain enough
 *                       of what the student asked, the question is refused.
 *   Vectors (optional) - Gemini passage embeddings, used to re-rank the
 *                       keyword hits and to find a close paraphrase whose words
 *                       differ from the notes. It can add a passage only when
 *                       the question's vocabulary was understood, and only at a
 *                       high similarity (config.embeddings.minSimilarity).
 *
 * If no embedding key is configured, the query embedding fails, or the quota
 * is exhausted, search silently stays on BM25 and says so in `retrievalMode`.
 * BM25 behaviour and its acceptance threshold are unchanged.
 */
import { buildIndex, searchIndex, buildSnippet, isGenericQueryTerm, isParticleLike, isComparisonQuery } from './bm25.js';
import {
  contentTokens,
  expandQuery,
  bilingualQueryAliases,
  bilingualAliasVocabulary,
  stem,
} from './tokenize.js';
import { cosineSimilarity } from '../ai/embeddings.js';
import { legacyBanglaPagesFromPassages } from '../documents/extract.js';

/** A rebuild may backfill vectors for this many passages at most. */
const MAX_BACKFILL = 400;
/** After a failed embedding call, do not retry every rebuild for this long. */
const BACKFILL_COOLDOWN_MS = 5 * 60 * 1000;

function passageText(passage) {
  return `${passage.heading ?? ''} ${passage.text}`.trim();
}

export function createRetrievalService({ store, config, logger, embedder = null }) {
  /** @type {Map<string, object>} */
  const caches = new Map();
  const inflight = new Map();
  // Bumped by invalidate(). A build that started before an upload finished
  // must not put its stale snapshot back into the cache.
  const generation = new Map();
  let backfillBlockedUntil = 0;
  // A repeated wording must not spend a second embedding call. Failed lookups
  // are not cached, so a recovered quota is picked up on the next search.
  const queryVectors = new Map();
  const QUERY_VECTOR_CACHE_MAX = 256;

  async function embedQuestion(text) {
    if (queryVectors.has(text)) return queryVectors.get(text);
    const vector = await embedder.embedQuery(text).catch(() => null);
    if (vector) {
      if (queryVectors.size >= QUERY_VECTOR_CACHE_MAX) {
        queryVectors.delete(queryVectors.keys().next().value);
      }
      queryVectors.set(text, vector);
    }
    return vector;
  }

  /**
   * Give passages that predate this feature (or whose upload happened while
   * the provider was down) a vector, and persist it so the work is paid once.
   * Capped and cooldown-guarded: a large library or a dead quota must not turn
   * every first search into a slow, failing call.
   */
  async function backfillVectors(learnerId, groups) {
    if (!embedder?.enabled) return;
    if (Date.now() < backfillBlockedUntil) return;

    const missing = groups
      .flatMap(({ material, passages }) =>
        passages
          .map((passage, index) => ({ material, passage, index }))
          .filter(({ passage }) => !Array.isArray(passage.embedding) || passage.embedding.length === 0),
      );
    if (missing.length === 0 || missing.length > MAX_BACKFILL) return;

    const byMaterial = new Map();
    for (const item of missing) {
      const list = byMaterial.get(item.material.id) ?? [];
      list.push(item);
      byMaterial.set(item.material.id, list);
    }

    for (const { material, passages } of groups) {
      const items = byMaterial.get(material.id);
      if (!items) continue;
      const vectors = await embedder.embedDocuments(items.map((item) => passageText(item.passage)));
      if (!vectors) {
        // Provider down or quota gone: stop for a while, keep BM25 working.
        backfillBlockedUntil = Date.now() + BACKFILL_COOLDOWN_MS;
        logger?.warn('passage embeddings unavailable, keeping BM25', { learnerId });
        return;
      }
      const entries = [];
      items.forEach((item, position) => {
        const vector = vectors[position];
        if (!Array.isArray(vector) || vector.length === 0) return;
        item.passage.embedding = vector;
        entries.push({ passageId: item.passage.id, position: item.index, passage: item.passage });
      });
      try {
        // Vector-only write: text, headings and positions stay untouched, and a
        // crash mid-write cannot erase a passage set.
        if (typeof store.savePassageVectors === 'function') {
          await store.savePassageVectors(material.id, entries);
        } else {
          await store.savePassages(material.id, passages);
        }
      } catch (err) {
        // The search can still use the in-memory vectors; persistence is an
        // optimisation, not a correctness requirement.
        logger?.warn('could not persist passage embeddings', { materialId: material.id, reason: err.message });
      }
    }
    logger?.info('passage embeddings backfilled', { learnerId, passages: missing.length });
  }

  async function build(learnerId, expectedGeneration) {
    const groups = (await store.allPassagesForLearner(learnerId)).map(({ material, passages }) => {
      // Detect legacy Bengali text in older stored materials too. They predate
      // the upload-time quarantine, but must still stay out of every answer
      // until OCR or a learner correction replaces their text.
      const legacyPages = legacyBanglaPagesFromPassages(passages);
      return {
        material,
        // Damaged text-layer pages stay stored for review, but must never enter
        // BM25, vector backfill, summaries, quizzes or AI Teacher context.
        passages: passages.filter(
          (passage) => passage.source !== 'quarantined' && !legacyPages.has(Number(passage.pageNumber)),
        ),
      };
    });
    await backfillVectors(learnerId, groups);

    const byId = new Map();
    const materialsById = new Map();
    const documents = [];
    const vectors = [];

    for (const { material, passages } of groups) {
      materialsById.set(material.id, material);
      for (const passage of passages) {
        byId.set(passage.id, { ...passage, material });
        documents.push({ ref: passage.id, text: passageText(passage) });
        if (Array.isArray(passage.embedding) && passage.embedding.length > 0) {
          vectors.push({ ref: passage.id, vector: passage.embedding });
        }
      }
    }

    const index = buildIndex(documents);
    const cache = {
      index,
      byId,
      materialsById,
      vectors,
      builtAt: new Date().toISOString(),
    };
    // Only publish if no upload/delete finished while this build was running.
    if ((generation.get(learnerId) ?? 0) === expectedGeneration) caches.set(learnerId, cache);
    logger?.debug('retrieval index built', {
      learnerId,
      materials: groups.length,
      passages: byId.size,
      embeddedPassages: vectors.length,
    });
    return cache;
  }

  async function getCache(learnerId) {
    const cached = caches.get(learnerId);
    if (cached) return cached;
    const running = inflight.get(learnerId);
    // One build, one embedding backfill per learner at a time. Two concurrent
    // searches used to embed the same passages twice.
    if (running) return running;
    const expectedGeneration = generation.get(learnerId) ?? 0;
    const promise = build(learnerId, expectedGeneration).finally(() => {
      if (inflight.get(learnerId) === promise) inflight.delete(learnerId);
    });
    inflight.set(learnerId, promise);
    return promise;
  }

  return {
    async invalidate(learnerId) {
      generation.set(learnerId, (generation.get(learnerId) ?? 0) + 1);
      caches.delete(learnerId);
      inflight.delete(learnerId);
    },

    async invalidateAll() {
      for (const learnerId of new Set([...caches.keys(), ...inflight.keys()])) {
        generation.set(learnerId, (generation.get(learnerId) ?? 0) + 1);
      }
      caches.clear();
      inflight.clear();
    },

    /**
     * @param {{learnerId:string, query:string, materialIds?:string[], topK?:number, minScore?:number}} params
     */
    async search({ learnerId, query, materialIds = null, topK, minScore }) {
      const cache = await getCache(learnerId);
      const k = topK ?? config.retrieval.topK;
      const threshold = minScore ?? config.retrieval.minScore;
      const allowed = materialIds && materialIds.length > 0 ? new Set(materialIds) : null;

      // Banglish/spelling variants are added only when the corpus actually uses
      // them, so an expansion can never invent a match or widen the query into
      // unknown vocabulary that would trip the refusal logic.
      const expansions = cache.index.N === 0
        ? []
        : [...expandQuery(query), ...bilingualQueryAliases(query)].filter((term) =>
            cache.index.df.has(stem(term)),
          );
      const effectiveQuery = expansions.length > 0 ? `${query} ${expansions.join(' ')}` : query;

      // Over-fetch, then apply the optional material filter, so selecting a
      // subset of documents does not silently return fewer passages than asked.
      const pool =
        cache.index.N === 0
          ? {
              results: [],
              candidates: [],
              queryTerms: [],
              unknownTerms: [],
              knownTerms: 0,
              vocabularyOk: true,
              reason: 'empty_index',
              maxBm25: 0,
              relatedTerms: [],
              unresolvedTerms: [],
              blockingTerms: [],
            }
          : searchIndex(cache.index, effectiveQuery, {
              topK: materialIds?.length ? Math.max(k * 4, k) : Math.max(k, 8),
              minScore: threshold,
              // A listed Bangla technical term is understood even when the corpus
              // spells it in Latin, so it must not count as unknown vocabulary.
              aliasTerms: bilingualAliasVocabulary(query),
            });

      // Vector signal. There is no keyword-vocabulary requirement here: a
      // Banglish question against Bangla notes shares no Latin word with the
      // corpus, and bridging that is the point of the vector. The clearance is
      // the similarity gate below (0.65, measured): a question the material does
      // not cover stays below it and is still refused. A question with no
      // content words at all is not embedded.
      let semanticUsed = false;
      const similarity = new Map();
      if (embedder?.enabled && cache.vectors.length > 0 && (pool.queryTerms?.length ?? 0) > 0 && cache.index.N > 0) {
        const queryVector = await embedQuestion(query);
        if (queryVector) {
          semanticUsed = true;
          for (const { ref, vector } of cache.vectors) {
            similarity.set(ref, cosineSimilarity(queryVector, vector));
          }
        }
      }

      // Keyword hits, with their vector score attached when available.
      const entries = new Map();
      for (const hit of pool.results) {
        const passage = cache.byId.get(hit.ref);
        if (!passage) continue;
        if (allowed && !allowed.has(passage.materialId)) continue;
        entries.set(hit.ref, {
          passage,
          coverage: hit.coverage,
          bm25: hit.bm25,
          bm25Rank: hit.rank,
          matchedTerms: hit.matchedTerms,
          semantic: similarity.has(hit.ref) ? similarity.get(hit.ref) : null,
          keyword: true,
        });
      }

      // Vector-only hits. The threshold is deliberately high: this path can add
      // a passage that BM25 did not accept, so a near miss must not slip in.
      //
      // A meaningful word the material has never seen ("choke" in "choke input
      // filter") is not a paraphrase gap: no passage in the library can cover
      // that concept. Vector similarity between two different filters is high,
      // so a semantic-only hit is refused while a key concept is missing.
      // Without this, enabling embeddings brought the Capacitor Filter passage
      // back for a Choke Input Filter question.
      const missingConcept = (pool.blockingTerms ?? []).length > 0;
      if (semanticUsed) {
        const semanticGate = config.embeddings?.minSimilarity ?? 0.65;
        for (const [ref, score] of similarity) {
          if (score < semanticGate || entries.has(ref)) continue;
          if (missingConcept) continue;
          const passage = cache.byId.get(ref);
          if (!passage) continue;
          if (allowed && !allowed.has(passage.materialId)) continue;
          entries.set(ref, {
            passage,
            coverage: 0,
            bm25: 0,
            bm25Rank: 0,
            matchedTerms: [],
            semantic: score,
            keyword: false,
          });
        }
      }

      const maxBm25 = [...entries.values()].reduce((max, entry) => Math.max(max, entry.bm25), 0);
      const semanticGate = config.embeddings?.minSimilarity ?? 0.65;
      const ranked = [...entries.values()].map((entry) => {
        const bm25Share = maxBm25 > 0 ? entry.bm25 / maxBm25 : 0;
        const semanticShare = entry.semantic == null ? 0 : Math.max(0, entry.semantic);
        // Hybrid: keyword evidence still carries most of the weight, so a
        // citation is never chosen on a vector hunch alone.
        const relevance = semanticUsed ? 0.6 * bm25Share + 0.4 * semanticShare : entry.bm25Rank;
        return {
          ...entry,
          bm25Share,
          relevance,
          match: entry.keyword
            ? entry.semantic != null && entry.semantic >= semanticGate
              ? 'both'
              : 'keyword'
            : 'semantic',
        };
      });

      ranked.sort(
        (a, b) =>
          b.relevance - a.relevance ||
          b.coverage - a.coverage ||
          (b.semantic ?? 0) - (a.semantic ?? 0),
      );

      // Distinctive-topic anchor: when the question contains a rare topic word
      // ("choke" in "choke input filter"), a passage that matches only the common
      // domain words (filter, input, output, dc) is about a different concept.
      // Keep keyword passages only when they match at least one of the rarest
      // non-generic query terms. Vector-only hits keep their own gate above.
      // An unindexed source-script spelling can be a known alias for a corpus
      // term (for example অ্যাকচুয়েটর -> actuator). Its synthetic OOV IDF is
      // high by definition, but it cannot anchor a passage whose matchedTerms
      // use the indexed spelling. Blocking unknown concepts are already rejected
      // by searchIndex; the ranking anchor should use only corpus-visible terms
      // and derivational matches.
      // Only tokens the corpus actually contains can anchor the ranking. A
      // derivational/alias match has no corpus IDF; using its synthetic OOV IDF
      // made that one word the sole "rarest term" and dropped the passage that
      // actually carried the matched word (the five closed-loop elements).
      const nonGeneric = [...new Set(pool.queryTerms ?? [])].filter(
        (token) =>
          !isParticleLike(token) &&
          !isGenericQueryTerm(token) &&
          cache.index.df.has(token),
      );
      const idfOf = (token) => cache.index.idf.get(token) ?? 0;
      const maxTopicIdf = nonGeneric.reduce((max, token) => Math.max(max, idfOf(token)), 0);
      const anchors = new Set(
        nonGeneric.filter((token) => maxTopicIdf > 0 && idfOf(token) >= maxTopicIdf * 0.75),
      );
      // A comparison ("open-loop vs closed-loop") needs the passage for each
      // side. Requiring the single rarest term drops the passage that covers
      // only the other side, so the anchor rule is skipped for comparisons.
      const comparison = isComparisonQuery(query);
      const focused = ranked.filter((entry) => {
        if (!entry.keyword) return true;
        if (anchors.size === 0 || comparison) return true;
        return (entry.matchedTerms ?? []).some((token) => anchors.has(token));
      });

      // Duplicate passages can enter the index twice (overlapping chunks or a
      // re-upload). Never show the same evidence twice or spend context on it.
      const seenText = new Set();
      const uniqueRanked = focused.filter((entry) => {
        const key = String(entry.passage.text ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 180);
        if (seenText.has(key)) return false;
        seenText.add(key);
        return true;
      });

      const results = uniqueRanked.slice(0, k).map((entry) => {
        const { passage } = entry;
        return {
          passageId: passage.id,
          materialId: passage.materialId,
          documentName: passage.documentName,
          pageNumber: passage.pageNumber,
          heading: passage.heading ?? null,
          text: passage.text,
          snippet: buildSnippet(passage.text, entry.matchedTerms),
          charCount: passage.charCount ?? passage.text.length,
          // Document-intelligence metadata for the citation viewer: was this
          // read by OCR, and is it a detected table?
          // 'ocr' text was read from an image, 'corrected' text was typed by
          // the student over the extracted page, 'figure' is a description of
          // a picture. Anything else is the document's own text layer.
          source: ['ocr', 'corrected', 'figure'].includes(passage.source) ? passage.source : 'text',
          kind: passage.kind === 'table' ? 'table' : 'text',
          ...(Number.isFinite(passage.ocrConfidence) ? { ocrConfidence: passage.ocrConfidence } : {}),
          // `score` stays the BM25 coverage the gate uses, so existing callers
          // and the UI keep their meaning. `relevance` is the hybrid ordering
          // value and `semantic` is the vector similarity behind it.
          score: Number(entry.coverage.toFixed(4)),
          relevance: Number(entry.relevance.toFixed(4)),
          semantic: entry.semantic == null ? null : Number(entry.semantic.toFixed(4)),
          match: entry.match,
          bm25: Number(entry.bm25.toFixed(4)),
          matchedTerms: entry.matchedTerms,
        };
      });

      return {
        results,
        queryTerms: pool.queryTerms,
        // Terms the corpus has never seen. Reported so the UI can honestly say
        // "your material never uses the word X" when a question is refused.
        unknownTerms: pool.unknownTerms ?? [],
        relatedTerms: pool.relatedTerms ?? [],
        unresolvedTerms: pool.unresolvedTerms ?? [],
        blockingTerms: pool.blockingTerms ?? [],
        knownTerms: pool.knownTerms ?? 0,
        vocabularyOk: pool.vocabularyOk ?? true,
        // Why the material was judged insufficient: empty_index,
        // no_content_terms, too_many_unknown_terms or no_passage_above_threshold.
        // A vector hit can answer a question the keyword side flagged, so the
        // reason is only reported when nothing was found.
        reason: results.length > 0 ? null : pool.reason ?? null,
        // Low-confidence keyword hits, offered as "closest passage in your notes".
        candidates: (pool.candidates ?? []).map((c) => {
          const passage = cache.byId.get(c.ref);
          if (!passage) return null;
          return {
            passageId: passage.id,
            documentName: passage.documentName,
            pageNumber: passage.pageNumber,
            score: Number(c.coverage.toFixed(4)),
          };
        }).filter(Boolean).filter((c) => !results.some((r) => r.passageId === c.passageId)),
        minScore: threshold,
        topK: k,
        // 'hybrid' only when a query vector was actually produced and compared.
        retrievalMode: semanticUsed ? 'hybrid' : 'bm25',
        semantic: {
          enabled: Boolean(embedder?.enabled),
          used: semanticUsed,
          model: embedder?.enabled ? embedder.model : null,
          minSimilarity: semanticGate,
          embeddedPassages: cache.vectors.length,
        },
        // Reported so the UI can say a query was widened by a known spelling
        // variant (the student's own wording is still what gets cited).
        queryExpansion: expansions,
        supported: results.length > 0,
        documentsSearched: cache.index.docCount,
        // Distinguishes "your material does not cover this" from "you have not
        // uploaded anything yet" - two very different things to tell a student.
        hasMaterials: cache.index.docCount > 0,
        searchedMaterialIds: allowed ? [...allowed] : [...cache.materialsById.keys()],
      };
    },

    async getPassage(learnerId, passageId) {
      const cache = await getCache(learnerId);
      return cache.byId.get(passageId) ?? null;
    },

    async listMaterials(learnerId) {
      const cache = await getCache(learnerId);
      return [...cache.materialsById.values()];
    },

    /** Every indexed passage for a learner, in stable order. Used by quiz generation. */
    async allPassages(learnerId, materialIds = null) {
      const cache = await getCache(learnerId);
      const allowed = materialIds && materialIds.length > 0 ? new Set(materialIds) : null;
      return [...cache.byId.values()].filter((p) => !allowed || allowed.has(p.materialId));
    },

    async stats(learnerId) {
      const cache = await getCache(learnerId);
      const terms = cache.index.df.size;
      return {
        indexedMaterials: cache.materialsById.size,
        indexedPassages: cache.byId.size,
        embeddedPassages: cache.vectors.length,
        retrievalMode: embedder?.enabled ? 'hybrid' : 'bm25',
        uniqueTerms: terms,
        builtAt: cache.builtAt,
      };
    },

    /** Cheap helper used by the health endpoint and the materials search UI. */
    termsFor(query) {
      return contentTokens(query);
    },

    /**
     * The indexed vocabulary of this learner, for spelling confidence.
     * Stems only: guessed words never enter the index, and the term corrector
     * compares stems the same way the index does.
     */
    async vocabulary(learnerId) {
      const cache = await getCache(learnerId);
      return [...cache.index.df.keys()];
    },
  };
}

export default createRetrievalService;
