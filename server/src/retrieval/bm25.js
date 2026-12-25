/**
 * BM25 retrieval with IDF-weighted coverage gating.
 *
 * The scoring model is deliberately split into two numbers because they answer
 * two different questions:
 *
 *   coverage - "how much of what the student asked is actually present in this
 *               passage?" Weighted by IDF, so matching a rare technical term
 *               counts far more than matching a common one. This is the gate:
 *               if coverage is low, the material genuinely does not answer the
 *               question and we must say so instead of inventing an answer.
 *
 *   bm25     - "how well does this passage stand out among the candidates?"
 *               Used only to order passages that already passed the gate.
 *
 * Keeping them separate is what makes the "insufficient material" fallback
 * honest and testable rather than a vibe.
 */
import { contentTokens, stem, ROMANISED_BANGLA_WORDS } from './tokenize.js';

const K1 = 1.2;
const B = 0.75;

/**
 * Question and instruction words describe HOW to answer, not WHICH concept is
 * asked. They must not block retrieval when the material does not contain them
 * ("Explain the working principle..." rarely appears verbatim in notes). The
 * list is deliberately narrow: subject words such as process, function, energy
 * and structure are NOT generic because a student may ask about them directly.
 */
const GENERIC_QUERY_TERMS = [
  'explain', 'explanation', 'describe', 'description', 'define', 'definition', 'meaning', 'mean',
  'list', 'give', 'state', 'discuss', 'compare', 'comparison', 'difference', 'differences',
  'example', 'examples', 'advantage', 'advantages', 'disadvantage', 'disadvantages',
  'limitation', 'limitations', 'application', 'applications', 'component', 'components',
  'working', 'work', 'works', 'principle', 'principles', 'help', 'helps', 'produce', 'produces',
  'main', 'basic', 'overview', 'summary', 'summarise', 'summarize', 'detail', 'details',
  'step', 'steps', 'used', 'use', 'uses', 'purpose', 'role', 'briefly', 'short', 'simple',
  // Asking why something needs or requires a part is a relationship question,
  // not a new concept. "Why does a closed-loop system need feedback?" was
  // refused because "need" was absent from the notes.
  'need', 'needs', 'needed', 'require', 'requires', 'required', 'requirement', 'requirements',
  'word', 'words', 'sentence', 'sentences', 'easy', 'easily', 'simply', 'layman', 'own',
  'important', 'importance', 'significant', 'significance', 'function', 'functions',
  'purpose', 'purposes', 'duty', 'duties',
  'smooth', 'smoother', 'smoothly', 'better', 'good', 'work', 'working',
  'say', 'says', 'state', 'states', 'differ', 'different', 'difference', 'make', 'makes',
  'other', 'others', 'together', 'always', 'never', 'increase', 'decrease', 'faster', 'fast',
  'slower', 'slow', 'higher', 'lower', 'exchange', 'point', 'points', 'upload', 'uploaded',
  'note', 'notes', 'document', 'documents', 'page', 'pages', 'number', 'numbers',
  'construct', 'construction', 'constructed', 'build', 'built', 'structure', 'structured',
  'correct', 'incorrect', 'right', 'wrong', 'true', 'false', 'valid', 'really', 'actually',
  'differentiate', 'differentiating', 'distinguish', 'distinction', 'contrast', 'identify',
  'mention', 'enumerate', 'enlist', 'write', 'area', 'areas', 'aspect', 'aspects', 'type', 'types',
  'kind', 'kinds', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'first', 'second', 'third', 'year', 'years',
  // Task and meta words that ask about material rather than name a concept:
  // "What is the formula for X?", "Who introduced the term?", "four real-life
  // applications", "summarise the main concepts". Treating these as missing
  // concepts refused questions the notes plainly answer.
  'formula', 'formulas', 'equation', 'equations', 'derive', 'derived', 'derivation',
  'solve', 'solution', 'solutions', 'calculate', 'calculation', 'calculations',
  'introduce', 'introduced', 'introduces', 'introducing', 'introduction',
  'coin', 'coined', 'invent', 'invented', 'inventor', 'discover', 'discovered', 'discovery',
  'founder', 'founded', 'real', 'life', 'real-life', 'concept', 'concepts', 'idea', 'ideas', 'topic', 'topics',
  // Ordinary verbs and connectors in a natural question: "Why does atomicity
  // matter when a transaction fails halfway through?" names two concepts
  // (atomicity, transaction); the rest is question phrasing, not missing
  // vocabulary. Unknown forms still count when they could be concepts (for
  // example a technique name), but these never block an answerable question.
  'matter', 'matters', 'mattered', 'halfway', 'through', 'fail', 'fails', 'failed', 'failing',
  'failure', 'failures', 'happen', 'happens', 'happened', 'happening', 'occur', 'occurs', 'occurred',
  'finish', 'finishes', 'finished', 'complete', 'completes', 'completed', 'stop', 'stops', 'stopped',
  // Bangla instruction words
  'খারাপ', 'ভালো', 'ভাল', 'সঠিক', 'ভুল', 'ব্যাখ্যা', 'বর্ণনা', 'বলো', 'বলুন', 'লেখো', 'দাও', 'সাহায্য', 'কাজ', 'ভূমিকা', 'উদাহরণ',
  'সুবিধা', 'অসুবিধা', 'সীমাবদ্ধতা', 'ব্যবহার', 'প্রয়োগ', 'সংজ্ঞা', 'পরিচয়', 'মূল', 'প্রধান',
  'কাকে', 'কী', 'কি', 'কেন', 'কীভাবে', 'কিভাবে', 'কোন', 'কোনটি', 'লিখ', 'লিখুন', 'লেখ', 'বলে',
  // Banglish instruction words
  'bujhao', 'bujha', 'bolo', 'bolun', 'lekho', 'dao', 'udahoron', 'udaharan', 'kaj', 'kam',
  'sahajjo', 'subidha', 'dosh', 'boishisto', 'proyog', 'prayog', 'songkha', 'porichoy',
];

const COMPARISON_RE = /\b(?:difference|differences|compare|comparison|versus|vs\.?|distinguish|distinction|differentiate|differentiating|contrast)\b/i;

/** A comparison asks about two or more things, so both sides matter for retrieval. */
export function isComparisonQuery(query) {
  return COMPARISON_RE.test(String(query ?? ''));
}
const GENERIC_STEMS = new Set([...GENERIC_QUERY_TERMS, ...GENERIC_QUERY_TERMS.map((word) => stem(word))]);

/**
 * An unresolved topic word the material has never seen (and has no related form
 * of) is evidence that the specific concept is absent. Without this gate a
 * generic word like "filter" or "output" let a passage about a DIFFERENT
 * concept pass: "choke input filter" matched "capacitor filter" on
 * filter/input/output/dc and scored 1.00 while "choke" was silently ignored.
 */
const MISSING_TERM_WEIGHT = 1.5;
const MIN_RELATED_PREFIX = 4;
const PARTICLE_LIKE = new Set([...ROMANISED_BANGLA_WORDS, 'er', 'ar', 'kaj', 'kam']);

export function isParticleLike(token) {
  return PARTICLE_LIKE.has(token);
}

export function isGenericQueryTerm(token) {
  return GENERIC_STEMS.has(token);
}

function sharedPrefixLength(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return i;
}

/**
 * Are two stems derivationally related? English spelling changes the last
 * consonant ("absorption" vs "absorb" share "absor"), so the check is a long
 * common prefix rather than strict startsWith. The threshold is at least four
 * characters and 60% of the shorter word, which keeps choke/capacitor apart.
 */
function relatedPrefix(a, b) {
  const shorter = a.length <= b.length ? a.length : b.length;
  if (shorter < 3) return false;
  const shorterWord = a.length <= b.length ? a : b;
  const longerWord = shorterWord === a ? b : a;
  // Short words only match as a whole prefix ("fix" -> "fixe").
  if (shorter < MIN_RELATED_PREFIX) return longerWord.startsWith(shorterWord);
  const need = Math.max(MIN_RELATED_PREFIX, Math.ceil(shorter * 0.6));
  return sharedPrefixLength(a, b) >= need;
}

/**
 * Find a related word in the corpus vocabulary ("absorption" -> "absorb",
 * "absorbs"). Conservative: it bridges inflections and derivations, never
 * unrelated words that merely share a few letters.
 */
function relatedVocabularyToken(index, token) {
  if (!token || token.length < 3) return null;
  const vocabulary = index.vocabulary ?? [];
  let best = null;
  let bestLength = 0;
  for (const vocab of vocabulary) {
    if (vocab === token) continue;
    if (!relatedPrefix(token, vocab)) continue;
    const shared = Math.min(token.length, vocab.length);
    if (shared > bestLength) {
      best = vocab;
      bestLength = shared;
    }
  }
  return best;
}

/** A related form of `token` that this passage actually contains. */
function relatedTokenInMap(token, tfMap) {
  if (!token || token.length < 3) return null;
  let best = null;
  let bestLength = 0;
  for (const vocab of tfMap.keys()) {
    if (vocab === token) continue;
    if (!relatedPrefix(token, vocab)) continue;
    const shared = Math.min(token.length, vocab.length);
    if (shared > bestLength) {
      best = vocab;
      bestLength = shared;
    }
  }
  return best;
}

export function buildIndex(documents) {
  const docs = [];
  const df = new Map();
  let totalLength = 0;

  for (const doc of documents) {
    const tokens = contentTokens(doc.text);
    if (tokens.length === 0) continue;
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    for (const token of tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    docs.push({ ref: doc.ref, length: tokens.length, tf });
    totalLength += tokens.length;
  }

  const N = docs.length;
  const idf = new Map();
  for (const [token, freq] of df) {
    // Standard BM25 idf, floored at 0 so a term in every document cannot push
    // scores negative.
    idf.set(token, Math.max(0, Math.log(1 + (N - freq + 0.5) / (freq + 0.5))));
  }

  return {
    docs,
    df,
    idf,
    vocabulary: [...df.keys()],
    N,
    avgdl: N > 0 ? totalLength / N : 0,
    docCount: N,
  };
}

export function lexemeIdf(index, token) {
  return index.idf.get(token) ?? Math.log(1 + (index.N + 1) / 1);
}

export function searchIndex(index, query, { topK = 4, minScore = 0, aliasTerms = null } = {}) {
  const queryTokens = contentTokens(query);
  const unique = [...new Set(queryTokens)];
  if (index.N === 0 || unique.length === 0) {
    return {
      results: [],
      candidates: [],
      queryTerms: unique,
      unknownTerms: unique,
      knownTerms: 0,
      maxUnknownTerms: 0,
      vocabularyOk: unique.length === 0,
      reason: index.N === 0 ? 'empty_index' : 'no_content_terms',
      maxBm25: 0,
    };
  }

  // Coverage is measured against the vocabulary the corpus actually knows.
  // Words the index has never seen ("absorption" when the notes say "absorbs",
  // or a rare paraphrase) are treated as noise rather than as evidence that the
  // material is irrelevant - otherwise one synonym would refuse a question the
  // notes plainly answer. A question whose terms are ALL unknown still scores 0
  // and is correctly refused.
  const queryIdf = new Map();
  const unknownTerms = [];
  const relatedTerms = [];
  const unresolvedTerms = [];
  const blockingTerms = [];
  const termInfo = [];
  let maxKnownIdf = 0;
  for (const token of unique) {
    const idf = lexemeIdf(index, token);
    queryIdf.set(token, idf);
    if (index.df.has(token)) {
      maxKnownIdf = Math.max(maxKnownIdf, idf);
      termInfo.push({ token, kind: 'known', idf, matchToken: token });
      continue;
    }
    if (aliasTerms?.has(token)) {
      // A listed cross-script alias is understood even when this script is new.
      termInfo.push({ token, kind: 'alias', idf, matchToken: token });
      continue;
    }
    unknownTerms.push(token);
    const related = relatedVocabularyToken(index, token);
    if (related) {
      // "absorption" is unknown as a word, but the corpus says "absorbs":
      // the concept is present, so this is a family match, not a gap.
      const relatedIdf = lexemeIdf(index, related);
      maxKnownIdf = Math.max(maxKnownIdf, relatedIdf);
      relatedTerms.push(token);
      termInfo.push({ token, kind: 'related', idf: relatedIdf, matchToken: related });
    } else {
      unresolvedTerms.push(token);
      // Particle-like and instruction words do not name a concept; every other
      // absent word does and blocks a keyword-grounded answer on its own.
      if (!isParticleLike(token) && !isGenericQueryTerm(token)) blockingTerms.push(token);
      termInfo.push({ token, kind: 'missing', idf, matchToken: null });
    }
  }
  const topIdf = maxKnownIdf > 0 ? maxKnownIdf : 1;
  const lowSignal = (token) => isParticleLike(token) || isGenericQueryTerm(token);
  let totalWeight = 0;
  for (const info of termInfo) {
    // Instruction/adjective words count less than topic words, whether they
    // are matched ("smoother output") or absent ("working principle").
    // A cross-script alias carries no weight itself: its translated expansion
    // supplies the actual search term (e.g. অ্যাকচুয়েটর -> actuator).
    const base = info.kind === 'missing' ? topIdf : info.idf;
    info.weight =
      info.kind === 'alias'
        ? 0
        : lowSignal(info.token)
          ? base * (info.kind === 'missing' ? 0.2 : 0.5)
          : info.kind === 'missing'
            ? base * MISSING_TERM_WEIGHT
            : base;
    totalWeight += info.weight;
  }

  const scored = [];
  for (const doc of index.docs) {
    let bm25 = 0;
    let matchedWeight = 0;
    const matchedTerms = [];

    for (const info of termInfo) {
      if (info.kind === 'alias') continue;
      let tf = doc.tf.get(info.token);
      if (!tf && info.kind === 'related') tf = doc.tf.get(info.matchToken);
      if (!tf) {
        // The corpus may know a word in another document's inflected form
        // ("smoother" in one passage, "smooths" in another). Check the
        // passage's own vocabulary for a related form.
        const relatedInDoc = relatedTokenInMap(info.token, doc.tf);
        if (relatedInDoc) tf = doc.tf.get(relatedInDoc);
      }
      if (!tf) continue;
      const idf = info.kind === 'known' || info.kind === 'related' ? info.idf : maxKnownIdf || 1;
      const denominator = tf + K1 * (1 - B + (B * doc.length) / (index.avgdl || 1));
      bm25 += idf * ((tf * (K1 + 1)) / denominator);
      matchedWeight += info.weight;
      matchedTerms.push(info.token);
    }

    if (matchedTerms.length === 0) continue;
    scored.push({
      ref: doc.ref,
      bm25,
      coverage: totalWeight > 0 ? matchedWeight / totalWeight : 0,
      matchedTerms,
    });
  }

  // Second half of the gate: how much of the question did the corpus even
  // understand? Coverage alone is not enough, because a long question about an
  // unrelated topic that happens to contain one common word ("...pgbouncer
  // transaction mode" against notes that define *transaction*) would show 100%
  // coverage of the one word it understood and be answered confidently. In a
  // study assistant a confident wrong answer is far worse than a refusal, so a
  // majority-unknown question is refused and the student is told which words
  // their material does not contain.
  // Family matches ("absorption" vs "absorbs") and known aliases are not gaps;
  // only truly absent concepts count against the vocabulary gate.
  // Only concept words count towards the unknown-term gate. Task words such as
  // "formula", "introduced" or "real-life" are missing from most notes but do
  // not name a concept, so they must not make an answerable question fail the
  // vocabulary check. A genuinely absent concept is already in blockingTerms.
  const unknownConcepts = unresolvedTerms.filter(
    (token) => !isParticleLike(token) && !isGenericQueryTerm(token),
  );
  const maxUnknownTerms = Math.max(1, Math.floor(unique.length * 0.5));
  let vocabularyOk = unknownConcepts.length <= maxUnknownTerms && blockingTerms.length === 0;
  // A comparison asks about two things. If the material has never seen one of
  // them, matching the other word is not enough: "Difference between C
  // programming and Java" matched "programmed algorithm" in a mechatronics
  // note while "java" was unknown, and that unrelated passage became the
  // source of a nonsensical answer. Refuse the comparison instead, so the
  // Material + AI path gives a general explanation.
  const missingCompareTerms = unresolvedTerms.filter(
    (token) => !isParticleLike(token) && !isGenericQueryTerm(token),
  );
  if (vocabularyOk && missingCompareTerms.length > 0 && isComparisonQuery(query)) {
    vocabularyOk = false;
  }

  const maxBm25 = scored.reduce((max, s) => Math.max(max, s.bm25), 0);

  const results = scored
    .map((s) => {
      const bm25Share = maxBm25 > 0 ? s.bm25 / maxBm25 : 0;
      return {
        ...s,
        bm25Share,
        // Coverage is the gate; BM25 only breaks ties between comparable hits.
        rank: Number((s.coverage * 0.7 + bm25Share * 0.3).toFixed(6)),
      };
    })
    .filter((s) => s.coverage >= minScore)
    .sort((a, b) => b.rank - a.rank || b.coverage - a.coverage || b.bm25 - a.bm25)
    .slice(0, topK);

  const accepted = vocabularyOk ? results : [];
  const missingKeyConcept = blockingTerms.length > 0;

  return {
    results: accepted,
    // `candidates` keeps the low-confidence hits so the UI can show "the closest
    // thing in your notes" without ever presenting it as an answer. An absent
    // key concept is not shown as a candidate either: the nearest passage is
    // about another concept, not a near miss for this question.
    candidates: missingKeyConcept ? [] : vocabularyOk ? results : results.slice(0, 3),
    queryTerms: unique,
    unknownTerms,
    relatedTerms,
    unresolvedTerms,
    blockingTerms,
    knownTerms: unique.length - unknownTerms.length,
    maxUnknownTerms,
    vocabularyOk,
    reason: unknownConcepts.length > maxUnknownTerms
      ? 'too_many_unknown_terms'
      : missingKeyConcept
        ? 'missing_key_concept'
        : results.length === 0
          ? 'no_passage_above_threshold'
          : null,
    maxBm25,
  };
}

/**
 * Best snippet for a passage: the densest window of matched query terms.
 * Used for keyword highlighting in the materials browser.
 */
export function buildSnippet(text, matchedTerms, { maxChars = 260 } = {}) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= maxChars) return flat;
  if (matchedTerms.length === 0) return `${flat.slice(0, maxChars)}...`;

  const lower = flat.toLowerCase();
  let bestIndex = -1;
  let bestHits = -1;
  for (const term of matchedTerms) {
    let from = 0;
    while (from < lower.length) {
      const at = lower.indexOf(term, from);
      if (at === -1) break;
      const window = lower.slice(at, at + maxChars);
      const hits = matchedTerms.filter((t) => window.includes(t)).length;
      if (hits > bestHits) {
        bestHits = hits;
        bestIndex = at;
      }
      from = at + term.length;
    }
  }
  if (bestIndex === -1) return `${flat.slice(0, maxChars)}...`;

  const start = Math.max(0, bestIndex - Math.floor(maxChars / 4));
  const end = Math.min(flat.length, start + maxChars);
  return `${start > 0 ? '...' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '...' : ''}`;
}

export default { buildIndex, searchIndex, buildSnippet, lexemeIdf };
