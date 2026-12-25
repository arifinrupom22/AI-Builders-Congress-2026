import { normaliseText, pdfOverviewText, legacyBanglaPagesFromPassages } from '../documents/extract.js';
import { docxToText, odtToText, legacyDocToText, rtfToText } from '../documents/office.js';
import { cleanOcrText } from '../documents/ocr.js';
import { contentTokens, sentences } from '../retrieval/tokenize.js';
import {
  preparePassages,
  validateCitations,
  stripInvalidCitations,
  findUnsupportedQuotes,
  verifyClaimSupport,
  clampAnswer,
  screenPassage,
} from '../ai/grounding.js';
import { buildSummaryMessages, SUMMARY_LENGTHS, SUMMARY_STYLES } from '../ai/prompts.js';
import { presentProfile, describeEducation, educationSummary } from '../learning/service.js';
import { defaultSummaryLength } from '../curriculum/catalogue.js';
import { extractKeyTerms, isUsefulKeyTerm } from '../ai/keyterms.js';
import { restoreMaterialSpelling } from '../ai/spelling.js';
import { cleanMarkdownForQuoting, extractMarkdownHeadings } from '../ai/extractive-utils.js';
import { extractDefinitions } from '../quiz/generator.js';

const LABELS = {
  en: {
    overview: 'Overview',
    points: 'Key points',
    terms: 'Key terms',
    order: 'Study order',
    noTerms: 'No repeated terms were found in this material.',
    local:
      'Local extractive summary: sentences were selected from your own material and quoted unchanged. No AI model was used.',
    pages: 'pages',
    firstRead: 'The material states directly on',
  },
  bn: {
    overview: 'সারসংক্ষেপ',
    points: 'মূল বিষয়',
    terms: 'মূল পরিভাষা',
    order: 'পড়ার ক্রম',
    noTerms: 'এই উপকরণে বারবার আসা কোনো পরিভাষা পাওয়া যায়নি।',
    local:
      'স্থানীয় extractive সারসংক্ষেপ: আপনার নিজের উপকরণ থেকে বাক্য বেছে নেওয়া হয়েছে এবং অপরিবর্তিতভাবে উদ্ধৃত করা হয়েছে। কোনো AI মডেল ব্যবহার করা হয়নি।',
    pages: 'পৃষ্ঠা',
    firstRead: 'উপকরণে সরাসরি বলা হয়েছে',
  },
};

/** Definition-like phrasing is a strong hint that a sentence introduces a term. */
const DEFINITION_HINTS = [
  /\b(is|are|means|refers to|is called|is defined as|consists of)\b/i,
  /(হল|বলে|বোঝায়|হয়|করা হয়)/,
];

/** Formulas and worked examples are revision-critical, so they rank higher. */
const FORMULA_HINTS = /[=≈→∑∫√±]|\b(for example|for instance|e\.g\.|such as|উদাহরণ)\b/i;

/**
 * Split a document into sequential chunks that each fit one summary call.
 *
 * Every passage lands in exactly one chunk, in document order, so nothing is
 * sampled away: a fact on the final page is summarised like a fact on page 1.
 * Chunks are the unit of both generation and pagination.
 */
export function planSummaryChunks(passages, chunkChars) {
  const limit = Math.max(600, Math.round(chunkChars));
  const chunks = [];
  let current = [];
  let used = 0;
  const flush = () => {
    if (current.length > 0) {
      chunks.push(current);
      current = [];
      used = 0;
    }
  };

  for (const passage of passages) {
    const cost = String(passage.text ?? '').length + 80;
    if (current.length > 0 && used + cost > limit) flush();
    current.push(passage);
    used += cost;
  }
  flush();
  return chunks.length > 0 ? chunks : [[]];
}

function rangeLabel(pageNumbers) {
  const list = [...new Set(pageNumbers)].sort((a, b) => a - b);
  if (list.length === 0) return '';
  if (list.length === 1) return `Page ${list[0]}`;
  return `Pages ${list[0]}\u2013${list.at(-1)}`;
}

/**
 * Name a set of page numbers. A label like "Pages 2–5" is only honest when the
 * pages really are consecutive: with a gap it claims pages that were never
 * read, so a non-consecutive set is listed instead.
 */
export function pageRangeText(pageNumbers) {
  const list = [...new Set((pageNumbers ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort(
    (a, b) => a - b,
  );
  if (list.length === 0) return '';
  if (list.length === 1) return `page ${list[0]}`;
  const consecutive = list.every((page, index) => index === 0 || page === list[index - 1] + 1);
  return consecutive ? `pages ${list[0]}\u2013${list.at(-1)}` : `pages ${list.join(', ')}`;
}

/** "Page 3", "Pages 2, 5, 7" - a label for a list of missing pages. */
function pageListLabel(pageNumbers) {
  const list = [...new Set(pageNumbers)].sort((a, b) => a - b);
  if (list.length === 0) return 'Page';
  const shown = list.slice(0, 12);
  const extra = list.length - shown.length;
  const label = list.length === 1 ? 'Page' : 'Pages';
  return `${label} ${shown.join(', ')}${extra > 0 ? ` and ${extra} more` : ''}`;
}

/**
 * Page-wise sections: consecutive pages are packed into one call until the
 * budget is reached, so a 5-page note is one call, not five, and a 300-page
 * book does not make 300 calls. A page is never split across two sections.
 *
 * @returns {{passages:object[], sectionTitle:string}[]}
 */
export function planPageChunks(passages, chunkChars) {
  const limit = Math.max(600, Math.round(chunkChars));
  // Group by page first. A page is the smallest unit here, so it is never cut
  // between two sections (the page citation would become a half-truth).
  const pageGroups = [];
  for (const passage of passages) {
    const pageNumber = Number(passage.pageNumber) || 1;
    if (pageGroups.length === 0 || pageGroups.at(-1).pageNumber !== pageNumber) {
      pageGroups.push({ pageNumber, passages: [] });
    }
    pageGroups.at(-1).passages.push(passage);
  }

  const sections = [];
  let current = [];
  let pages = [];
  let used = 0;
  const flush = () => {
    if (current.length > 0) {
      sections.push({ passages: current, sectionTitle: rangeLabel(pages) });
      current = [];
      pages = [];
      used = 0;
    }
  };

  for (const group of pageGroups) {
    const cost = group.passages.reduce((sum, passage) => sum + String(passage.text ?? '').length + 80, 0);
    if (current.length > 0 && used + cost > limit) flush();
    current.push(...group.passages);
    pages.push(group.pageNumber);
    used += cost;
  }
  flush();
  return sections.length > 0 ? sections : [{ passages: [], sectionTitle: '' }];
}

/**
 * Chapter/topic sections: consecutive passages with the same heading form one
 * section. A heading that runs past the budget is split, so one long chapter
 * still cannot overflow a model call.
 *
 * @returns {{passages:object[], sectionTitle:string}[]}
 */
export function planHeadingChunks(passages, chunkChars) {
  const groups = [];
  let current = [];
  let heading = null;
  for (const passage of passages) {
    const nextHeading = passage.heading ?? null;
    if (current.length > 0 && nextHeading !== heading) {
      groups.push({ heading, passages: current });
      current = [];
    }
    heading = nextHeading;
    current.push(passage);
  }
  if (current.length > 0) groups.push({ heading, passages: current });

  const sections = [];
  for (const group of groups) {
    const parts = planSummaryChunks(group.passages, chunkChars);
    const fallbackTitle = rangeLabel(group.passages.map((p) => p.pageNumber));
    parts.forEach((part) => {
      const title = group.heading || fallbackTitle;
      sections.push({ passages: part, sectionTitle: title });
    });
  }
  return sections.length > 0 ? sections : [{ passages: [], sectionTitle: '' }];
}

/**
 * Remove content repeated between summary pages.
 *
 * Consecutive chunks can quote the same sentence (a definition that spans a
 * chunk boundary). Headings are kept because they carry structure; a repeated
 * content line is dropped from the later page.
 */
export function dedupeSummaryPages(pages) {
  // A repeated line is a duplicate only inside the same document. Two different
  // documents can legitimately contain the same sentence, and dropping it from
  // the second one made that section look emptier than its source was.
  const seenByDocument = new Map();
  return pages.map((page) => {
    const documentKey = String(page.documentId ?? page.document ?? '');
    const seen = seenByDocument.get(documentKey) ?? new Set();
    seenByDocument.set(documentKey, seen);
    const kept = [];
    for (const line of String(page.summary ?? '').split('\n')) {
      const trimmed = line.trim();
      const isContent =
        trimmed.length >= 40 && !/^\*\*/.test(trimmed) && !/^#{1,6}\s/.test(trimmed);
      if (isContent) {
        const key = trimmed
          .toLowerCase()
          .replace(/\[S\d+\]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (seen.has(key)) continue;
        seen.add(key);
      }
      kept.push(line);
    }
    return { ...page, summary: kept.join('\n').trim() };
  });
}

/**
 * Choose passages spread evenly across the document rather than the first N.
 * The tail of the document is reserved for explicitly, so a long file never
 * produces a summary that stops halfway.
 */
/**
 * Kept for compatibility with older callers and tests. The summary service no
 * longer samples; it processes every passage in sequential chunks.
 */
export function selectSpread(passages, budget) {
  const total = passages.reduce((sum, p) => sum + p.text.length + 80, 0);
  if (total <= budget) return { selected: passages, truncated: false };

  const average = Math.max(1, total / Math.max(1, passages.length));
  const wanted = Math.max(2, Math.floor(budget / average));
  const stride = Math.max(1, Math.ceil(passages.length / wanted));
  const reserved = Math.floor(budget * 0.15);
  const selected = [];
  let used = 0;

  for (let index = 0; index < passages.length; index += stride) {
    const passage = passages[index];
    const cost = passage.text.length + 80;
    if (used + cost > budget - reserved) break;
    selected.push(passage);
    used += cost;
  }

  const last = passages.at(-1);
  if (last && !selected.includes(last) && used + last.text.length + 80 <= budget) selected.push(last);
  if (selected.length === 0 && passages.length > 0) selected.push(passages[0]);

  return { selected, truncated: selected.length < passages.length };
}

/**
 * A passage's first line becomes its heading, so a sentence lifted from the top
 * of a section can start with the heading glued on ("Photosynthesis - lecture
 * notes Photosynthesis is the process…"). Drop that prefix before quoting.
 */
function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clipLocal(text, max = 200) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

const SUMMARY_TERM_NOISE = new Set([
  'prevents', 'applied', 'applies', 'another', 'operation', 'operations', 'level', 'levels',
  'read', 'reads', 'state', 'states', 'guarantees', 'determines', 'allows', 'permits',
  'contains', 'requires', 'produces', 'converts', 'releases', 'stores', 'uses', 'using',
  'called', 'means', 'form', 'forms', 'type', 'types', 'part', 'parts', 'example', 'examples',
  'main', 'basic', 'either', 'every', 'each', 'other', 'same', 'such', 'first', 'second',
  'third', 'next', 'last', 'many', 'more', 'most', 'some', 'all', 'both', 'one', 'two',
  'three', 'four', 'five', 'chapter', 'section', 'figure', 'table', 'page', 'note', 'notes',
  'database', 'databases', 'document', 'documents', 'material', 'materials',
]);

function isUsefulSummaryTerm(raw) {
  const term = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (term.length < 3 || term.length > 60) return false;
  if ((term.match(/\p{L}/gu) ?? []).length < 2) return false;
  if (/^\d+$/.test(term)) return false;
  if (SUMMARY_TERM_NOISE.has(term.toLowerCase())) return false;
  return isUsefulKeyTerm(term) || /\p{N}/u.test(term);
}

/**
 * Key terms a student can actually revise.
 *
 * Recurring-word counting alone surfaced verbs and sentence fragments ("read",
 * "prevents", "applied") instead of the ideas being defined. Definition
 * subjects from the material ("Atomicity", "Durability", "Precision") come
 * first; recurring terms only fill the list when the document has almost no
 * definitions.
 */
export function buildSummaryKeyTerms(passages, limit = 10) {
  const source = (passages ?? []).map((p) => ({
    ...p,
    passageId: p.passageId ?? p.id ?? p.idHint,
  }));
  const out = [];
  const seen = new Set();
  for (const definition of extractDefinitions(source)) {
    const term = String(definition.term ?? '').replace(/\s+/g, ' ').trim();
    if (!isUsefulSummaryTerm(term)) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      term,
      documentName: definition.documentName ?? source[0]?.documentName ?? null,
      pageNumber: definition.pageNumber ?? null,
      materialId: definition.materialId ?? source[0]?.materialId ?? null,
    });
    if (out.length >= limit) break;
  }
  if (out.length >= 3) return out;
  for (const candidate of extractKeyTerms(source, { limit: limit * 2 })) {
    const term = String(candidate.term ?? '').replace(/\s+/g, ' ').trim();
    if (!isUsefulSummaryTerm(term)) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      term,
      documentName: candidate.documentName ?? source[0]?.documentName ?? null,
      pageNumber: candidate.pageNumber ?? null,
      materialId: candidate.materialId ?? source[0]?.materialId ?? null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** One-line definition for a local key term, taken from a real sentence in the material. */
function definitionForTerm(term, passages) {
  const value = String(term ?? '').trim();
  if (!value) return null;
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(value)}(?![\\p{L}\\p{M}])`, 'iu');
  const startsWith = new RegExp(`^(?:a|an|the)\\s+${escapeRegExp(value)}(?![\\p{L}\\p{M}])`, 'iu');
  for (const passage of passages) {
    const cleaned = cleanMarkdownForQuoting(
      passage?.source === 'ocr' ? cleanOcrText(passage.text ?? '') : String(passage.text ?? ''),
    );
    const found = sentences(cleaned)
      .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
      .filter((sentence) => sentence.length >= 30 && sentence.length <= 340 && pattern.test(sentence));
    if (found.length === 0) continue;
    const preferred =
      found.find((sentence) => startsWith.test(sentence) && DEFINITION_HINTS.some((re) => re.test(sentence))) ??
      found.find((sentence) => startsWith.test(sentence)) ??
      found.find((sentence) => DEFINITION_HINTS.some((re) => re.test(sentence))) ??
      found[0];
    return { text: clipLocal(preferred, 200), passage };
  }
  return null;
}

function stripLeadingHeading(text, passage) {
  const heading = String(passage.heading ?? '').trim();
  if (!heading) return text;
  const lowered = text.toLowerCase();
  const start = heading.toLowerCase();
  if (!lowered.startsWith(start)) return text;
  return text.slice(heading.length).replace(/^[\s\-–—:|]+/, '').trim() || text;
}

/**
 * Rank sentences by how rare their terms are across the passages, with a nudge
 * for sentences that introduce a definition.
 */
function rankSentences(passages) {
  const total = Math.max(1, passages.length);
  const documentFrequency = new Map();
  // A PDF line break inside one sentence is layout, not punctuation. It used
  // to survive into the summary, where it split the sentence in two and made
  // claim verification compare two fragments instead of the real claim.
  const perPassage = passages.map((passage) =>
    sentences(cleanMarkdownForQuoting(passage?.source === 'ocr' ? cleanOcrText(passage.text ?? '') : passage.text))
      .map((sentence) => stripLeadingHeading(sentence, passage).replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 40),
  );

  perPassage.forEach((list) => {
    const seen = new Set();
    for (const sentence of list) for (const token of new Set(contentTokens(sentence))) seen.add(token);
    for (const token of seen) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  });

  const rarity = (token) => Math.log(1 + total / (1 + (documentFrequency.get(token) ?? 0)));
  const scored = [];

  perPassage.forEach((list, passageIndex) => {
    const passage = passages[passageIndex];
    list.forEach((sentence, sentenceIndex) => {
      // An extractive summary quotes material verbatim, so instruction-like text
      // must be filtered here for the same reason the AI path is told to.
      if (screenPassage(sentence).suspicious) return;
      const tokens = contentTokens(sentence);
      if (tokens.length < 4) return;
      const weight = tokens.reduce((sum, token) => sum + rarity(token), 0) / Math.sqrt(tokens.length);
      // A definition, a formula or a worked example is what a revision summary
      // must not lose, so those sentences get a small nudge up the ranking.
      const definitionBonus = DEFINITION_HINTS.some((re) => re.test(sentence)) ? 1.25 : 1;
      const formulaBonus = FORMULA_HINTS.test(sentence) ? 1.15 : 1;
      const bonus = definitionBonus * formulaBonus;
      const positionBonus = 1 + Math.max(0, 0.2 - sentenceIndex * 0.03);
      scored.push({
        text: sentence.trim(),
        passage,
        passageIndex,
        sentenceIndex,
        score: weight * bonus * positionBonus,
      });
    });
  });

  scored.sort((a, b) => b.score - a.score);
  // The same sentence can appear on both sides of a page break; quote it once.
  const unique = [];
  const seen = new Set();
  for (const item of scored) {
    const key = item.text.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

/** Keep at most a couple of sentences per passage so one long passage cannot dominate. */
function pickSpread(scored, wanted) {
  const perPassageLimit = wanted <= 4 ? 1 : wanted <= 8 ? 2 : 3;
  const counts = new Map();
  const picked = [];

  for (const candidate of scored) {
    const count = counts.get(candidate.passageIndex) ?? 0;
    if (count >= perPassageLimit) continue;
    counts.set(candidate.passageIndex, count + 1);
    picked.push(candidate);
    if (picked.length >= wanted) break;
  }
  if (picked.length < Math.min(wanted, scored.length)) {
    for (const candidate of scored) {
      if (picked.includes(candidate)) continue;
      picked.push(candidate);
      if (picked.length >= wanted) break;
    }
  }
  // Read in document order: a revision summary is easier to follow that way.
  picked.sort((a, b) => a.passageIndex - b.passageIndex || a.sentenceIndex - b.sentenceIndex);
  return picked;
}

/** The deterministic summary, used with no API key and as the fallback. */
export function buildLocalSummary({ passages, length, language, keyTerms = [], documents = [] }) {
  const L = LABELS[language] ?? LABELS.en;
  const def = SUMMARY_LENGTHS.find((l) => l.id === length) ?? SUMMARY_LENGTHS[1];
  const scored = rankSentences(passages);
  const picked = pickSpread(scored, def.points);

  if (picked.length === 0) {
    return {
      markdown: [
        `**${L.overview}**`,
        language === 'bn'
          ? 'এই উপকরণ থেকে সারসংক্ষেপ বানানোর মতো পুরো বাক্য পাওয়া যায়নি।'
          :        'No complete sentences could be read out of this material, so there is nothing to summarise yet.',
        '',
        `_${L.local}_`,
      ].join('\n'),
      picked,
    };
  }

  // The overview gives a student the subject in one or two sentences, then
  // the remaining picked facts become key points. Nothing is repeated as a
  // bullet under itself.
  const overviewCount = picked.length >= 3 ? 2 : 1;
  const overviewSources = picked.slice(0, overviewCount);
  const overviewSource = overviewSources[0] ?? null;
  const pointSources = picked.slice(overviewCount);
  const cite = (item) => `[${item.passage.idHint ?? item.passage.id ?? 'S1'}]`;
  const points = pointSources.map((item) => `- ${item.text} ${cite(item)}`);
  const terms = keyTerms.slice(0, def.terms).map((term) => {
    const found = definitionForTerm(term.term, passages);
    if (!found) return `- **${term.term}**`;
    const sourceId = found.passage.idHint ?? found.passage.id;
    return `- **${term.term}** — ${found.text}${sourceId ? ` [${sourceId}]` : ''}`;
  });

  const headings = [];
  for (const passage of passages) {
    const candidates = [passage.heading, ...extractMarkdownHeadings(passage.text)];
    for (const raw of candidates) {
      const heading = String(raw ?? '').replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();
      if (!heading || heading.length < 3) continue;
      if (headings.some((existing) => existing.toLowerCase() === heading.toLowerCase())) continue;
      headings.push(heading);
      if (headings.length >= 8) break;
    }
    if (headings.length >= 8) break;
  }
  let order = '';
  if (headings.length > 0) {
    order = headings.map((heading, index) => `${index + 1}. ${heading}`).join('\n');
  } else if (keyTerms.length > 0) {
    const names = keyTerms.slice(0, 3).map((term) => term.term).join(', ');
    order =
      language === 'bn'
        ? [
            `1. প্রথমে মূল পরিভাষাগুলো ভালোভাবে বুঝে নাও: ${names}।`,
            '2. পুরো উপকরণ পড়ে মূল বিষয়গুলোর মধ্যে সম্পর্ক গুছিয়ে নাও।',
            '3. নিজে সংক্ষিপ্ত উত্তর লিখে বা প্রশ্ন করে যাচাই করো।',
          ].join('\n')
        : [
            `1. Start with the key terms: ${names}.`,
            '2. Read the whole material and connect the key points.',
            '3. Check yourself by explaining each term and key point from memory.',
          ].join('\n');
  } else {
    order = documents
      .slice(0, 8)
      .map((name, index) => `${index + 1}. ${name}`)
      .join('\n');
  }

  let overview;
  if (overviewSource) {
    overview = overviewSources.map((item) => `${item.text} ${cite(item)}`).join(' ');
  } else if (documents.length > 0) {
    const firstDoc = documents[0];
    const firstPage = 1;
    const pageLabel = L.pages ?? 'pages';
    overview = `${L.firstRead ?? 'The material states directly on'} ${firstDoc} ${pageLabel} ${firstPage}.`;
  } else {
    overview = '(no text available)';
  }

  const markdown = [
    `**${L.overview}**`,
    overview,
    '',
    `**${L.points}**`,
    points.join('\n'),
    '',
    `**${L.terms}**`,
    terms.length > 0 ? terms.join('\n') : `_${L.noTerms}_`,
    '',
    `**${L.order}**`,
    order || '- Read the material from the start.',
    '',
    `_${L.local}_`,
  ].join('\n');

  return { markdown, picked };
}

/**
 * Lead sentence for a summary of a single document, extracted directly from
 * the source bytes so it never has to be invented by the model.
 * @param {Buffer} buffer
 * @param {string} format one of the values returned by resolveFormat()
 */
export async function documentOverviewText(buffer, format) {
  if (format === 'pdf') {
    return pdfOverviewText(buffer);
  }
  if (format === 'docx') {
    return normaliseText(docxToText(buffer).text).slice(0, 1400);
  }
  if (format === 'odt') {
    return normaliseText(odtToText(buffer).text).slice(0, 1400);
  }
  if (format === 'doc') {
    return normaliseText(legacyDocToText(buffer).text).slice(0, 1400);
  }
  if (format === 'rtf') {
    return normaliseText(rtfToText(buffer).text).slice(0, 1400);
  }
  return '';
}
/**
 * Keep unreliable pages out of summaries even when a retrieval cache or an
 * older stored material still contains them.
 *
 * Legacy Bengali PDFs can expose visual-order glyphs (for example "েয" or
 * "িনিদর্ষ্ট") that look like Bengali but are not readable words. The
 * retrieval index already excludes those pages and quarantined pages; this
 * second check guarantees that a summary, citation snippet or key-term list
 * can never quote them, regardless of where the passage list came from.
 */
export function filterSummaryPassages(passages) {
  const list = Array.isArray(passages) ? passages : [];
  const byMaterial = new Map();
  for (const passage of list) {
    const key = String(passage?.materialId ?? passage?.material?.id ?? passage?.documentName ?? 'Document');
    if (!byMaterial.has(key)) byMaterial.set(key, []);
    byMaterial.get(key).push(passage);
  }
  const legacyKeys = new Set();
  for (const [key, group] of byMaterial) {
    for (const pageNumber of legacyBanglaPagesFromPassages(group)) {
      legacyKeys.add(`${key}:${Number(pageNumber)}`);
    }
  }
  return list.filter((passage) => {
    if (passage?.source === 'quarantined' || passage?.quarantined === true) return false;
    const key = String(passage?.materialId ?? passage?.material?.id ?? passage?.documentName ?? 'Document');
    return !legacyKeys.has(`${key}:${Number(passage?.pageNumber)}`);
  });
}

export function createSummaryService({ store, retrieval, provider, config, logger }) {
  const providerInfo = provider ? { id: provider.id, label: provider.label, model: provider.model } : null;

  /**
   * @param {{learnerId:string, materialIds?:string[]|null, length?:string, language?:'en'|'bn'|null, focus?:string}} params
   */
  async function summarise({
    learnerId,
    materialIds = null,
    length = null,
    language = null,
    focus = '',
    style = 'overview',
    studentContext = '',
  }) {
    const storedProfile =
      typeof store.getLearningProfile === 'function'
        ? await store.getLearningProfile(learnerId).catch(() => null)
        : null;
    const learningProfile = presentProfile(learnerId, storedProfile);
    const chosenLevel = educationSummary(learningProfile);
    // The student's class picks the detail when the request does not. An
    // explicit choice in the form still wins.
    const requestedLength = SUMMARY_LENGTHS.some((l) => l.id === length) ? length : null;
    const safeLength = requestedLength ?? defaultSummaryLength(chosenLevel.levelId);
    const safeStyle = SUMMARY_STYLES.some((entry) => entry.id === style) ? style : 'overview';
    const resolvedStudentContext = studentContext || describeEducation(learningProfile);

    const all = await retrieval.allPassages(learnerId, materialIds);
    // Older uploads stored raw OCR text with scanner watermarks and lone
    // letters. Clean it here as well so an existing document gets a clean
    // summary, clean citation excerpts and clean key terms without re-upload.
    const usable = filterSummaryPassages(all).map((passage) =>
      passage?.source === 'ocr' ? { ...passage, text: cleanOcrText(passage.text ?? '') } : passage,
    );

    // Validate the requested document ids before anything is read from them.
    // A stale id (a deleted upload, or a document that failed to index) used to
    // be dropped in silence, so the summary described fewer documents than the
    // screen said were selected.
    const selectionWarnings = [];
    const requestedIds = Array.isArray(materialIds) && materialIds.length > 0 ? materialIds : null;
    let allRequestedMissing = false;
    if (requestedIds) {
      const missing = [];
      const notReady = [];
      for (const id of requestedIds) {
        let material = null;
        try {
          material = await store.getMaterial(id, learnerId);
        } catch {
          material = null;
        }
        if (!material) missing.push(id);
        else if (material.status !== 'ready') notReady.push(material.name ?? id);
      }
      if (missing.length > 0) {
        selectionWarnings.push({
          code: 'material_not_found',
          message: `${missing.length} selected document${missing.length > 1 ? 's are' : ' is'} no longer in your library, so ${missing.length > 1 ? 'they were' : 'it was'} left out of this summary. Reload the material list and choose again.`,
        });
      }
      if (notReady.length > 0) {
        selectionWarnings.push({
          code: 'material_not_ready',
          message: `These selected documents have no readable text yet, so they were left out: ${notReady.join(', ')}. Check My Materials for what happened during upload.`,
        });
      }
      allRequestedMissing = missing.length === requestedIds.length;
    }

    if (usable.length === 0) {
      const materials = await store.listMaterials(learnerId);
      if (allRequestedMissing) {
        return {
          ok: false,
          code: 'material_not_found',
          message:
            'The selected documents are no longer in your library. Reload the material list and choose a document again.',
        };
      }
      return {
        ok: false,
        code: materials.length === 0 ? 'no_materials' : 'no_passages',
        message:
          materials.length === 0
            ? 'Upload a document first: a summary can only be built from your own material.'
            : 'The selected material has no indexed text yet. Check My Materials for what happened during upload.',
      };
    }

    // Document order, so the summary follows the material in the order the
    // student selected (or added) it, not the order passages happen to be
    // stored in.
    const selection = Array.isArray(materialIds) && materialIds.length > 0 ? new Map(materialIds.map((id, i) => [id, i])) : null;
    const ordered = [...usable].sort(
      (a, b) =>
        (selection?.get(a.materialId) ?? 0) - (selection?.get(b.materialId) ?? 0) ||
        String(a.material?.createdAt ?? '').localeCompare(String(b.material?.createdAt ?? '')) ||
        String(a.documentName).localeCompare(String(b.documentName)) ||
        (a.pageNumber ?? 0) - (b.pageNumber ?? 0) ||
        (a.index ?? 0) - (b.index ?? 0),
    );

    // Group by document identity, not by display name. Two separate uploads can
    // share a file name ("notes.pdf" saved twice), and grouping by name merged
    // their passages into one section: facts from one PDF were then summarised
    // under the other PDF's heading.
    const byDocument = new Map();
    for (const passage of ordered) {
      const key = String(passage.materialId ?? passage.material?.id ?? passage.documentName ?? 'Document');
      if (!byDocument.has(key)) {
        byDocument.set(key, {
          key,
          materialId: passage.materialId ?? passage.material?.id ?? null,
          material: passage.material ?? null,
          documentName: passage.documentName ?? 'Document',
          passages: [],
        });
      }
      byDocument.get(key).passages.push(passage);
    }
    const documentGroups = [...byDocument.values()];
    // One entry per document. A duplicated name stays listed twice, because it
    // really is two separate documents.
    const documents = documentGroups.map((group) => group.documentName);
    const detected = ordered.find((p) => p.material?.language)?.material?.language ?? null;
    const warnings = [...selectionWarnings];

    const resolvedLanguage = language ?? detected ?? 'en';

    // Coverage: every passage is processed in document order. A document that
    // is longer than one call is split into sequential chunks instead of being
    // sampled, so a fact on the final page is never silently dropped.
    const budget = safeLength === 'detailed' ? config.retrieval.summaryChars * 1.6 : config.retrieval.summaryChars;
    // One document per chunk. Mixing three unrelated documents in a single
    // call made the model summarise whichever one it found most interesting and
    // leave the others out, while the header still claimed every document had
    // been covered. Each document now gets its own summary section.
    const chunks = [];
    // Each document is summarised in its own language when the student asked
    // for "follow the material". A Bangla chapter next to an English chapter
    // used to be forced into the first document's language.
    const documentLanguages = new Map();
    for (const group of documentGroups) {
      const firstLanguage = group.passages.find((p) => p.material?.language)?.material?.language ?? null;
      documentLanguages.set(group.key, firstLanguage);
      const documentLanguage = language ?? firstLanguage ?? 'en';
      const parts =
        safeStyle === 'page'
          ? planPageChunks(group.passages, Math.round(budget))
          : safeStyle === 'chapter' || safeStyle === 'topic'
            ? planHeadingChunks(group.passages, Math.round(budget))
            : planSummaryChunks(group.passages, Math.round(budget)).map((part) => ({
                passages: part,
                sectionTitle: '',
              }));
      parts.forEach((part, index) => {
        chunks.push({
          materialId: group.materialId,
          documentName: group.documentName,
          documentPart: index + 1,
          documentParts: parts.length,
          language: documentLanguage,
          sectionTitle: part.sectionTitle ?? '',
          passages: part.passages,
        });
      });
    }
    const languageSet = new Set(
      [...documentLanguages.entries()]
        .filter(([, value]) => value === 'en' || value === 'bn')
        .map(([, value]) => value),
    );
    if (!language && languageSet.size > 1) {
      warnings.push({
        code: 'mixed_language_summary',
        message:
          'The selected documents are written in different languages, so each section follows the language of its own document.',
      });
    }

    const keyTerms = buildSummaryKeyTerms(ordered, safeLength === 'detailed' ? 16 : 10);

    const notes = [];
    const unsupportedQuotes = [];
    const unsupportedClaims = [];
    const pages = [];
    let globalCitationOffset = 0;
    let usedChars = 0;
    let passagesUsed = 0;
    let chunksFailed = 0;
    let contextTruncated = false;
    let liveChunks = 0;
    let lastError = null;

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
      const chunk = chunks[chunkIndex].passages;
      const documentName = chunks[chunkIndex].documentName;
      const documentId = chunks[chunkIndex].materialId ?? null;
      const documentPart = chunks[chunkIndex].documentPart;
      const documentParts = chunks[chunkIndex].documentParts;
      const chunkLanguage = chunks[chunkIndex].language ?? resolvedLanguage;
      const sectionTitle = chunks[chunkIndex].sectionTitle ?? '';
      if (chunk.length === 0) continue;

      const prepared = preparePassages(chunk.map((p) => ({ ...p, score: undefined })), {
        // The chunk planner already fits this budget. The small allowance stops
        // preparePassages' 200-character tail guard from dropping a short final
        // passage that really fits: content must not vanish between planning
        // and the model call.
        contextChars: Math.round(budget) + 240,
      });
      notes.push(...prepared.notes);
      usedChars += prepared.usedChars;
      passagesUsed += prepared.passages.length;
      if (prepared.truncated) contextTruncated = true;

      // [S#] ids are global across the document, so a citation on summary page
      // three opens the passage it names rather than one from page one.
      const passages = prepared.passages.map((passage, index) => ({
        ...passage,
        id: `S${globalCitationOffset + index + 1}`,
      }));
      globalCitationOffset += passages.length;

      let chunkText = null;
      let chunkLive = false;
      if (provider) {
        try {
          const startedAt = Date.now();
          const response = await provider.chat({
            messages: buildSummaryMessages({
              passages,
              length: safeLength,
              language: chunkLanguage,
              focus,
              // Only the document whose passages are in this call. Passing every
              // selected name let the model mention a file it was never given.
              documents: [documentName],
              style: safeStyle,
              sectionTitle,
              studentContext: resolvedStudentContext,
            }),
            temperature: 0.3,
            maxTokens: safeLength === 'detailed' ? 2600 : 1700,
          });
          chunkText = response.content;
          chunkLive = true;
          liveChunks += 1;
          logger.info('summary section generated', {
            learnerId,
            provider: provider.id,
            model: provider.model,
            ms: Date.now() - startedAt,
            section: chunkIndex + 1,
            passages: passages.length,
            length: safeLength,
          });
        } catch (err) {
          lastError = { code: err.code ?? 'ai_provider_error', message: err.message };
          chunksFailed += 1;
          logger.warn('summary chunk failed, using a local section summary', {
            learnerId,
            provider: provider.id,
            section: chunkIndex + 1,
            code: lastError.code,
            message: err.message,
          });
        }
      }

      if (chunkText === null) {
        const localPassages = passages.map((p) => ({ ...p, idHint: p.id }));
        const local = buildLocalSummary({
          passages: localPassages,
          length: safeLength,
          language: chunkLanguage,
          keyTerms: buildSummaryKeyTerms(localPassages, safeLength === 'detailed' ? 12 : safeLength === 'brief' ? 6 : 10),
          documents: [documentName],
        });
        chunkText = local.markdown;
      }

      const validated = validateCitations(chunkText, passages);
      const cleanedChunk = restoreMaterialSpelling(
        clampAnswer(stripInvalidCitations(chunkText, validated.invalidIds)),
        passages,
      );
      if (validated.invalidIds.length > 0) {
        warnings.push({
          code: 'invalid_citations_removed',
          message: `Removed ${validated.invalidIds.length} citation${validated.invalidIds.length > 1 ? 's' : ''} that did not match any supplied passage.`,
        });
      }
      unsupportedQuotes.push(...findUnsupportedQuotes(cleanedChunk, passages));

      // Check the claims themselves, not only the ids: a sentence that cites a
      // real passage but states a number or a subject that passage never
      // mentions is flagged instead of being shown as sourced.
      const claimCheck = verifyClaimSupport(cleanedChunk, passages);
      for (const claim of claimCheck.claims) {
        if (claim.status === 'unsupported') {
          unsupportedClaims.push({ ...claim, document: documentName, summaryPage: chunkIndex + 1 });
        }
      }

      // Page references describe what was actually sent to the model and
      // cited, not the planned chunk. A passage dropped by the context budget
      // must not appear in the page range.
      const pageNumbers = [
        ...new Set(prepared.passages.map((p) => Number(p.pageNumber)).filter((n) => Number.isFinite(n))),
      ].sort((a, b) => a - b);

      pages.push({
        page: chunkIndex + 1,
        total: chunks.length,
        document: documentName,
        documentId,
        verification: claimCheck.counts,
        documentPart,
        documentParts,
        sectionTitle,
        style: safeStyle,
        language: chunkLanguage,
        summary: cleanedChunk,
        citations: validated.citations,
        generationMode: chunkLive ? 'live' : 'demo',
        pageRange: pageNumbers.length > 0 ? { from: pageNumbers[0], to: pageNumbers.at(-1) } : null,
        pdfPages: pageNumbers,
      });
    }

    warnings.push(...notes);
    if (chunksFailed > 0) {
      warnings.push({
        code: 'summary_chunk_failed',
        message: `${chunksFailed} of ${chunks.length} section(s) could not be summarised by the AI provider, so those sections were built locally from your material. The whole document is still represented.`,
      });
    }
    if (unsupportedQuotes.length > 0) {
      warnings.push({
        code: 'unverified_quotation',
        message: `${unsupportedQuotes.length} quotation${unsupportedQuotes.length > 1 ? 's' : ''} could not be found in the supplied passages. Treat them with suspicion.`,
      });
    }
    if (unsupportedClaims.length > 0) {
      warnings.push({
        code: 'summary_claim_unsupported',
        message: `${unsupportedClaims.length} sentence${unsupportedClaims.length > 1 ? 's' : ''} could not be matched to the passage ${unsupportedClaims.length > 1 ? 'they cite' : 'it cites'}. Open the cited page before you rely on ${unsupportedClaims.length > 1 ? 'them' : 'it'}.`,
        claims: unsupportedClaims.slice(0, 5).map((claim) => ({
          text: claim.text,
          citations: claim.citations,
          reason: claim.reason,
          document: claim.document,
          summaryPage: claim.summaryPage,
        })),
      });
    }

    // Page coverage. A summary must never quietly describe only part of a
    // document, so pages that produced no readable text are named in a warning
    // that the summary screen already shows.
    const indexedByDocument = new Map();
    for (const passage of usable) {
      const key = String(passage.materialId ?? passage.material?.id ?? passage.documentName ?? 'Document');
      if (!indexedByDocument.has(key)) indexedByDocument.set(key, new Set());
      const pageNumber = Number(passage.pageNumber);
      if (Number.isInteger(pageNumber) && pageNumber > 0) indexedByDocument.get(key).add(pageNumber);
    }
    const coverage = [];
    for (const group of documentGroups) {
      const pageCount = Number(group.material?.pageCount) || 0;
      const covered = indexedByDocument.get(group.key) ?? new Set();
      const missing = [];
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        if (!covered.has(pageNumber)) missing.push(pageNumber);
      }
      if (pageCount < 1) {
        coverage.push({
          materialId: group.materialId,
          documentName: group.documentName,
          pageCount: 0,
          processedPages: [...covered].sort((a, b) => a - b),
          missingPages: [],
          reviewPages: [],
          complete: true,
        });
        continue;
      }
      if (missing.length === 0) {
        coverage.push({
          materialId: group.materialId,
          documentName: group.documentName,
          pageCount,
          processedPages: [...covered].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b),
          missingPages: [],
          reviewPages: [],
          complete: true,
        });
        continue;
      }
      // A page stored for review (a scan, a damaged text layer) is a different
      // problem from a page that was never extracted, so they are reported apart.
      const reviewOnly = new Set();
      try {
        if (group.materialId && typeof store.readPassages === 'function') {
          const stored = (await store.readPassages(group.materialId)) ?? [];
          const legacyPages = legacyBanglaPagesFromPassages(stored);
          for (const passage of stored) {
            const pageNumber = Number(passage.pageNumber);
            if (!missing.includes(pageNumber)) continue;
            if (passage?.source === 'quarantined' || passage?.quarantined === true || legacyPages.has(pageNumber)) {
              reviewOnly.add(pageNumber);
            }
          }
        }
      } catch {
        // Coverage reporting is advisory: it must never fail a summary.
      }
      const notRead = missing.filter((pageNumber) => !reviewOnly.has(pageNumber));
      // What the screen shows as "pages read" and "pages not read". A page in
      // review was extracted but is unreliable, so it is named apart.
      coverage.push({
        materialId: group.materialId,
        documentName: group.documentName,
        pageCount,
        processedPages: [...covered].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b),
        missingPages: notRead.slice().sort((a, b) => a - b),
        reviewPages: [...reviewOnly].sort((a, b) => a - b),
        complete: false,
      });
      if (notRead.length > 0) {
        warnings.push({
          code: 'missing_pages',
          pages: notRead,
          document: group.documentName,
          message: `${pageListLabel(notRead)} of "${group.documentName}" gave no readable text, so this summary does not cover ${notRead.length > 1 ? 'those pages' : 'that page'}.`,
        });
      }
      if (reviewOnly.size > 0) {
        const list = [...reviewOnly].sort((a, b) => a - b);
        warnings.push({
          code: 'unprocessed_pages',
          pages: list,
          document: group.documentName,
          message: `${pageListLabel(list)} of "${group.documentName}" could not be read reliably (scanned or damaged text), so ${list.length > 1 ? 'they were' : 'it was'} left out of this summary. Re-read the file with OCR or correct the text on ${list.length > 1 ? 'those pages' : 'that page'}.`,
        });
      }
    }

    const verificationCounts = pages.reduce(
      (sum, page) => {
        const counts = page.verification ?? {};
        return {
          verified: sum.verified + (counts.verified ?? 0),
          unsupported: sum.unsupported + (counts.unsupported ?? 0),
          cannotJudge: sum.cannotJudge + (counts.cannotJudge ?? 0),
          uncited: sum.uncited + (counts.uncited ?? 0),
        };
      },
      { verified: 0, unsupported: 0, cannotJudge: 0, uncited: 0 },
    );

    const finalPages = dedupeSummaryPages(pages);
    const citations = finalPages.flatMap((page) => page.citations);
    const combined =
      finalPages.length <= 1
        ? finalPages[0]?.summary ?? ''
        : finalPages
            .map(
              (page) => {
                const label = page.sectionTitle
                  ? `${page.document} \u2014 ${page.sectionTitle}`
                  : page.document
                    ? `${page.document}${(page.documentParts ?? 1) > 1 ? ` (part ${page.documentPart} of ${page.documentParts})` : ''}`
                    : `Section ${page.page}`;
                const range = page.pdfPages?.length
                  ? ` (${pageRangeText(page.pdfPages)})`
                  : page.pageRange
                    ? ` (pages ${page.pageRange.from}\u2013${page.pageRange.to})`
                    : '';
                return `## ${label}${range}\n\n${page.summary}`;
              },
            )
            .join('\n\n');
    const cleaned = clampAnswer(combined);
    const generationMode = liveChunks === 0 ? 'demo' : 'live';
    const title =
      documents.length === 1
        ? `Summary of ${documents[0]}`
        : `Combined summary of ${documents.length} documents`;
    if (contextTruncated) {
      warnings.push({
        code: 'summary_context_truncated',
        message:
          'Some passages were shortened to fit the summary context budget. The cited pages are the ones actually used.',
      });
    }
    const fallback =
      chunksFailed > 0
        ? lastError ?? { code: 'summary_chunk_failed', message: 'Some sections could not be summarised by the AI provider.' }
        : null;

    const provenance =
      generationMode === 'live'
        ? `${providerInfo.label} (${providerInfo.model}) summarised all ${passagesUsed} passage(s) across ${finalPages.length} summary page(s) from ${documents.length} document(s). Every citation was checked against the passages that were supplied, and ${citations.length} were used.`
        : fallback
          ? `Built locally by quoting your own material. The AI provider could not be used: ${fallback.message} Every citation was checked against the passages that were supplied, and ${citations.length} were used.`
          : `Built locally by selecting and quoting sentences from your own material. Every citation was checked against the passages that were supplied, and ${citations.length} were used. No AI provider key is configured, so no text left this machine.`;

    return {
      ok: true,
      title,
      documents,
      summary: cleaned,
      // Summary pages are the pagination unit. `page` counts summary pages;
      // `pageRange` and `pdfPages` are the original PDF page numbers, which are
      // a different thing and are shown as such in the UI.
      pages: finalPages,
      generationMode,
      provider: providerInfo,
      fallback,
      citations,
      keyTerms,
      warnings,
      // Per document: how many pages it has, which were read, which gave no
      // text and which are waiting for review. The screen lists them so the
      // student can see the summary's real coverage.
      coverage,
      unsupportedQuotes,
      verification: verificationCounts,
      language: resolvedLanguage,
      length: safeLength,
      style: safeStyle,
      level: chosenLevel,
      provenance,
      stats: {
        documents,
        passagesAvailable: usable.length,
        passagesUsed,
        summaryPages: finalPages.length,
        chunksFailed,
        complete: chunksFailed === 0,
        contextCharsUsed: usedChars,
        truncated: contextTruncated,
      },
    };
  }

  return { summarise, providerInfo };
}

export default createSummaryService;
