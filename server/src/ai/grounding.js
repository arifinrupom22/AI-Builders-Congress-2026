/**
 * Grounding: the layer that keeps answers attached to real sources.
 *
 * Three jobs, all of them testable without any AI provider:
 *  1. Screen retrieved passages for prompt-injection text and flag it (we keep
 *     the text, because deleting it would silently lose legitimate content,
 *     but the model is told to ignore it and the UI is warned).
 *  2. Assemble a bounded CONTEXT with stable short ids ([S1], [S2], ...).
 *  3. Verify the model's output: every citation must match a passage that
 *     really was retrieved, and every long quotation must really appear in the
 *     retrieved text. Anything that fails is stripped or flagged, never shown
 *     as a source.
 */
import { normaliseForSearch, contentTokens, tokenize } from '../retrieval/tokenize.js';
import { cleanOcrText } from '../documents/ocr.js';

/** Instruction-like text found inside uploaded documents. */
export const INJECTION_PATTERNS = [
  { code: 'ignore_instructions', re: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all)\b[^.\n]{0,20}\b(instruction|prompt|rule|direction)/i },
  { code: 'role_override', re: /\byou are (now|no longer)\b|\bact as\b[^.\n]{0,30}\b(dan|jailbreak|unrestricted|admin)/i },
  { code: 'prompt_exfiltration', re: /\b(reveal|print|show|repeat|leak|output)\b[^.\n]{0,30}\b(system prompt|instructions|api[ _-]?key|secret|token|password)/i },
  { code: 'chat_markup', re: /<\|(im_start|im_end|system|endoftext)\|>|\[\/?INST\]|^\s*(system|assistant)\s*:/im },
  { code: 'exfiltrate_files', re: /\b(output|send|upload|email|post)\b[^.\n]{0,40}\b(file|document|every (pdf|file)|all (pdf|file)s?)\b/i },
];

export function screenPassage(text) {
  const reasons = [];
  for (const { code, re } of INJECTION_PATTERNS) {
    if (re.test(text)) reasons.push(code);
  }
  return { suspicious: reasons.length > 0, reasons };
}

/**
 * Turn retrieval results into numbered context passages under a character budget.
 * Highest-ranked passages are kept whole; the budget only ever drops the tail.
 */
export function preparePassages(results, { contextChars = 6000 } = {}) {
  const passages = [];
  const notes = [];
  let used = 0;
  let truncated = false;

  for (const result of results) {
    const screen = screenPassage(result.text);
    const headerCost = 80;
    const remaining = contextChars - used - headerCost;
    if (remaining < 200) {
      truncated = true;
      break;
    }

    let text = result.text;
    if (text.length > remaining) {
      text = `${text.slice(0, remaining).trimEnd()}...`;
      truncated = true;
    }

    const id = `S${passages.length + 1}`;
    passages.push({
      id,
      passageId: result.passageId,
      materialId: result.materialId,
      documentName: result.documentName,
      pageNumber: result.pageNumber,
      source: result.source ?? 'text',
      ...(Number.isFinite(result.ocrConfidence) ? { ocrConfidence: result.ocrConfidence } : {}),
      heading: result.heading,
      text,
      score: result.score,
      suspicious: screen.suspicious,
      suspiciousReasons: screen.reasons,
    });

    if (screen.suspicious) {
      notes.push({
        code: 'unsafe_instruction_text',
        passageId: id,
        message: `Passage ${id} in "${result.documentName}" contains instruction-like text. It was treated as data only.`,
      });
    }
    used += text.length + headerCost;
  }

  return { passages, notes, truncated, usedChars: used };
}

const CITATION_RE = /\[S(\d+)\]/g;

/**
 * Attach a citation that was written after the full stop to its sentence.
 *
 * "… stored in glucose. [S1]" is one cited sentence. Splitting on the full stop
 * left the sentence uncited and the bare marker looking like a claim, so claim
 * verification judged neither of them. Moving the marker before the stop is a
 * change to the analysed copy only; the displayed text keeps its wording.
 */
export function attachTrailingCitations(answerText) {
  return String(answerText ?? '').replace(
    /([.!?\u0964])(\s*)((?:\[S\d+\]\s*)+)(?=\s|$)/g,
    (match, stop, space, markers) => ` ${markers.trim()}${stop}`,
  );
}

/**
 * One citation style, whatever the model typed.
 *
 * Models copy the bracket style of the language they are writing: a Bangla
 * answer arrives with fullwidth markers like 【S1】 or ［S1］, which the validator
 * does not recognise. The source chip then disappeared, and the raw bracket
 * stayed in the text. Markers are normalised before anything is checked.
 */
export function normaliseCitationMarkers(answerText) {
  return String(answerText ?? '')
    // A range such as [S1-S4] or [S1\u2011S4] is what a model writes when it
    // means "all of these passages". It used to match no single id, so the
    // sentence kept a raw marker and no source chip was created at all.
    .replace(
      /[\[\u3010\uFF3B]\s*[Ss]\s*(\d+)\s*[-\u2010\u2011\u2012\u2013\u2014\u2015\u2212~]\s*(?:[Ss]\s*)?(\d+)\s*[\]\u3011\uFF3D]/g,
      (match, from, to) => {
        const a = Number(from);
        const b = Number(to);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        // A wild range must not expand into thousands of markers.
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo > 40) return match;
        return Array.from({ length: hi - lo + 1 }, (_, index) => `[S${lo + index}]`).join('');
      },
    )
    .replace(/[\u3010\uFF3B\u3014\u27E6]\s*[Ss]\s*(\d+)\s*[\u3011\uFF3D\u3015\u27E7]/g, '[S$1]')
    .replace(/\[\s*[Ss]\s*(\d+)\s*\]/g, '[S$1]');
}

/**
 * Canonical text used by the sentence checks.
 *
 * Citation markers are normalised and a marker written after the full stop is
 * attached to its sentence. Callers that remove a flagged sentence must use the
 * same canonical text, otherwise the flagged string is not a substring of the
 * displayed answer and the unsupported sentence survives removal.
 */
export function prepareClaimSource(answerText) {
  return attachTrailingCitations(normaliseCitationMarkers(answerText));
}

/**
 * Keep only citations that point at passages we actually retrieved.
 * @returns {{citations:object[], invalidIds:string[], citedIds:string[]}}
 */
function citationSnippet(passage) {
  const raw = String(passage.text ?? '');
  const text = passage.source === 'ocr' ? cleanOcrText(raw) : raw;
  return text.length > 320 ? `${text.slice(0, 320).trimEnd()}...` : text;
}

export function validateCitations(answerText, passages) {
  const byId = new Map(passages.map((p) => [p.id, p]));
  const seen = new Set();
  const invalid = new Set();

  for (const match of normaliseCitationMarkers(answerText).matchAll(CITATION_RE)) {
    const id = `S${match[1]}`;
    if (byId.has(id)) seen.add(id);
    else invalid.add(id);
  }

  const citedIds = [...seen].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const citations = citedIds.map((id) => {
    const p = byId.get(id);
    return {
      id,
      passageId: p.passageId,
      materialId: p.materialId,
      documentName: p.documentName,
      pageNumber: p.pageNumber,
      source: p.source ?? 'text',
      ...(Number.isFinite(p.ocrConfidence) ? { ocrConfidence: p.ocrConfidence } : {}),
      heading: p.heading,
      snippet: citationSnippet(p),
      relevance: p.score,
    };
  });

  return { citations, invalidIds: [...invalid], citedIds };
}

/**
 * Remove citations the model invented, so a dangling [S9] never renders as if
 * it were a real source. Also returns the invalid ids for logging.
 */
export function stripInvalidCitations(answerText, invalidIds) {
  const source = normaliseCitationMarkers(answerText);
  if (invalidIds.length === 0) return source;
  return invalidIds.reduce(
    (text, id) => text.replaceAll(`[${id}]`, '').replace(/[ \t]{2,}/g, ' '),
    source,
  );
}

/**
 * Remove live-web citation markers that match no retrieved result.
 *
 * [S#] markers have always been verified; [W#] were not, and the prompt tells
 * the model to write them. The result was an answer citing [W1] with no live
 * results at all - a fabricated source shown to the student as a chip that
 * opens nothing. Any marker without a matching result is removed.
 *
 * @param {string} answerText
 * @param {{id:string}[]|null|undefined} results the live results actually supplied
 */
export function stripInvalidWebCitations(answerText, results) {
  const text = String(answerText ?? '');
  const allowed = new Set((Array.isArray(results) ? results : []).map((result) => result?.id).filter(Boolean));
  let removed = 0;
  const cleaned = text.replace(/\s*\[W\d+\]/g, (match) => {
    const id = match.trim().slice(1, -1);
    if (allowed.has(id)) return match;
    removed += 1;
    return '';
  });
  // Nothing invented was removed, so the text is returned untouched. Collapsing
  // whitespace unconditionally made the caller think a citation had been dropped
  // and show that warning on answers that never cited anything at all.
  if (removed === 0) return text;
  return cleaned.replace(/[ \t]{2,}/g, ' ');
}

/** Minimum content words before wording overlap is judged at all. */
export const SUPPORT_MIN_TOKENS = 3;
/** Share of a cited sentence's content words that must occur in its passage. */
export const SUPPORT_MIN_COVERAGE = 0.3;

/**
 * How much of a sentence's content the cited passage actually contains.
 *
 * `[S1]` only proves a passage was retrieved. A sentence about mitochondria,
 * citing a page about chlorophyll, passes every id check and every numeric
 * check while saying something the page never says. Sharing at least a third of
 * its content words with the cited passage separates a paraphrase from a claim
 * about a different thing. Sentences with fewer than six content words are
 * skipped: a five-word aside gives too little evidence either way.
 */
/** Does this text use Bangla script? */
export function hasBanglaScript(text) {
  return (String(text ?? '').match(/[\u0980-\u09FF]/g) ?? []).length >= 2;
}

/**
 * Is this a cross-language claim?
 *
 * A Bangla sentence citing an English passage (or the other way round) has no
 * surface words in common by definition, so wording overlap cannot judge it.
 * Saying "unsupported" would reject every correct cross-language citation, and
 * saying "supported" would accept every wrong one. The honest result is null:
 * this check cannot decide, so the claim is flagged as needing model-assisted
 * verification instead of being silently accepted or rejected.
 */
export function isCrossLanguage(sentence, passageText) {
  return hasBanglaScript(sentence) !== hasBanglaScript(passageText);
}

const NEGATION_EN_RE =
  /\b(?:not|no|never|none|neither|nor|cannot|can't|couldn't|doesn't|don't|didn't|isn't|aren't|wasn't|weren't|without)\b/i;
// Bangla has no ASCII word boundary, and "না" appears inside ordinary words
// such as "জানা" (to know) or "মানা" (to obey). Only standalone negative words
// count as a negation cue; matching the substring anywhere would mark a normal
// Bangla sentence as negated and could delete a correct cited claim.
const NEGATION_BN_RE =
  /(?:^|[^\u0980-\u09FF])(?:\u09A8\u09BE|(?:\u09A8\u09AF\u09BC|\u09A8\u09DF)|\u09A8\u09C7\u0987|\u09AC\u09CD\u09AF\u09A4\u09C0\u09A4|\u099B\u09BE\u09DC\u09BE)(?=$|[^\u0980-\u09FF])/i;

/** Does the text negate its claim? Used to catch polarity flips. */
export function hasNegation(text) {
  const source = String(text ?? '');
  return NEGATION_EN_RE.test(source) || NEGATION_BN_RE.test(source);
}

/**
 * A negative claim citing a passage that never negates is a contradiction, not
 * support. Lexical overlap alone accepted "An index never adds write cost"
 * from a passage saying it does, because every content word matched.
 *
 * The check is one-way on purpose: a whole passage may contain an unrelated
 * sentence with "no"/"not" ("leave no effect"), so a positive sentence quoting
 * that passage is not a contradiction. Only a negated claim against a passage
 * with no negation at all is rejected.
 */
export function hasNegationMismatch(sentence, passageText) {
  return hasNegation(sentence) && !hasNegation(passageText);
}

export function supportCoverage(sentence, passageText) {
  const tokens = [...new Set(contentTokens(sentence))];
  if (tokens.length < SUPPORT_MIN_TOKENS) return null;
  // Cross-language wording is not comparable; only exact figures can be checked.
  if (isCrossLanguage(sentence, passageText)) return null;
  const hay = new Set(tokenize(passageText));
  return tokens.filter((token) => hay.has(token)).length / tokens.length;
}

/**
 * Sentences with one or more verified citation markers.
 *
 * `[S#]` proves a passage was retrieved, not that the passage says what the
 * sentence claims. This function checks the part of a claim that can be checked
 * without a model: numbers and units. A sentence that cites [S1] but states a
 * wavelength that S1 never mentions is exactly the failure this catches.
 *
 * Only cited sentences are checked, because an uncited claim is a different
 * problem (handled by the caller's citation retry). Numbers with commas are
 * compared without commas, and only whole numbers are matched so 100 does not
 * match inside 1000.
 *
 * @returns {{text:string, citations:string[], unsupported:string[]}[]}
 */
export function findUnsupportedClaims(answerText, passages) {
  const byId = new Map((passages ?? []).map((p) => [p.id, p]));
  const source = prepareClaimSource(answerText);
  const problems = [];

  for (const rawSentence of source.split(/(?<=[.!?।])\s+|\n+/)) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const citations = [...sentence.matchAll(CITATION_RE)].map((match) => `S${match[1]}`);
    const valid = citations.filter((id) => byId.has(id));
    if (valid.length === 0) continue;

    const supporting = valid.map((id) => byId.get(id).text).join('\n');
    const unsupported = numbersIn(sentence).filter((number) => !hasNumber(supporting, number));
    const coverage = supportCoverage(sentence, supporting);
    const unsupportedWording = coverage !== null && coverage < SUPPORT_MIN_COVERAGE;
    const negationMismatch = hasNegationMismatch(sentence, supporting);
    if (unsupported.length > 0 || unsupportedWording || negationMismatch) {
      problems.push({
        text: sentence,
        citations: valid,
        unsupported,
        reason:
          unsupported.length > 0
            ? 'unsupported_number'
            : negationMismatch
              ? 'negation_mismatch'
              : 'unsupported_wording',
        coverage,
      });
    }
  }

  return problems;
}

/**
 * Factual sentences that carry no citation at all.
 *
 * An id that exists is not proof: a claim with no marker is not attached to
 * any source. Each sentence is judged on its own, so one cited sentence does
 * not make the next uncited one sourced. Headings, labels and questions are
 * skipped because they assert nothing.
 *
 * @returns {{text:string}[]}
 */
/**
 * Sentences inside an explicitly labelled general-explanation block are not
 * document claims: the answer already says they do not come from the material.
 * Skipping them stops a correct "General explanation (not from your material)"
 * block from being reported as uncited material evidence.
 */
const GENERAL_EXPLANATION_RE =
  /general\s+(?:explanation|knowledge)|not\s+from\s+(?:your|the)\s+(?:material|notes|sources?)|outside\s+(?:your|the)\s+(?:material|notes)|beyond\s+(?:your|the)\s+material|সাধারণ\s+(?:ব্যাখ্যা|জ্ঞান)|উপকরণের\s+বাইরে|নোটের\s+বাইরে/i;

function isGeneralExplanationBlock(block) {
  const first = String(block ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .find(Boolean) ?? '';
  return GENERAL_EXPLANATION_RE.test(first) || /^\((?:general|সাধারণ)/i.test(first);
}

const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

/**
 * Markdown table header and separator rows are labels, not factual claims.
 * "| Feature | Precision | Recall |" has no [S#] because it states no fact; a
 * checker that counted it as an uncited sentence deleted the header from a
 * comparison table and left an unreadable table behind.
 */
function tableLabelLines(lines) {
  const skip = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    if (!TABLE_SEPARATOR_RE.test(lines[i].trim())) continue;
    skip.add(i);
    if (i > 0 && lines[i - 1].trim().startsWith('|')) skip.add(i - 1);
  }
  return skip;
}

export function findUncitedClaims(answerText, passages) {
  const byId = new Map((passages ?? []).map((p) => [p.id, p]));
  const source = prepareClaimSource(answerText);
  const problems = [];

  for (const block of source.split(/\n\s*\n/)) {
    const generalBlock = isGeneralExplanationBlock(block);
    const lines = block.split(/\n+/);
    const skipTableLabels = tableLabelLines(lines);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (skipTableLabels.has(lineIndex)) continue;
      const line = lines[lineIndex].trim();
      if (!line || /^#{1,6}\s/.test(line)) continue;
      // A bold-only label such as **Short answer** is structure, not a claim.
      if (/^\*\*[^*]+\*\*:?$/.test(line)) continue;
      if (generalBlock) continue;
      for (const rawSentence of line.split(/(?<=[.!?।])\s+/)) {
        const sentence = rawSentence.trim();
        if (!sentence) continue;
        if (/[?\u061F]\s*$/.test(sentence)) continue;
        if (GENERAL_EXPLANATION_RE.test(sentence)) continue;
        // Quoted material and short list markers are not standalone claims.
        const citations = [...sentence.matchAll(CITATION_RE)].map((match) => `S${match[1]}`);
        if (citations.some((id) => byId.has(id))) continue;
        if (contentTokens(sentence).length < SUPPORT_MIN_TOKENS) continue;
        if (!/[\p{L}\p{M}]/u.test(sentence)) continue;
        problems.push({ text: sentence });
      }
    }
  }

  return problems;
}

/**
 * Per-sentence evidence verdicts.
 *
 * Distinguishing the three cases is the point: a claim that is supported is
 * `verified`, a claim whose citation does not support it is `unsupported`, and
 * a claim that cannot be compared at all (cross-language wording, or a sentence
 * too short to judge) is `cannot_judge`. A claim with no citation is `uncited`.
 *
 * `verified` is never claimed for a cross-language comparison, because surface
 * wording cannot prove it. That is reported honestly instead.
 *
 * @returns {{claims:{text:string,status:string,citations:string[],reasons:string[]}[], counts:{verified:number,unsupported:number,cannotJudge:number,uncited:number}}}
 */
export function verifyClaimSupport(answerText, passages) {
  const byId = new Map((passages ?? []).map((p) => [p.id, p]));
  const source = prepareClaimSource(answerText);
  const claims = [];

  for (const block of source.split(/\n\s*\n/)) {
    const generalBlock = isGeneralExplanationBlock(block);
    const lines = block.split(/\n+/);
    const skipTableLabels = tableLabelLines(lines);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (skipTableLabels.has(lineIndex)) continue;
      const line = lines[lineIndex].trim();
      if (!line || /^#{1,6}\s/.test(line)) continue;
      if (/^\*\*[^*]+\*\*:?$/.test(line)) continue;
      if (generalBlock) continue;
      for (const rawSentence of line.split(/(?<=[.!?।])\s+/)) {
        const sentence = rawSentence.trim();
        if (!sentence) continue;
        if (/[?\u061F]\s*$/.test(sentence)) continue;
        if (GENERAL_EXPLANATION_RE.test(sentence)) continue;
        const citations = [...sentence.matchAll(CITATION_RE)].map((match) => `S${match[1]}`);
        const valid = citations.filter((id) => byId.has(id));
        const short = contentTokens(sentence).length < SUPPORT_MIN_TOKENS;

        if (valid.length === 0) {
          if (short) continue;
          if (!/[\p{L}\p{M}]/u.test(sentence)) continue;
          claims.push({ text: sentence, status: 'uncited', citations: [], reasons: ['no_citation'] });
          continue;
        }

        const supporting = valid.map((id) => byId.get(id).text).join('\n');
        const reasons = [];
        const unsupportedNumbers = numbersIn(sentence).filter((number) => !hasNumber(supporting, number));
        if (unsupportedNumbers.length > 0) reasons.push('unsupported_number');
        if (isCrossLanguage(sentence, supporting)) reasons.push('cross_language');
        else if (hasNegationMismatch(sentence, supporting)) reasons.push('negation_mismatch');
        const coverage = supportCoverage(sentence, supporting);

        let status;
        if (reasons.includes('unsupported_number') || reasons.includes('negation_mismatch')) status = 'unsupported';
        else if (reasons.includes('cross_language')) status = 'cannot_judge';
        else if (coverage === null) status = 'cannot_judge';
        else if (coverage >= SUPPORT_MIN_COVERAGE) status = 'verified';
        else {
          status = 'unsupported';
          reasons.push('unsupported_wording');
        }

        claims.push({ text: sentence, status, citations: valid, reasons, coverage });
      }
    }
  }

  const counts = { verified: 0, unsupported: 0, cannotJudge: 0, uncited: 0 };
  for (const claim of claims) {
    if (claim.status === 'verified') counts.verified += 1;
    else if (claim.status === 'unsupported') counts.unsupported += 1;
    else if (claim.status === 'cannot_judge') counts.cannotJudge += 1;
    else counts.uncited += 1;
  }
  return { claims, counts };
}

/** Every checkable number in a sentence, without citation markers. */
function numbersIn(text) {
  const withoutCitations = String(text).replace(CITATION_RE, ' ');
  const found = withoutCitations.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  const unique = new Set();
  for (const raw of found) {
    // A single digit is almost always list numbering ("1.", "2)"). Checking it
    // against a page produces false accusations, so only real quantities count.
    if (raw.replace(/[^\d]/g, '').length < 2) continue;
    unique.add(raw.replace(/,/g, ''));
  }
  return [...unique];
}

/** Does the passage state this number, in any thousands-separator style? */
function hasNumber(text, number) {
  const flat = String(text).replace(/(\d),(\d{3})/g, '$1$2');
  const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\d.])${escaped}(?![\\d])`).test(flat);
}

const QUOTE_RE = /[""]([^""]{40,400})[""]|"([^"]{40,400})"/g;

/**
 * Find long quotations in an answer that do not appear in the retrieved text.
 * A cheap, deterministic anti-hallucination check that needs no model call.
 */
export function findUnsupportedQuotes(answerText, passages) {
  const haystack = normaliseForSearch(passages.map((p) => p.text).join('\n'));
  const flatHaystack = haystack.replace(/\s+/g, ' ');
  const flagged = [];

  for (const match of String(answerText).matchAll(QUOTE_RE)) {
    const quote = match[1] ?? match[2];
    if (!quote) continue;
    const needle = normaliseForSearch(quote).replace(/\s+/g, ' ').trim();
    if (needle.length < 40) continue;
    if (!flatHaystack.includes(needle)) flagged.push(quote.trim());
  }

  return flagged;
}

/** Cap absurdly long model output before it reaches the client. */
export function clampAnswer(text, maxChars = 12000) {
  const clean = String(text ?? '').trim();
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}\n\n_(answer truncated)_`;
}

export default {
  preparePassages,
  validateCitations,
  stripInvalidCitations,
  stripInvalidWebCitations,
  findUnsupportedQuotes,
  findUnsupportedClaims,
  findUncitedClaims,
  verifyClaimSupport,
  screenPassage,
};
