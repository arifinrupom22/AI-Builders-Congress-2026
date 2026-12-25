/**
 * Multi-part question handling.
 *
 * A compound question such as "প্রক্রিয়া কী এবং ডেডলক কেন হয়?" asks about two
 * concepts. Scored as one BM25 query, the rare term (ডেডলক) dominates the
 * coverage gate, so the page that defines প্রক্রিয়া is rejected even though it
 * answers half the question. Splitting the question and searching each part
 * with the SAME thresholds and vocabulary gate recovers that passage without
 * weakening relevance checks: a part that is not in the material is still
 * refused, and the answer reports which part is unsupported.
 */
import { contentTokens } from '../retrieval/tokenize.js';

/** Question cues in English, Bangla script and Banglish. */
const QUESTION_CUES = [
  /\b(what|why|how|when|where|who|which|whose|define|definition|meaning|mean|explain|describe|state|list|compare|difference|works?|happens?|produces?|causes?|is|are|does|do|can|should)\b/i,
  /(কী|কি|কেন|কীভাবে|কিভাবে|কোথায়|কখন|কোন|কে|বলতে|বোঝায়|মানেই|ব্যাখ্যা|কাজ করে|হয়|হলো)/,
  /\b(ki|keno|kivabe|kibhabe|kothay|kobe|kon|ke|hoy|hoye|bujhao|bolo|dao|mane)\b/i,
];

/** Reference words that only make sense against the other part of a question. */
const ANAPHORA =
  /\b(it|its|they|them|their|this|that|these|those|he|she|him|her|his)\b|(এটি|এটা|সেটি|সেটা|তারা|এগুলো|সেগুলো|এদের|এটির|এর)/i;

const CONJUNCTION = /\s+(?:এবং|ও|আর)\s+|\s+(?:and|&|plus)\s+|\s+(?:ar|ebong)\s+/i;

const MAX_PARTS = 3;

// A trailing instruction ("simple kore bujhao", "explain more") is not a second
// question. Treating it as one produced a partial-coverage warning claiming the
// material did not cover the instruction itself.
const INSTRUCTION_ONLY =
  /^(?:(?:please|pls|ektu|aktu|just|only)\s+)*(?:(?:in\s+)?(?:simple|easy|short|brief|details?|detail|more|aro|abaro)(?:\s+\w+){0,2}\s+)*(?:explain|describe|say|tell|write|bujhao|bujha|bujhe|bolo|dao|likho|likhe)\b/i;
const ASKS_SOMETHING =
  /\b(?:what|why|how|when|where|which|who|whose|define|definition|list|compare|difference|mean|means|ki|keno|kivabe|kibhabe|mane|kon|kothay|kobe)\b|(?:কী|কি|কেন|কীভাবে|কিভাবে|কোথায়|কখন|কোন|বলতে|বোঝায়|মানেই)/i;
const INSTRUCTION_WORD =
  /^(?:please|pls|ektu|aktu|just|only|in|simple|simply|easy|short|brief|details?|more|aro|abaro|onek|bhalo|bhal|valo|val|explain|describe|say|tell|write|bujhao|bujha|bujhe|bujhiye|bolo|bol|dao|de|likho|likhe|kore|koro|kor|ta|e|ew)$/;
const BANGLA_INSTRUCTION_ONLY =
  /^(?:(?:একটু|শুধু|প্লিজ)\s+)*(?:(?:সহজ|সহজভাবে|সংক্ষেপে|আরও|বেশি|ভালো|ভাল|করে|কিছু)\s+)*(?:ব্যাখ্যা|বুঝিয়ে|বুঝাও|বলো|বল|লেখো|দাও|করো|কর)(?:\s+(?:করো|বলো|দাও|দেও|দেখাও))*$/u;

function isInstructionOnlySegment(text) {
  const value = String(text ?? '').trim();
  if (!value) return true;
  if (ASKS_SOMETHING.test(value)) return false;
  if (BANGLA_INSTRUCTION_ONLY.test(value)) return true;
  if (!INSTRUCTION_ONLY.test(value)) return false;
  // A segment that still names a subject ("explain photosynthesis") is a real
  // request, not an instruction. Only bare instructions are dropped.
  const residual = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !INSTRUCTION_WORD.test(word));
  return residual.length === 0;
}

function hasCue(text) {
  return QUESTION_CUES.some((re) => re.test(text));
}

function isUsablePart(text) {
  return contentTokens(text).length > 0 && hasCue(text) && !ANAPHORA.test(text);
}


function clean(text) {
  return String(text ?? '')
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Split a compound question into independent sub-questions.
 *
 * Only splits when every part stands on its own: it has content words, a
 * question cue, and no pronoun that depends on the other part. This keeps
 * single-clause questions such as "How do the first and second laws differ?"
 * and "What is normalisation and what does it reduce?" intact.
 *
 * @param {string} question
 * @returns {{isMultiPart: boolean, parts: string[]}}
 */
export function splitMultiPartQuestion(question) {
  const original = clean(question);
  if (!original) return { isMultiPart: false, parts: [] };

  // Sentence-separated questions come first: "What is X? Who introduced the
  // term and in which year?" is two questions, not three. Splitting on the
  // "and" inside the second question produced a broken fragment like "in which
  // year?" and left both questions in one part, so neither matched.
  let segments = [];
  if (/[?।]\s+/.test(original)) {
    const bySentence = original
      .split(/(?<=[?।])\s+/)
      .map(clean)
      .filter(Boolean);
    if (bySentence.length >= 2 && bySentence.length <= MAX_PARTS) segments = bySentence;
  }
  if (segments.length === 0) {
    segments = original.split(CONJUNCTION).map(clean).filter(Boolean);
  }

  // Semicolon-separated questions also count when both sides are questions.
  if (segments.length < 2 && original.includes(';')) {
    segments = original.split(/\s*;\s*/).map(clean).filter(Boolean);
  }

  segments = segments.filter((segment) => !isInstructionOnlySegment(segment));
  if (segments.length < 2 || segments.length > MAX_PARTS) {
    return { isMultiPart: false, parts: [] };
  }

  const parts = segments.map((segment) =>
    /[?।]$/.test(segment) ? segment : `${segment}?`,
  );
  if (!parts.every(isUsablePart)) return { isMultiPart: false, parts: [] };

  return { isMultiPart: true, parts };
}

/**
 * Merge the full-question search with per-part searches.
 *
 * Thresholds are not touched here: each part was searched with the caller's
 * normal minScore, topK and vocabulary gate. The top passage of the full query
 * and of every supported part is protected so no component is crowded out by
 * generic passages from another part. The result records which parts matched
 * and which did not, so the caller can show a partial-coverage warning instead
 * of pretending the material answered everything.
 */
export function mergeMultiPartSearches({ full, partSearches, topK }) {
  const parts = (partSearches ?? []).map((entry, index) => ({
    query: entry.query ?? '',
    order: index + 1,
    supported: Boolean(entry.search?.supported),
    search: entry.search,
  }));
  const supportedParts = parts.filter((part) => part.supported);
  const partialParts = parts.filter((part) => !part.supported).map((part) => part.query);

  // Nothing in the question matched anything, or no part matched: keep the
  // original behaviour (honest refusal from the full search).
  if (supportedParts.length === 0 || (!full?.supported && supportedParts.length === 0)) {
    return { ...full, multiPart: { used: Boolean(parts.length), parts: parts.map(stripSearch), partialParts } };
  }

  const seen = new Set();
  const merged = [];
  const pushHit = (hit) => {
    if (!hit || seen.has(hit.passageId)) return;
    seen.add(hit.passageId);
    merged.push(hit);
  };

  // Protected hits: full top result, then each supported part's top result.
  if (full?.results?.[0]) pushHit(full.results[0]);
  for (const part of supportedParts) {
    if (part.search.results[0]) pushHit(part.search.results[0]);
  }
  // Fill remaining slots with each supported part's evidence first (so every
  // component has its supporting passages, not just one), then any remaining
  // hits from the full search.
  for (const part of supportedParts) {
    for (const hit of part.search.results ?? []) pushHit(hit);
  }
  for (const hit of full?.results ?? []) pushHit(hit);

  const limit = Math.max(topK ?? full?.topK ?? 4, merged.length > 0 ? 1 : 0);
  const results = merged.slice(0, limit);
  const supported = results.length > 0;

  return {
    ...full,
    results,
    supported,
    reason: supported ? null : full?.reason ?? 'no_passage_above_threshold',
    // Keep full-query vocabulary fields, but expose the merged passage list
    // and per-part outcome for the UI and for tests.
    multiPart: {
      used: Boolean(parts.length),
      parts: parts.map(stripSearch),
      partialParts,
      protectedPassageIds: results.map((hit) => hit.passageId),
    },
  };
}

function stripSearch(part) {
  const search = part.search ?? {};
  return {
    query: part.query,
    order: part.order,
    supported: Boolean(search.supported),
    topPassageIds: (search.results ?? []).slice(0, 2).map((hit) => hit.passageId),
    reason: search.reason ?? null,
  };
}

/**
 * Supported sub-parts that a finished answer never addressed.
 *
 * A model can ignore the second half of a compound question even when both
 * passages are in CONTEXT (for example answering the second law of
 * thermodynamics but never defining enthalpy). A part counts as covered when
 * the answer mentions one of its content terms OR cites the part's own top
 * passage. The second route handles answers in another language or with a
 * different wording, while the citation requirement keeps a page cited for a
 * different fact from masking an omitted part.
 *
 * @param {{answerText:string, parts:object[], citedPassageIds?:string[]}} input
 * @returns {{query:string, terms:string[]}[]}
 */
export function findMissingMultiPartParts({ answerText, parts = [], citedPassageIds = [] }) {
  const answerTokens = new Set(contentTokens(String(answerText ?? '')));
  const cited = new Set((citedPassageIds ?? []).filter(Boolean));
  const missing = [];
  for (const part of parts ?? []) {
    if (!part?.supported) continue;
    const terms = contentTokens(part.query ?? '');
    const mentioned = terms.some((term) => answerTokens.has(term));
    const topPassageId = part.topPassageIds?.[0];
    const citedTop = Boolean(topPassageId && cited.has(topPassageId));
    if (!mentioned && !citedTop) missing.push({ query: part.query, terms });
  }
  return missing;
}

export default { splitMultiPartQuestion, mergeMultiPartSearches, findMissingMultiPartParts };
