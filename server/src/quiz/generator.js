/**
 * Quiz generation.
 *
 * Both paths are grounded, and the deterministic one is not a degraded
 * placeholder - it is a real, working multiple-choice generator:
 *
 *   1. Candidate definitions are extracted from the student's own passages with
 *      a pattern matcher ("X is/are/refers to/means ...").
 *   2. One candidate becomes the stem; the distractors are definitions of OTHER
 *      real terms from the material, never invented text.
 *   3. Option order is shuffled with a seeded PRNG derived from the quiz id, so
 *      generation is reproducible and testable while still not being fixed.
 *
 *   3. When more questions are needed, or in challenge mode, reverse definition
 *      questions (definition -> term) and conceptual true/false questions are
 *      built from the same real terms. A false true/false statement swaps one
 *      concept's term into another concept's definition.
 *
 * Questions never mention a file name, page number or "which sentence appears
 * in the document". Source metadata is kept only for citation and explanation.
 *
 * The AI path asks for strict JSON, then validates it with a schema and maps
 * every `sourceIds` entry back to a passage that was actually retrieved. Any
 * question that cannot be traced to a real passage is dropped, and if too few
 * survive we fall back to the deterministic generator rather than ship
 * unsupported questions.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { splitSentences, detectLanguage } from '../ai/extractive-utils.js';
import { buildQuizMessages } from '../ai/prompts.js';
import { extractKeyTerms } from '../ai/keyterms.js';
import { screenPassage } from '../ai/grounding.js';
import { parseModelJson } from '../ai/modelJson.js';
import { GENERAL_TOPIC, topicLabelFor } from './topics.js';

const MIN_OPTIONS = 4;
const BANGLA_SCRIPT_RE = /[\u0980-\u09FF]/;

/** Script of a term or sentence, so answer options in one question share one script. */
function scriptOf(text) {
  return BANGLA_SCRIPT_RE.test(String(text ?? '')) ? 'bn' : 'en';
}

const AiQuizSchema = z.object({
  questions: z
    .array(
      z.object({
        prompt: z.string().trim().min(12).max(600),
        options: z.array(z.string().trim().min(1).max(400)).length(MIN_OPTIONS),
        answerIndex: z.number().int().min(0).max(MIN_OPTIONS - 1),
        explanation: z.string().trim().min(5).max(900),
        sourceIds: z.array(z.string().trim()).min(1),
      }),
    )
    .min(1),
});

// A quiz question must test the lesson, not the file. These patterns catch
// questions that ask about a file name, a page number or "what appears in the
// PDF" so such a question is never shown to a student.
const SOURCE_FILE_RE = /\.(?:pdf|txt|md|markdown|docx?|docm|rtf|odt)\b/i;
const SOURCE_PAGE_RE = /\bpages?\s+\d+/i;
const SOURCE_PHRASE_RE =
  /\b(?:according to|as (?:stated|written|mentioned) in|appears? in|appear in|is written in|in the (?:passage|document|text|pdf|file)|from the (?:passage|document|text|pdf|file)|the (?:passage|document|text|pdf|file) (?:says|states|mentions))\b/i;

// Older quiz generators asked which sentence appeared in a file, or which word
// was defined on a page. Those stored quizzes must not come back in Practice
// history: they test the file, not the concept. "According to the equation" is
// allowed; only a source name or page number marks a legacy question.
const LEGACY_SOURCE_PROMPT_RE =
  /\.(?:pdf|txt|md|markdown|docx?|docm|rtf|odt)\b|\bpages?\s+\d+|\b(?:actually\s+appears?\s+in|appears?\s+in|appear\s+in|is\s+written\s+in|in\s+the\s+(?:passage|document|text|pdf|file)|from\s+the\s+(?:passage|document|text|pdf|file)|the\s+(?:passage|document|text|pdf|file)\s+(?:says|states|mentions)|according\s+to\s+(?:the\s+)?(?:passage|document|text|pdf|file|notes?))\b|নামক\s+উপকরণ|নথিতে\s+আছে|নম্বর\s+পৃষ্ঠায়|পৃষ্ঠা\s*\d+/i;

/** Does a stored quiz contain an old source-lookup question instead of a concept question? */
export function quizHasLegacySourceQuestions(quiz) {
  return (quiz?.questions ?? []).some((question) => LEGACY_SOURCE_PROMPT_RE.test(String(question?.prompt ?? '')));
}

function mentionsSource(text, passages) {
  const value = String(text ?? '');
  if (SOURCE_FILE_RE.test(value) || SOURCE_PAGE_RE.test(value) || SOURCE_PHRASE_RE.test(value)) return true;
  const lower = value.toLowerCase();
  for (const passage of passages ?? []) {
    const name = String(passage?.documentName ?? '').trim().toLowerCase();
    if (!name) continue;
    if (name.length >= 4 && lower.includes(name)) return true;
    const base = name.replace(/\.[a-z0-9]+$/i, '');
    if (base.length >= 6 && lower.includes(base)) return true;
  }
  return false;
}

/** Keep explanations about the idea; replace source file names with "your material". */
function cleanExplanation(text, passages) {
  let out = String(text ?? '');
  const names = [];
  for (const passage of passages ?? []) {
    const name = String(passage?.documentName ?? '').trim();
    if (!name) continue;
    names.push(name);
    const base = name.replace(/\.[a-z0-9]+$/i, '');
    if (base.length >= 6) names.push(base);
  }
  names.sort((a, b) => b.length - a.length);
  for (const name of names) {
    out = out.split(`"${name}"`).join('your material');
    out = out.split(`'${name}'`).join('your material');
    out = out.split(name).join('your material');
  }
  return out.replace(/your material\s+your material/gi, 'your material').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Shuffle AI-written options so the correct answer is not always in position 0. */
function shuffleQuizOptions(options, answerIndex) {
  const indexed = options.map((text, i) => ({ text, correct: i === answerIndex }));
  for (let i = indexed.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
  }
  return { options: indexed.map((o) => o.text), answerIndex: indexed.findIndex((o) => o.correct) };
}

/** Deterministic PRNG (mulberry32) so shuffles are reproducible per quiz. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFrom(text) {
  const hash = crypto.createHash('sha256').update(text).digest();
  return hash.readUInt32BE(0);
}

function shuffled(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Markdown emphasis, code ticks and bullets are formatting, not words. A
 * heading such as "**Atomicity** guarantees ..." must match the same pattern a
 * plain "Atomicity guarantees ..." matches, or a well written .md chapter
 * produces no cards at all.
 */
function stripMarkdown(raw) {
  return String(raw)
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•◦▪]\s+/gm, '');
}

/**
 * The sentence splitter cannot see that "# Database transactions" is a title,
 * so a title line arrives fused to the first real sentence. Drop up to three
 * leading lines that are short and contain no sentence punctuation.
 */
function dropLeadHeadings(raw) {
  let working = String(raw);
  for (let i = 0; i < 3; i += 1) {
    const match = working.match(/^\s*([^\n]{0,90})\n+([\s\S]+)$/);
    if (!match) break;
    const line = match[1].trim();
    if (!line) {
      working = match[2];
      continue;
    }
    const isHeading = line.length <= 60 && !/[.!?।]/.test(line);
    if (!isHeading) break;
    working = match[2];
  }
  return working;
}

const DEFINITION_RE =
  /^(?<term>[A-Z][\w\s\-'()/]{2,68}?|[a-z][a-z\s\-']{3,48}?)\s+(?:is|are|was|were|refers to|refer to|means|is defined as|are defined as|describes|denotes|guarantees|ensures|permits|allows|prevents|requires|states|determines|specifies|represents|measures|converts|transmits|stores|generates|integrates|connects|controls|produces)\s+(?<def>.{25,})$/;

/**
 * The Bangla form of the same pattern: "ক্লোরোফিল হলো সবুজ পাতায় পাওয়া রঞ্জক...".
 * Without it a Bangla document could be uploaded and searched but never quizzed
 * offline, because the deterministic generator only knew English definitions.
 */
const BANGLA_DEFINITION_RE =
  /^(?<term>[\u0980-\u09FF][\u0980-\u09FF\s\-()]{1,60}?)\s+(?:হলো|হচ্ছে|হল|বলা হয়|বলে|মানে|অর্থ)\s+(?<def>.{25,})$/;

/**
 * Match a definition sentence in either script.
 * @returns {{term:string, definition:string}|null}
 */
export function matchDefinition(sentence) {
  const match = sentence.match(DEFINITION_RE) ?? sentence.match(BANGLA_DEFINITION_RE);
  if (!match?.groups?.term) return null;
  let term = match.groups.term.trim();
  term = term.replace(/^(the|a|an)\s+/i, '').replace(/^term\s+/i, '');
  // "মাইটোকন্ড্রিয়াকে বলে ..." defines মাইটোকন্ড্রিয়া, not "...কে".
  if (term.length > 3 && term.endsWith('কে')) term = term.slice(0, -2).trim();
  return { term, definition: match.groups.def };
}

function clip(text, max = 240) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Words that cannot begin a noun phrase. A "term" starting with one of these is
 * a clause, not a term: matching "Either every operation in the transaction is
 * applied, or none of them is applied at all" used to produce the stem
 * "what does Either every operation in the transaction mean?".
 */
const CLAUSE_INITIAL_WORDS = new Set([
  'either', 'neither', 'both', 'and', 'or', 'but', 'so', 'yet', 'for', 'nor',
  'when', 'whenever', 'if', 'unless', 'until', 'whether', 'while', 'whereas',
  'because', 'although', 'though', 'since', 'after', 'before', 'once',
  'there', 'here', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their',
  'he', 'she', 'we', 'you', 'one', 'some', 'all', 'every', 'each', 'many', 'most',
  'few', 'no', 'none', 'not', 'half', 'part', 'such', 'following', 'below', 'above',
  'given', 'shown', 'listed',
  // Bangla equivalents: these begin a clause, not a noun phrase.
  'এবং', 'কিন্তু', 'অথচ', 'যখন', 'যদি', 'যেহেতু', 'কারণ', 'তাই', 'অতএব', 'তবে',
  'যদিও', 'এটি', 'এটা', 'এই', 'সেটি', 'সেটা', 'তারা', 'আমরা', 'আপনি', 'সব',
  'প্রতিটি', 'অনেক', 'কিছু', 'তিনি', 'মধ্যে', 'এখানে', 'সেখানে', 'নিচে',
]);

/** Pull definition-style sentences out of a passage with position metadata. */
export function extractDefinitions(passages) {
  const found = [];
  for (const passage of passages) {
    const heading = passage.heading ? String(passage.heading).replace(/\s+/g, ' ').trim() : '';
    for (const raw of splitSentences(passage.text)) {
      let sentence = stripMarkdown(dropLeadHeadings(raw)).replace(/\s+/g, ' ').trim();
      // A title line usually has no full stop, so it arrives fused to the first
      // real sentence: "Photosynthesis - lecture notes Photosynthesis is the
      // process...". Strip the title before matching, or the term becomes the
      // title and the question reads as nonsense.
      if (heading && sentence.toLowerCase().startsWith(heading.toLowerCase())) {
        const rest = sentence.slice(heading.length).replace(/^[\s:\u2013\u2014-]+/, '').trim();
        if (rest.length >= 45) sentence = rest;
      }
      if (sentence.length < 45 || sentence.length > 420) continue;
      // "The term X was coined by ..." is etymology, not a definition of X.
      // Asking "What does X mean?" with that sentence as the answer taught the
      // wrong thing, and "The term X" also produced the awkward stem "What is
      // term X?".
      if (/^the\s+term\b/i.test(sentence)) continue;
      const match = matchDefinition(sentence);
      if (!match) continue;
      // "A washing machine is an example of an open-loop control system" is an
      // example, not a definition of "washing machine". Using it produced the
      // weak question "What does washing machine mean?" with an "example of"
      // option. Keep real definitions and functional descriptions only.
      if (/^(?:an?\s+)?(?:common\s+|typical\s+|classic\s+|well[- ]known\s+|good\s+|simple\s+|familiar\s+)?examples?\s+of\b/i.test(match.definition)) continue;
      // Discourse such as "The following are some important applications..."
      // is a lead-in, not a definition of the word "following".
      if (/^(?:some|several|many|various|the\s+following|as\s+follows|listed\s+below)\b/i.test(match.definition)) continue;
      if (/^(?:one\s+of|a\s+type\s+of|a\s+kind\s+of|used\s+(?:as|to|for|in))\b/i.test(match.definition)) continue;
      // A passive relation is not a definition: "The actual output is compared
      // with the desired output" used to produce "What is actual output?".
      if (
        /^(?:compared|measured|calculated|computed|called|known|shown|given|sent|fed|passed|applied|used|found|taken|seen|made|done|placed|located|situated|connected|coupled|attached|linked|related|converted|transformed|changed|adjusted|controlled|regulated|described|represented|denoted|listed|included|classified|considered|treated|regarded)\b/i.test(
          match.definition,
        )
      ) {
        continue;
      }
      const term = match.term;
      if (term.length < 3 || term.length > 60) continue;
      if (/^(it|this|that|these|those|there|they|he|she|we|you|i)$/i.test(term)) continue;
      // A term is a short noun phrase. These three tests reject the sentences
      // where the pattern matched a whole clause instead: "A transaction should
      // appear to run as if it were the only transaction..." used to yield the
      // stem "what is transaction should appear to run as if it?".
      const termWords = term.split(/\s+/);
      if (termWords.length > 5) continue;
      if (CLAUSE_INITIAL_WORDS.has(termWords[0].toLowerCase())) continue;
      if (term.includes(',')) continue;
      found.push({
        term,
        definition: sentence,
        passageId: passage.passageId ?? passage.id,
        documentName: passage.documentName,
        pageNumber: passage.pageNumber,
        heading: passage.heading ?? null,
        materialId: passage.materialId,
      });
    }
  }
  return found;
}

// Questions test the concept itself. A file name or page number in the question
// stem makes a quiz read like a document lookup instead of a lesson test, and
// students do not want that. The source is still recorded in `source` for the
// citation link and the explanation.
const QUESTION_TEMPLATES = {
  en: [
    (term) => `What does ${term} mean?`,
    (term) => `What is ${term}?`,
    (term) => `Which option best defines ${term}?`,
  ],
  bn: [
    (term) => `${term} বলতে কী বোঝায়?`,
    (term) => `${term} কী?`,
    (term) => `${term}-এর সবচেয়ে উপযুক্ত সংজ্ঞা কোনটি?`,
  ],
};

/** Turn a definition candidate into a four-option MCQ using real definitions. */
function buildDefinitionQuestion({ candidate, pool, index, rng, language = 'en' }) {
  const sameTerm = (a) => a.term.toLowerCase() === candidate.term.toLowerCase();
  // Prefer distractors from other documents: they read as plausible while being
  // clearly distinguishable by source.
  const others = pool.filter(
    (c) =>
      !sameTerm(c) &&
      c.definition !== candidate.definition &&
      scriptOf(c.definition) === scriptOf(candidate.definition),
  );
  const crossDoc = others.filter((c) => c.documentName !== candidate.documentName);
  const ordered = [...crossDoc, ...others];
  const seenText = new Set([candidate.definition]);
  const distractors = [];
  for (const other of ordered) {
    if (seenText.has(other.definition)) continue;
    seenText.add(other.definition);
    distractors.push(other);
    if (distractors.length === MIN_OPTIONS - 1) break;
  }
  if (distractors.length < MIN_OPTIONS - 1) return null;

  const correctOption = clip(candidate.definition);
  const options = shuffled(
    [
      { text: correctOption, correct: true },
      ...distractors.map((d) => ({ text: clip(d.definition), correct: false })),
    ],
    rng,
  );

  const templates = QUESTION_TEMPLATES[language] ?? QUESTION_TEMPLATES.en;
  const template = templates[index % templates.length];
  const explanation =
    language === 'bn'
      ? [
          `আপনার উপকরণে ${candidate.pageNumber} নম্বর পৃষ্ঠায় বলা হয়েছে: "${clip(
            candidate.definition,
            200,
          )}"`,
          `অন্য বিকল্পগুলো ${distractors.map((d) => d.term).join(', ')} সম্পর্কে বলে।`,
        ].join(' ')
      : [
          `Your material states, on page ${candidate.pageNumber}: "${clip(
            candidate.definition,
            200,
          )}"`,
          `The other options describe ${distractors.map((d) => d.term).join(', ')}.`,
        ].join(' ');

  return {
    type: 'mcq',
    prompt: template(candidate.term),
    options: options.map((o) => o.text),
    answerIndex: options.findIndex((o) => o.correct),
    explanation,
    // The concept comes from the material's own heading. A document name is not
    // a concept: it says nothing about what the question tests.
    topic: topicLabelFor(candidate.heading),
    source: {
      materialId: candidate.materialId,
      documentName: candidate.documentName,
      pageNumber: candidate.pageNumber,
      passageId: candidate.passageId,
    },
    generationMode: 'demo',
  };
}

/** Distinct distractor terms from other concepts in the same material. */
function pickTermDistractors({ candidate, pool, count = MIN_OPTIONS - 1 }) {
  const seen = new Set([candidate.term.toLowerCase()]);
  const terms = [];
  for (const other of pool) {
    const key = other.term.toLowerCase();
    if (seen.has(key)) continue;
    if (other.term.trim().length < 2) continue;
    if (scriptOf(other.term) !== scriptOf(candidate.term)) continue;
    seen.add(key);
    terms.push(other.term.trim());
    if (terms.length === count) break;
  }
  return terms;
}

/**
 * The reverse of a definition MCQ: show the definition and ask for the term.
 * The distractors are other real terms from the material, never invented names.
 */
function buildTermQuestion({ candidate, pool, index, rng, language = 'en' }) {
  const distractors = pickTermDistractors({ candidate, pool });
  if (distractors.length < MIN_OPTIONS - 1) return null;
  const options = shuffled(
    [
      { text: candidate.term, correct: true },
      ...distractors.map((term) => ({ text: term, correct: false })),
    ],
    rng,
  );
  const prompt =
    language === 'bn'
      ? index % 2 === 0
        ? `নিচের বর্ণনাটির সঙ্গে কোন পরিভাষাটি মেলে? "${clip(candidate.definition, 220)}"`
        : `"${clip(candidate.definition, 220)}" — এটি কোন পরিভাষার সংজ্ঞা?`
      : index % 2 === 0
        ? `Which term matches this description? "${clip(candidate.definition, 220)}"`
        : `Which term is described by this statement? "${clip(candidate.definition, 220)}"`;
  return {
    type: 'mcq',
    prompt,
    options: options.map((o) => o.text),
    answerIndex: options.findIndex((o) => o.correct),
    explanation:
      language === 'bn'
        ? `সঠিক উত্তর "${candidate.term}"। আপনার উপকরণে ${candidate.pageNumber} নম্বর পৃষ্ঠায় বলা হয়েছে: "${clip(candidate.definition, 180)}"`
        : `The term is "${candidate.term}". Your material states, on page ${candidate.pageNumber}: "${clip(candidate.definition, 180)}"`,
    topic: topicLabelFor(candidate.heading),
    source: {
      materialId: candidate.materialId,
      documentName: candidate.documentName,
      pageNumber: candidate.pageNumber,
      passageId: candidate.passageId,
    },
    generationMode: 'demo',
  };
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function articleFor(term) {
  return /^[aeiou]/i.test(String(term ?? '').trim()) ? 'an' : 'a';
}

/** Swap one concept's term into another concept's definition to build a false statement. */
function swapTermInDefinition(definition, fromTerm, toTerm) {
  const from = String(fromTerm ?? '').trim();
  const to = String(toTerm ?? '').trim();
  if (!from || !to) return null;
  const escaped = escapeRegExp(from);
  const articlePattern = new RegExp(`\\b(a|an|the)\\s+${escaped}\\b`, 'i');
  if (articlePattern.test(definition)) {
    // Abstract concept names take no article: "Atomicity is a sequence ...",
    // never "An Atomicity is a sequence ..." or "A Durability is ...".
    const abstractConcept = /(?:ity|ness|tion|sion|ment|ance|ence|ship|ism|hood|dom)$/i.test(to);
    return definition.replace(articlePattern, (match, article) => {
      const capitalised = `${to[0].toUpperCase()}${to.slice(1)}`;
      if (abstractConcept) return /^[A-Z]/.test(article) ? capitalised : to;
      const word = articleFor(to);
      return /^[A-Z]/.test(article) ? `${word[0].toUpperCase()}${word.slice(1)} ${capitalised}` : `${word} ${to}`;
    });
  }
  const plain = new RegExp(escaped, 'i');
  if (!plain.test(definition)) return null;
  // Keep the sentence's capital letter when a sentence-initial term is swapped
  // ("Mechatronics is ..." -> "Mechatronic system is ...", not "mechatronic").
  return definition.replace(plain, (match) =>
    /^[A-Z]/.test(match) ? `${to[0].toUpperCase()}${to.slice(1)}` : to,
  );
}

/**
 * A true/false question about a real concept, not about whether a sentence is
 * on a page. A true statement states a definition from the material; a false
 * statement swaps in another concept's term, so the mistake is a real
 * conceptual mismatch ("An index is a unit of work that is committed in full
 * or rolled back entirely" - false, that describes a transaction).
 */
function buildTrueFalseQuestion({ candidate, pool, index, rng, language = 'en' }) {
  const others = pool.filter(
    (other) =>
      other.term.toLowerCase() !== candidate.term.toLowerCase() &&
      other.definition !== candidate.definition &&
      scriptOf(other.term) === scriptOf(candidate.term) &&
      scriptOf(other.definition) === scriptOf(candidate.definition) &&
      other.definition.toLowerCase().includes(other.term.toLowerCase()),
  );
  let falseStatement = null;
  let swappedFrom = null;
  for (const other of others) {
    const swapped = swapTermInDefinition(other.definition, other.term, candidate.term);
    if (!swapped) continue;
    if (swapped.toLowerCase() === candidate.definition.toLowerCase()) continue;
    if (!swapped.toLowerCase().includes(candidate.term.toLowerCase())) continue;
    falseStatement = swapped;
    swappedFrom = other;
    break;
  }

  const makeFalse = Boolean(falseStatement) && index % 2 === 1;
  const statement = makeFalse ? falseStatement : candidate.definition;
  const labels = language === 'bn' ? ['সত্য', 'মিথ্যা'] : ['True', 'False'];
  return {
    type: 'true_false',
    prompt:
      language === 'bn'
        ? `সত্য না মিথ্যা: "${clip(statement, 260)}"`
        : `True or false: "${clip(statement, 260)}"`,
    options: labels,
    answerIndex: makeFalse ? 1 : 0,
    explanation: makeFalse
      ? language === 'bn'
        ? `এটি মিথ্যা। "${candidate.term}" আসলে যা বোঝায়: "${clip(candidate.definition, 200)}" (${candidate.pageNumber} নম্বর পৃষ্ঠা)। উপরের বাক্যটি ${swappedFrom.term}-এর ধারণার সঙ্গে মিলিয়ে বলা হয়েছে।`
        : `This is false. ${candidate.term[0].toUpperCase()}${candidate.term.slice(1)} is actually described as: "${clip(candidate.definition, 200)}" (page ${candidate.pageNumber}). The statement mixes in the idea of ${swappedFrom.term}.`
      : language === 'bn'
        ? `এটি সত্য। আপনার উপকরণে ${candidate.pageNumber} নম্বর পৃষ্ঠায় বলা হয়েছে: "${clip(candidate.definition, 200)}"`
        : `This is true. Your material states, on page ${candidate.pageNumber}: "${clip(candidate.definition, 200)}"`,
    topic: topicLabelFor(candidate.heading),
    source: {
      materialId: candidate.materialId,
      documentName: candidate.documentName,
      pageNumber: candidate.pageNumber,
      passageId: candidate.passageId,
    },
    generationMode: 'demo',
  };
}

/**
 * Fill-in-the-blank concept question used when a document has too few
 * definition sentences. The blank hides a real key term in a real sentence,
 * and the options are other real terms from the same material. No file name or
 * page is mentioned in the question.
 */
function buildClozeQuestion({ passage, pool, index, rng, language = 'en', keyTerms = null }) {
  const terms =
    keyTerms ??
    extractKeyTerms(pool, { limit: 24, minCount: 1, maxSpread: 1 })
      .map((t) => t.term)
      .filter(Boolean);
  const seenTerms = new Set();
  const cleanTerms = [];
  for (const raw of terms) {
    const term = String(raw ?? '').trim();
    if (term.length < 3) continue;
    const key = term.toLowerCase();
    if (seenTerms.has(key)) continue;
    seenTerms.add(key);
    cleanTerms.push(term);
  }
  if (cleanTerms.length < MIN_OPTIONS) return null;

  const candidates = [];
  for (const p of pool) {
    const text = String(p.text ?? '');
    for (const raw of splitSentences(text)) {
      const sentence = raw.replace(/\s+/g, ' ').trim();
      if (sentence.length < 45 || sentence.length > 280) continue;
      if (screenPassage(sentence).suspicious) continue;
      for (const term of cleanTerms) {
        const pattern = new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(term)}(?![\\p{L}\\p{M}])`, 'iu');
        if (pattern.test(sentence)) {
          candidates.push({ sentence, term, passage: p });
          break;
        }
      }
    }
  }
  if (candidates.length === 0) return null;
  const pick = candidates[index % candidates.length];
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(pick.term)}(?![\\p{L}\\p{M}])`, 'iu');
  const cloze = pick.sentence.replace(pattern, '_____');
  const distractors = cleanTerms.filter(
    (t) =>
      t.toLowerCase() !== pick.term.toLowerCase() &&
      scriptOf(t) === scriptOf(pick.term),
  );
  if (distractors.length < MIN_OPTIONS - 1) return null;
  const chosen = shuffled(distractors, rng).slice(0, MIN_OPTIONS - 1);
  const options = shuffled(
    [{ text: pick.term, correct: true }, ...chosen.map((t) => ({ text: t, correct: false }))],
    rng,
  );
  const sourcePassage = pick.passage;
  return {
    type: 'mcq',
    prompt:
      language === 'bn'
        ? `নিচের বাক্যটির শূন্যস্থানে সঠিক পরিভাষাটি বসাও: "${cloze}"`
        : `Choose the correct term to complete the statement: "${cloze}"`,
    options: options.map((o) => o.text),
    answerIndex: options.findIndex((o) => o.correct),
    explanation:
      language === 'bn'
        ? `সঠিক উত্তর "${pick.term}"। পূর্ণ বাক্যটি হলো: "${clip(pick.sentence, 240)}" আপনার উপকরণে ${sourcePassage.pageNumber} নম্বর পৃষ্ঠায় এটি বলা হয়েছে।`
        : `The correct term is "${pick.term}". The complete statement reads: "${clip(pick.sentence, 240)}" Your material states this, on page ${sourcePassage.pageNumber}.`,
    topic: topicLabelFor(sourcePassage.heading),
    source: {
      materialId: sourcePassage.materialId,
      documentName: sourcePassage.documentName,
      pageNumber: sourcePassage.pageNumber,
      passageId: sourcePassage.passageId ?? sourcePassage.id,
    },
    generationMode: 'demo',
  };
}

/** A short-answer question whose answer is a term defined in the material. */
function buildShortAnswerQuestion({ candidate, language = 'en' }) {
  return {
    type: 'short_answer',
    prompt:
      language === 'bn'
        ? `নিচের সংজ্ঞার সঙ্গে মেলে এমন পরিভাষাটি লেখো: "${clip(candidate.definition, 220)}"`
        : `Write the term that matches this definition: "${clip(candidate.definition, 220)}"`,
    options: [],
    answerIndex: null,
    acceptedAnswers: [candidate.term],
    explanation:
      language === 'bn'
        ? `সঠিক উত্তর: "${candidate.term}"। আপনার উপকরণে ${candidate.pageNumber} নম্বর পৃষ্ঠায় বলা হয়েছে: "${clip(candidate.definition, 200)}"`
        : `The term is "${candidate.term}". Your material states, on page ${candidate.pageNumber}: "${clip(candidate.definition, 200)}"`,
    topic: topicLabelFor(candidate.heading),
    source: {
      materialId: candidate.materialId,
      documentName: candidate.documentName,
      pageNumber: candidate.pageNumber,
      passageId: candidate.passageId,
    },
    generationMode: 'demo',
  };
}

/**
 * Deterministic grounded quiz builder.
 * @returns {{questions:object[], reason:string|null}}
 */
/**
 * The question styles this generator can actually produce, grounded:
 *
 *   recall - definition questions only ("what does X mean?").
 *   mixed  - definitions plus statement-recognition questions drawn from the
 *            same passages. Nothing is phrased as an application or scenario
 *            question, because the material cannot support one without
 *            inventing the scenario.
 */
export const QUIZ_STYLES = ['recall', 'mixed'];

export const QUIZ_DIFFICULTIES = ['foundation', 'standard', 'challenge'];

export function buildDeterministicQuiz({
  passages,
  questionCount,
  seedText,
  language = 'en',
  style = 'mixed',
  difficulty = 'standard',
}) {
  const rng = mulberry32(seedFrom(seedText));
  const targetScript = language === 'bn' ? 'bn' : 'en';
  const allDefinitions = extractDefinitions(passages);
  // A library can hold English and Bangla notes together. Keep the quiz in the
  // chosen language instead of putting a Bangla true/false statement inside an
  // English quiz. If the chosen language has no definitions at all (for
  // example a forced Bangla quiz over English notes), use the old fallback so
  // a quiz is still produced.
  const sameLanguage = allDefinitions.filter((d) => scriptOf(d.definition) === targetScript);
  const restrictToLanguage = sameLanguage.length > 0;
  const definitions = restrictToLanguage ? sameLanguage : allDefinitions;
  const languagePassages = restrictToLanguage
    ? passages.filter((p) => scriptOf(p.text) === targetScript)
    : passages;
  let questions = [];
  const mcqCandidates = [];

  // Only definitions whose sentence is not itself injection-like.
  const safeDefinitions = definitions.filter((d) => !screenPassage(d.definition).suspicious);

  if (safeDefinitions.length >= MIN_OPTIONS) {
    // Spread the stems across documents so one document cannot dominate.
    const byDocument = new Map();
    for (const candidate of safeDefinitions) {
      const list = byDocument.get(candidate.documentName) ?? [];
      list.push(candidate);
      byDocument.set(candidate.documentName, list);
    }
    const interleaved = [];
    let more = true;
    for (let round = 0; more; round += 1) {
      more = false;
      for (const list of byDocument.values()) {
        if (round < list.length) {
          interleaved.push(list[round]);
          more = true;
        }
      }
    }

    for (const candidate of interleaved) {
      if (questions.length >= questionCount) break;
      const question = buildDefinitionQuestion({
        candidate,
        pool: safeDefinitions,
        index: questions.length,
        rng,
        language,
      });
      if (question) {
        questions.push(question);
        mcqCandidates.push(candidate);
      }
    }
  }

  // Top up with reverse definition questions (definition -> term) when there
  // are more concepts than the first pass used. Still concept questions, still
  // four options from the material, and no source-file trivia.
  if (style !== 'recall' && questions.length < questionCount) {
    for (let i = 0; i < safeDefinitions.length && questions.length < questionCount; i += 1) {
      const question = buildTermQuestion({
        candidate: safeDefinitions[i],
        pool: safeDefinitions,
        index: i,
        rng,
        language,
      });
      if (!question) continue;
      if (questions.some((q) => q.prompt === question.prompt)) continue;
      questions.push(question);
    }
  }

  // Still short (for example, short office files with no definition-style
  // sentences): use a fill-in-the-blank concept question built from a real
  // sentence and real key terms from the selected material.
  if (style !== 'recall' && questions.length < questionCount) {
    const usable = languagePassages.filter((p) => !screenPassage(p.text).suspicious);
    const clozeTerms = extractKeyTerms(languagePassages, { limit: 24, minCount: 2, maxSpread: 1 })
      .map((t) => t.term)
      .filter((t) => String(t).trim().length >= 3);
    const termPool =
      new Set(clozeTerms).size >= MIN_OPTIONS
        ? clozeTerms
        : extractKeyTerms(languagePassages, { limit: 24, minCount: 1, maxSpread: 1 }).map((t) => t.term);
    for (let i = 0; questions.length < questionCount && i < usable.length * 3; i += 1) {
      const question = buildClozeQuestion({
        passage: usable[i % usable.length],
        pool: usable,
        index: i,
        rng,
        language,
        keyTerms: termPool,
      });
      if (!question) continue;
      if (questions.some((q) => q.prompt === question.prompt)) continue;
      questions.push(question);
    }
  }

  // Challenge sets mix all three supported formats. Standard and foundation
  // stay four-option MCQs, so existing practice behaviour is unchanged unless
  // the learner has earned (or explicitly asked for) the harder format.
  if (difficulty === 'challenge' && questions.length >= 3) {
    // One concept, one question. The old builder drew every format from the
    // same candidate list in the same order, so the first concept appeared as
    // an MCQ, a true/false and a short answer in one set. Each format now takes
    // the next unused candidate, round-robin across the three formats.
    const mcqPool = mcqCandidates.map((candidate, index) => ({
      candidate,
      question: questions[index],
    }));
    const tfPool = [];
    const shortPool = [];
    safeDefinitions.forEach((candidate, i) => {
      const tf = buildTrueFalseQuestion({ candidate, pool: safeDefinitions, index: i, rng, language });
      if (tf) tfPool.push({ candidate, question: tf });
      shortPool.push({ candidate, question: buildShortAnswerQuestion({ candidate, language }) });
    });
    const usedTerms = new Set();
    const nextFrom = (pool, allowUsedTerm = false) => {
      for (const entry of pool) {
        if (!entry.question || entry.question.taken) continue;
        const key = entry.candidate.term.toLowerCase();
        if (!allowUsedTerm && usedTerms.has(key)) continue;
        entry.question.taken = true;
        usedTerms.add(key);
        return entry.question;
      }
      return null;
    };
    const sequence = [];
    let guard = 0;
    while (sequence.length < questionCount && guard < questionCount * 6) {
      guard += 1;
      const wanted = sequence.length % 3 === 1 ? tfPool : sequence.length % 3 === 2 ? shortPool : mcqPool;
      // First pass: every concept appears once. Only after every concept has
      // had its turn may a format also test a concept already used above.
      const pick =
        nextFrom(wanted) ??
        nextFrom(mcqPool) ??
        nextFrom(tfPool) ??
        nextFrom(shortPool) ??
        nextFrom(wanted, true) ??
        nextFrom(mcqPool, true) ??
        nextFrom(tfPool, true) ??
        nextFrom(shortPool, true);
      if (!pick) break;
      sequence.push(pick);
    }
    for (const q of sequence) delete q.taken;
    for (const q of questions) delete q.taken;
    // Do not silently drop questions in favour of a shorter set; only use the
    // reordered set when it still reaches the requested count.
    if (sequence.length >= questionCount) questions = sequence.slice(0, questionCount);
  }

  questions.forEach((q, i) => {
    q.id = `q${i + 1}`;
    q.type = q.type ?? 'mcq';
  });

  if (questions.length === 0) {
    return {
      questions: [],
      reason:
        'There is not enough structured text in the selected material to build a four-option question. Try selecting a document with more full sentences, or a different topic.',
    };
  }
  if (questions.length < questionCount) {
    return {
      questions,
      reason: `Generated ${questions.length} of ${questionCount} questions. Your material did not contain enough distinct definitions for more; nothing was invented to fill the gap.`,
    };
  }
  return { questions, reason: null };
}


function gapSourceOf(passage) {
  return {
    materialId: passage.materialId ?? null,
    documentName: passage.documentName ?? null,
    pageNumber: passage.pageNumber ?? null,
    passageId: passage.passageId ?? passage.id ?? null,
  };
}

/**
 * A short, quoted explanation for a concept, taken from the learner's own
 * passages. Prefers a definition sentence naming the concept, then any sentence
 * that names it, then the first substantive sentence of the concept's passage.
 * Returns null rather than paraphrasing when the passages have no usable text.
 */
export function buildGapExplanation({ passages, concept }) {
  if (!passages || passages.length === 0) return null;
  const key = String(concept ?? '').toLowerCase();

  const definitions = extractDefinitions(passages);
  const match =
    definitions.find((d) => key && (key.includes(d.term.toLowerCase()) || d.term.toLowerCase().includes(key))) ??
    definitions[0] ??
    null;
  if (match) {
    return { text: clip(match.definition, 320), source: gapSourceOf(match) };
  }

  for (const passage of passages) {
    const sentence = splitSentences(passage.text ?? '')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .find((part) => part.length >= 40 && key && part.toLowerCase().includes(key));
    if (sentence) return { text: clip(sentence, 320), source: gapSourceOf(passage) };
  }

  const first = splitSentences(passages[0].text ?? '')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .find((part) => part.length >= 40);
  return first ? { text: clip(first, 320), source: gapSourceOf(passages[0]) } : null;
}

const CONFIDENCE_NOTES = {
  guessed:
    'You reported guessing. That is supporting context only — a guess is not proof of a misconception, and it does not change the explanation above.',
  unsure:
    'You reported being unsure. That is supporting context only; the explanation above comes from your material, not from how confident you felt.',
  confident:
    'You reported being confident. Confidence is recorded as context only and is not treated as proof that you understood or misunderstood the concept.',
};

/**
 * Echo the learner's optional confidence report as context. It never changes
 * the explanation, the follow-up question, or the verdict, because confidence
 * is not evidence of what someone does or does not understand.
 */
export function confidenceContext(level) {
  const value = level ?? null;
  return {
    level: value,
    note:
      value && CONFIDENCE_NOTES[value]
        ? CONFIDENCE_NOTES[value]
        : 'Confidence was not reported. It is optional, and would only ever be supporting context — not evidence of a misconception.',
  };
}

export function createQuizService({ retrieval, provider, config, logger, store, dnaService = null }) {
  const providerInfo = provider ? { id: provider.id, label: provider.label, model: provider.model } : null;

  /** Choose the passages a quiz will draw from. */
  async function selectPassages({ learnerId, materialIds, topic }) {
    if (topic && topic.trim().length > 0) {
      const search = await retrieval.search({
        learnerId,
        query: topic,
        materialIds,
        topK: 12,
        // A topic can legitimately be broad; do not reject a whole quiz because
        // one term is absent, but still only ever use real passages.
        minScore: Math.min(config.retrieval.minScore, 0.2),
      });
      if (search.results.length > 0) {
        const ids = new Set(search.results.map((r) => r.passageId));
        const all = await retrieval.allPassages(learnerId, materialIds);
        return all.filter((p) => ids.has(p.passageId ?? p.id));
      }
    }
    return retrieval.allPassages(learnerId, materialIds);
  }

  async function generate({
    learnerId,
    materialIds = null,
    topic = '',
    questionCount,
    language = null,
    style = 'mixed',
    difficulty = 'auto',
    timeLimitSeconds = null,
  }) {
    let resolvedStyle = QUIZ_STYLES.includes(style) ? style : 'mixed';
    const count = Math.max(1, Math.min(questionCount ?? 5, config.limits.maxQuizQuestions));

    // Adaptive difficulty: `auto` reads only this learner's recorded attempts
    // for the selected topic, with the all-topic record as the fallback. Thin
    // evidence starts at foundation rather than guessing a high level.
    let resolvedDifficulty = QUIZ_DIFFICULTIES.includes(difficulty) ? difficulty : 'standard';
    let difficultyReason = null;
    if (!QUIZ_DIFFICULTIES.includes(difficulty) && dnaService) {
      try {
        const dna = await dnaService.profile(learnerId);
        const matching = topic
          ? (dna.concepts ?? []).filter((concept) =>
              concept.concept.toLowerCase().includes(topic.trim().toLowerCase()),
            )
          : [];
        const evidence =
          matching.length > 0
            ? matching.reduce(
                (sum, concept) => ({
                  answered: sum.answered + concept.quiz.answered,
                  correct: sum.correct + concept.quiz.correct,
                  quizzes: sum.quizzes + concept.quiz.quizzes,
                }),
                { answered: 0, correct: 0, quizzes: 0 },
              )
            : {
                answered: dna.totals?.questionsAnswered ?? 0,
                correct: dna.totals?.questionsCorrect ?? 0,
                quizzes: dna.totals?.quizzesAttempted ?? 0,
              };
        const accuracy = evidence.answered > 0 ? Math.round((evidence.correct / evidence.answered) * 100) : null;
        const scope = matching.length > 0 && topic ? `"${topic}"` : 'your practice so far';
        if (evidence.answered < 2) {
          resolvedDifficulty = 'foundation';
          difficultyReason = `No quiz evidence for ${scope} yet, so this starts at foundation. Answer a few questions and the next set can adapt.`;
        } else if (accuracy < 60) {
          resolvedDifficulty = 'foundation';
          difficultyReason = `Auto: ${evidence.correct} of ${evidence.answered} correct (${accuracy}%) for ${scope} — foundation, with recall questions first.`;
        } else if (evidence.answered >= 6 && accuracy >= 85 && evidence.quizzes >= 2) {
          resolvedDifficulty = 'challenge';
          difficultyReason = `Auto: ${evidence.correct} of ${evidence.answered} correct (${accuracy}%) across ${evidence.quizzes} quizzes for ${scope} — challenge, including true/false and short answer.`;
        } else {
          resolvedDifficulty = 'standard';
          difficultyReason = `Auto: ${evidence.correct} of ${evidence.answered} correct (${accuracy}%) for ${scope} — standard multiple choice.`;
        }
      } catch {
        resolvedDifficulty = 'foundation';
      }
    }
    const passages = await selectPassages({ learnerId, materialIds, topic });

    if (passages.length === 0) {
      return {
        ok: false,
        code: 'no_source_material',
        message:
          'There is no indexed material to build a quiz from. Upload a document first, or select at least one document that finished processing.',
      };
    }

    const quizId = crypto.randomUUID();
    // Language, in order of trust: what the caller asked for, then the language
    // the topic was written in, then the language the material itself was
    // detected as (measured across the whole document), then the text at hand.
    const materialLanguage = passages.find((p) => p.material?.language)?.material?.language ?? null;
    const lang =
      language ?? (topic ? detectLanguage(topic) : materialLanguage ?? detectLanguage(passages[0].text.slice(0, 200)));
    let generationMode = 'demo';
    let questions = [];
    let fallback = null;
    const warnings = [];

    // Challenge sets are built locally so the three requested formats are
    // guaranteed; the model path only writes four-option questions.
    if (provider && resolvedStyle === 'mixed' && resolvedDifficulty !== 'challenge') {
      try {
        // Keep the prompt bounded: multi-question quizzes need breadth, not depth.
        const contextPassages = passages.slice(0, 14).map((p, i) => ({
          id: `S${i + 1}`,
          documentName: p.documentName,
          pageNumber: p.pageNumber,
          heading: p.heading ?? null,
          text: p.text.length > 1400 ? `${p.text.slice(0, 1400)}...` : p.text,
        }));
        const idToPassage = new Map(contextPassages.map((p) => [p.id, p]));

        const response = await provider.chat({
          messages: buildQuizMessages({
            passages: contextPassages,
            questionCount: count,
            language: lang,
            topic,
          }),
          temperature: 0.4,
          maxTokens: 3000,
        });

        const parsed = parseModelJson(response.content);
        const validated = parsed ? AiQuizSchema.safeParse(parsed) : null;

        if (validated?.success) {
          const kept = [];
          let dropped = 0;
          let droppedForSource = 0;
          for (const raw of validated.data.questions) {
            const sourceId = raw.sourceIds.find((id) => idToPassage.has(id));
            if (!sourceId) {
              dropped += 1;
              continue;
            }
            if (mentionsSource(raw.prompt, contextPassages)) {
              droppedForSource += 1;
              continue;
            }
            const source = idToPassage.get(sourceId);
            const arranged = shuffleQuizOptions(raw.options, raw.answerIndex);
            kept.push({
              id: `q${kept.length + 1}`,
              type: 'mcq',
              prompt: raw.prompt,
              options: arranged.options,
              answerIndex: arranged.answerIndex,
              explanation: cleanExplanation(raw.explanation, contextPassages),
              topic: topicLabelFor(source.heading),
              source: {
                materialId: source.materialId ?? null,
                documentName: source.documentName,
                pageNumber: source.pageNumber,
                passageId: source.passageId ?? null,
              },
              generationMode: 'live',
            });
          }
          if (kept.length > 0) {
            questions = kept;
            generationMode = 'live';
            if (dropped > 0) {
              warnings.push({
                code: 'unsupported_questions_dropped',
                message: `${dropped} generated question(s) were dropped because they did not cite a passage that was actually retrieved.`,
              });
            }
            if (droppedForSource > 0) {
              warnings.push({
                code: 'source_reference_questions_dropped',
                message: `${droppedForSource} generated question(s) were dropped because they asked about a file name or page instead of the concept.`,
              });
            }
          } else {
            fallback = { code: 'no_supported_questions', message: 'The model produced no question with a valid citation.' };
          }
        } else {
          fallback = {
            code: 'invalid_model_output',
            message: 'The model did not return questions in the required format.',
          };
        }
      } catch (err) {
        fallback = { code: err.code ?? 'ai_provider_error', message: err.message };
        logger.warn('quiz generation via AI failed, using local generator', {
          learnerId,
          provider: provider.id,
          code: fallback.code,
          message: err.message,
        });
      }
    }

    // The model may write fewer usable questions than asked (one is dropped when
    // its citation does not resolve). Top up from the learner's own definition
    // sentences instead of handing back a short quiz. Nothing is invented.
    if (questions.length > 0 && questions.length < count) {
      const extra = buildDeterministicQuiz({
        passages,
        questionCount: count,
        seedText: `${quizId}:topup`,
        language: lang,
        style: resolvedStyle,
        difficulty: resolvedDifficulty,
      });
      const seenPrompts = new Set(questions.map((q) => q.prompt.toLowerCase()));
      let added = 0;
      for (const candidate of extra.questions ?? []) {
        if (questions.length >= count) break;
        if (seenPrompts.has(candidate.prompt.toLowerCase())) continue;
        seenPrompts.add(candidate.prompt.toLowerCase());
        questions.push({ ...candidate, id: `q${questions.length + 1}`, generationMode: 'demo' });
        added += 1;
      }
      if (added > 0) {
        warnings.push({
          code: 'local_questions_added',
          message: `${added} extra question${added === 1 ? '' : 's'} were built locally from definitions in your material to reach the number you asked for. The model-written ones came first.`,
        });
      }
    }

    if (questions.length === 0) {
      const local = buildDeterministicQuiz({
        passages,
        questionCount: count,
        seedText: quizId,
        language: lang,
        style: resolvedStyle,
        difficulty: resolvedDifficulty,
      });
      questions = local.questions;
      generationMode = 'demo';
      if (local.reason) {
        warnings.push({
          code: resolvedStyle === 'recall' ? 'partial_recall_set' : 'partial_quiz',
          message: local.reason,
        });
      }
    }

    if (questions.length === 0) {
      return {
        ok: false,
        code: 'insufficient_source_material',
        message:
          warnings[0]?.message ??
          'The selected material does not contain enough complete statements to build a quiz. Try another document.',
      };
    }

    const quiz = {
      id: quizId,
      learnerId,
      title: topic
        ? lang === 'bn'
          ? `অনুশীলন: ${topic}`
          : `Practice: ${topic}`
        : lang === 'bn'
          ? `অনুশীলন কুইজ (${questions.length}টি প্রশ্ন)`
          : `Practice quiz (${questions.length} questions)`,
      topic: topic || null,
      materialIds: materialIds ?? [...new Set(passages.map((p) => p.materialId))],
      questions,
      generationMode,
      provider: providerInfo,
      language: lang,
      style: resolvedStyle,
      difficulty: resolvedDifficulty,
      difficultyReason,
      // Optional study timer (seconds). Stored so a reopened quiz keeps the same
      // limit. It is a self-study aid, not proctoring: the server never refuses
      // a late submission, and the UI states how much of the limit was used.
      timeLimitSeconds: Number.isFinite(timeLimitSeconds) && timeLimitSeconds > 0 ? Math.round(timeLimitSeconds) : null,
      createdAt: new Date().toISOString(),
    };

    await store.saveQuiz(quiz);

    return {
      ok: true,
      quiz,
      generationMode,
      fallback,
      warnings,
      provenance:
        generationMode === 'live'
          ? `${providerInfo.label} (${providerInfo.model}) wrote these questions from ${questions.length} verified passages. Every question cites a passage that was actually retrieved.`
          : 'These questions were generated locally by matching definitions in your own material. Every option is real text from your documents. No AI model was used.',
    };
  }

  /**
   * Concept-level feedback for ONE wrong answer.
   *
   * This is deliberately not a diagnosis. It reports the concept the question
   * belonged to, quotes a cited explanation from the learner's own material,
   * and offers a single follow-up question on the same concept. Where that
   * follow-up cannot be grounded, it says so and points at the passage instead
   * of inventing a cause.
   *
   * `confidence` is accepted from the learner and echoed as context only: it
   * never changes the explanation and is never treated as proof of a
   * misconception.
   */
  async function diagnose({ learnerId, quizId, questionId, confidence = null }) {
    const quiz = await store.getQuiz(quizId, learnerId);
    if (!quiz) return { ok: false, code: 'not_found', message: 'That quiz was not found.' };

    const question = quiz.questions.find((q) => q.id === questionId);
    if (!question) {
      return { ok: false, code: 'question_not_found', message: 'That question is not part of this quiz.' };
    }

    // Feedback exists only after the quiz was submitted, and only for a wrong
    // answer that was actually given. Answers and explanations are never
    // released for a question the learner has not answered.
    const attempts = await store.listAttempts(learnerId, { limit: 500 });
    const attempt = attempts.find((a) => a.quizId === quizId);
    if (!attempt) {
      return { ok: false, code: 'not_attempted', message: 'Submit this quiz before asking for gap feedback.' };
    }
    const result = (attempt.results ?? []).find((r) => r.questionId === questionId) ?? null;
    if (!result) {
      return { ok: false, code: 'question_not_found', message: 'That question was not part of the submitted attempt.' };
    }
    if (result.skipped) {
      return {
        ok: false,
        code: 'not_answered',
        message: 'This question was left blank, so there is no wrong answer to explain. Review the passage below.',
        review: question.source ?? null,
      };
    }
    if (result.correct) {
      return {
        ok: false,
        code: 'answered_correctly',
        message: 'This question was answered correctly — there is no gap to investigate.',
      };
    }

    const concept = topicLabelFor(question.topic);

    // --- evidence on this concept, across the learner's real attempts -------
    let answersOnConcept = 0;
    let correctOnConcept = 0;
    for (const past of attempts) {
      for (const item of past.results ?? []) {
        const topic = item.topic || item.source?.documentName || 'General';
        if (topic !== concept || item.skipped) continue;
        answersOnConcept += 1;
        if (item.correct) correctOnConcept += 1;
      }
    }
    const firstRecorded = answersOnConcept <= 1;
    const basisNote = firstRecorded
      ? 'This is the first recorded answer on this concept, and a single wrong answer is not a diagnosis — it can be a misread, a guess, or a gap. The follow-up question is how to tell the difference.'
      : `You have answered ${answersOnConcept} questions on this concept and ${correctOnConcept} of them correctly. This panel explains this one miss; it is not a diagnosis of what you do or do not understand.`;

    // --- passages for the concept, from the same material as the quiz ------
    const materialIds = quiz.materialIds ?? null;
    const search = await retrieval.search({
      learnerId,
      query: concept,
      materialIds,
      topK: 8,
      // The concept is a heading or document name, so be permissive about the
      // score: any real passage is better than declaring a gap unknowable
      // because a heading matched loosely.
      minScore: Math.min(config.retrieval.minScore, 0.2),
    });
    let passages = search.supported ? search.results : [];
    if (passages.length === 0) {
      const all = await retrieval.allPassages(learnerId, materialIds);
      passages = all.filter((p) => (p.passageId ?? p.id) === question.source?.passageId);
      if (passages.length === 0) passages = all.slice(0, 3);
    }

    const review = question.source
      ? {
          materialId: question.source.materialId ?? null,
          documentName: question.source.documentName ?? null,
          pageNumber: question.source.pageNumber ?? null,
          passageId: question.source.passageId ?? null,
        }
      : null;

    // --- short cited explanation ------------------------------------------ 
    const explanation = buildGapExplanation({ passages, concept });

    // --- one follow-up diagnostic question ---------------------------------
    let diagnostic = null;
    let unsupportedReason = null;
    if (passages.length === 0) {
      unsupportedReason = 'No passage for this concept could be found in the material of this quiz, so a follow-up question cannot be grounded.';
    } else {
      const language = quiz.language ?? detectLanguage(passages[0].text.slice(0, 200));
      const built = buildDeterministicQuiz({
        passages,
        questionCount: 10,
        // Deterministic: asking again (for example after reporting confidence)
        // returns the same follow-up question.
        seedText: `gap:${quiz.id}:${question.id}`,
        language,
      });
      const candidates = (built.questions ?? []).filter(
        (candidate) => candidate.prompt !== question.prompt && candidate.options?.length >= 2,
      );
      diagnostic = candidates[0] ?? null;
      if (!diagnostic) {
        unsupportedReason =
          built.reason ??
          'Your material does not contain a second grounded question about this concept, so no follow-up can be asked without inventing one.';
      }
    }

    const supported = Boolean(explanation && diagnostic);

    return {
      ok: true,
      gap: {
        questionId,
        concept,
        status: supported ? 'supported' : 'insufficient',
        reason: supported
          ? null
          : unsupportedReason ??
            'There is not enough in your material to attach a grounded explanation to this miss, so the cause cannot be identified.',
        explanation,
        diagnostic,
        review,
        context: {
          answersOnConcept,
          correctOnConcept,
          firstRecorded,
          note: basisNote,
        },
        confidence: confidenceContext(confidence),
        disclaimer:
          'This feedback is built from your uploaded material. It explains one wrong answer and is not a diagnosis, a mastery judgement, or a measure of ability.',
      },
    };
  }

  return { generate, selectPassages, diagnose, providerInfo };
}

export default createQuizService;
