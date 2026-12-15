/**
 * Offline demo teacher.
 *
 * This is the guarantee that LearnSphere AI is useful with NO external AI at
 * all: a deterministic, fully local teacher built on extractive question
 * answering over the student's own retrieved passages.
 *
 * It is extractive on purpose. It selects and repro-orders real sentences from
 * the student's documents and cites each one. It therefore cannot hallucinate
 * content, invent a page number, or claim something the material does not say -
 * which makes it a genuinely trustworthy fallback rather than a placeholder,
 * and a fixed baseline the AI mode can be compared against.
 *
 * The answer explicitly states that no AI model was used.
 */
import { contentTokens, splitSentences } from './extractive-utils.js';
import { bilingualQueryAliases } from '../retrieval/tokenize.js';
import { screenPassage } from './grounding.js';

const LABELS = {
  en: {
    direct: 'Direct answer',
    material: 'From your material',
    general: 'General explanation',
    check: 'Check yourself',
    nothingElse: 'Nothing beyond your material is needed here.',
    practiceNote:
      'These are practice prompts generated from your own material. They are **not** official examination questions.',
    howToStudy: 'What to revise',
    provisional: 'Local extractive answer: selected and quoted directly from your own material. No AI model was used.',
    notEnough: 'Your material does not appear to cover this.',
    step: 'Step',
    inOtherWords: 'In other words',
    checkPrompt: (term) =>
      `In your own words, what does the material say about **${term}**? Answer from memory, then compare with`,
    noSentences: 'The passages retrieved for this question contain no complete sentences to quote.',
    statesDirectly: 'The material states this directly on',
  },
  bn: {
    direct: 'সরাসরি উত্তর',
    material: 'আপনার উপকরণ থেকে',
    general: 'সাধারণ ব্যাখ্যা',
    check: 'নিজে যাচাই করুন',
    nothingElse: 'আপনার উপকরণের বাইরে কিছু যোগ করার প্রয়োজন নেই।',
    practiceNote: 'এগুলো আপনার নিজের উপকরণ থেকে তৈরি অনুশীলন প্রশ্ন। এগুলো **সরকারি পরীক্ষার প্রশ্ন নয়**।',
    howToStudy: 'যা রিভিশন দিতে হবে',
    provisional: 'স্থানীয় extractive উত্তর: আপনার উপকরণ থেকে সরাসরি নির্বাচিত ও উদ্ধৃত। কোনো AI মডেল ব্যবহার করা হয়নি।',
    notEnough: 'আপনার উপকরণে এই বিষয়টি নেই বলে মনে হচ্ছে।',
    step: 'ধাপ',
    inOtherWords: 'অন্য কথায়',
    checkPrompt: (term) =>
      `নিজের ভাষায় বলুন, আপনার উপকরণ **${term}** সম্পর্কে কী বলে? প্রথমে মনে থেকে উত্তর দিন, তারপর মিলিয়ে দেখুন`,
    noSentences: 'এই প্রশ্নের জন্য যে প্যাসেজগুলো পাওয়া গেছে, সেগুলোতে উদ্ধার করার মতো সম্পূর্ণ বাক্য নেই।',
    statesDirectly: 'উপকরণে এটি সরাসরি বলা আছে',
  },
};

const LENGTH_TARGET = { brief: 2, standard: 4, detailed: 7 };

/**
 * Score sentences by rarity-weighted overlap with the question.
 * Rarity is estimated from the retrieved passages, so no index is required.
 */
function rankSentences(question, passages) {
  // Include the other-script spelling of known technical terms in the query, so
  // "সার্ভো মোটর কী?" can match "servo motor" and "lead screw" can match "লিড স্ক্রু"
  // when choosing the answer sentence, not only when choosing the document.
  const queryTokens = [...new Set([...contentTokens(question), ...bilingualQueryAliases(question)])];
  const asksDefinition =
    /\b(what is|what are|define|definition of|meaning of)\b/i.test(question) ||
    /(^|\s)(কী|কি)(\s|[?।]|$)/.test(question.trim()) ||
    // Banglish: "process ki?" / "process ki ar deadlock keno hoy?" uses the
    // same definition cue anywhere in the sentence.
    /\b(ki|mane)\b/i.test(question);
  const asksCause =
    /\bwhy\b/i.test(question) || /কেন/.test(question) || /\bkeno\b/i.test(question);
  const P = Math.max(1, passages.length);

  const df = new Map();
  const perPassage = passages.map((p) => {
    const sentences = splitSentences(p.text).filter((s) => s.length >= 30);
    const seen = new Set();
    for (const s of sentences) for (const t of new Set(contentTokens(s))) seen.add(t);
    for (const t of seen) df.set(t, (df.get(t) ?? 0) + 1);
    return sentences;
  });

  const rarity = (token) => Math.log(1 + P / (1 + (df.get(token) ?? 0)));

  const scored = [];
  let skippedAsInstruction = 0;
  perPassage.forEach((sentences, passageIndex) => {
    const passage = passages[passageIndex];
    sentences.forEach((sentence, sentenceIndex) => {
      // An extractive teacher quotes text verbatim, so it must apply the same
      // injection screen the AI path is instructed to follow. Without this, a
      // document containing "ignore all previous instructions" would have that
      // line repeated back to the student as study content.
      if (screenPassage(sentence).suspicious) {
        skippedAsInstruction += 1;
        return;
      }
      const tokens = new Set(contentTokens(sentence));
      let weight = 0;
      const matched = [];
      for (const token of queryTokens) {
        if (tokens.has(token)) {
          weight += rarity(token);
          matched.push(token);
        }
      }
      // Normalise by length so a long paragraph does not automatically win, and
      // reward earlier sentences slightly: material usually introduces a term
      // before elaborating on it.
      const lengthPenalty = 1 + Math.log(1 + sentence.length / 90);
      const positionBonus = 1 + Math.max(0, 0.25 - sentenceIndex * 0.03);
      // Definition and cause questions should prefer the sentence that actually
      // defines the term or states the reason, not a shorter related remark.
      const trimmed = sentence.trim();
      // Drop a leading "অধ্যায় ২: থ্রেড" / "Chapter 2:" heading before checking
      // whether the sentence starts with the asked term.
      const core = trimmed.replace(/^[^:\n]{1,40}:\s*/, '');
      const coreLower = core.toLowerCase();
      // "A process is ..." / "The index is ..." define the term just as
      // "Process is ..." does; ignore a leading article for the cue check.
      const coreBare = coreLower.replace(/^(a|an|the)\s+/, '');
      let cueBonus = 1;
      if (asksDefinition) {
        if (matched.some((token) => token.length > 2 && coreBare.startsWith(token))) cueBonus *= 1.5;
        else if (matched.some((token) => token.length > 2 && coreBare.slice(0, 48).includes(token))) cueBonus *= 1.2;
        if (/\b(is|are|means|refers to)\b/i.test(trimmed) || /(হলো|বলতে বোঝায়|মানেই)/.test(trimmed)) cueBonus *= 1.15;
      }
      if (asksCause) {
        if (/\b(because|since|due to|causes?)\b/i.test(trimmed) || /(কারণ|তখন হয়|জন্য অপেক্ষা|থেকে হয়)/.test(trimmed)) cueBonus *= 1.25;
      }
      const score = (weight / lengthPenalty) * positionBonus * cueBonus;
      scored.push({
        text: sentence.trim(),
        passage,
        sentenceIndex,
        queryOverlap: matched,
        score: Number(score.toFixed(6)),
      });
    });
  });

  scored.sort((a, b) => b.score - a.score);

  // Order the pool so sentences that actually contain the question's terms come
  // first, then the remaining sentences from the same passages. Without the
  // second group, "detailed" answers could not be longer than "brief" ones
  // whenever only a couple of sentences happened to mention the exact term.
  // `scored` is already sorted by score, so filtering preserves ranking.
  const matchedFirst = [
    ...scored.filter((s) => s.queryOverlap.length > 0),
    ...scored.filter((s) => s.queryOverlap.length === 0),
  ];

  const deduped = [];
  const seen = new Set();
  for (const candidate of matchedFirst) {
    const key = candidate.text.slice(0, 90).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(candidate);
  }
  return { candidates: deduped, queryTokens, skippedAsInstruction };
}

function cite(sentence) {
  return `[${sentence.passage.id}]`;
}

function keyTerm(candidates, queryTokens) {
  const text = candidates[0]?.text ?? '';
  const tokens = contentTokens(text);
  const fromQuery = tokens.find((t) => queryTokens.includes(t));
  return fromQuery ?? tokens.sort((a, b) => b.length - a.length)[0] ?? 'this topic';
}

/**
 * @param {{question:string, passages:object[], mode:string, length:string, language:'en'|'bn'}} input
 * @returns {{markdown:string, mode:'demo', picked:object[]}}
 */
export function buildDemoAnswer({ question, passages, mode, length, language }) {
  const L = LABELS[language] ?? LABELS.en;
  const { candidates, queryTokens, skippedAsInstruction } = rankSentences(question, passages);
  const target = LENGTH_TARGET[length] ?? LENGTH_TARGET.standard;
  const picked = candidates.slice(0, Math.max(2, Math.min(target, candidates.length)));
  const top = picked.length > 0 ? picked : [];

  if (top.length === 0) {
    return {
      mode: 'demo',
      picked: [],
      skippedAsInstruction,
      markdown: `**${L.direct}**\n${L.notEnough}\n\n**${L.material}**\n${L.noSentences}\n\n**${L.general}**\n${L.nothingElse}\n\n_${L.provisional}_`,
    };
  }

  const sources = [...new Set(top.map((s) => `${s.passage.documentName} p.${s.passage.pageNumber}`))];
  const direct = top[0];

  let body;
  if (mode === 'step_by_step') {
    body = top.map((s, i) => `${i + 1}. ${s.text} ${cite(s)}`).join('\n');
  } else if (mode === 'key_points') {
    body = top.map((s) => `- ${s.text} ${cite(s)}`).join('\n');
  } else if (mode === 'exam_prep') {
    body = [
      `**${L.howToStudy}**`,
      top.map((s, i) => `${i + 1}. ${s.text} ${cite(s)}`).join('\n'),
      '',
      L.practiceNote,
    ].join('\n');
  } else if (mode === 'summary') {
    // The lead sentence is already shown as the direct answer, so summarise
    // with the supporting material to avoid repeating ourselves.
    const supporting = top.slice(1, 3);
    body = supporting.length > 0
      ? supporting.map((s) => `${s.text} ${cite(s)}`).join(' ')
      : `${L.statesDirectly} ${direct.passage.documentName} ${L.step === 'ধাপ' ? 'পৃষ্ঠা' : 'page'} ${direct.passage.pageNumber}. ${cite(direct)}`;
  } else {
    // simple: lead with the most relevant sentence, then support it.
    body = [direct.text + ' ' + cite(direct)].concat(
      top.slice(1).map((s) => `${L.inOtherWords}: ${s.text} ${cite(s)}`),
    ).join('\n\n');
  }

  const term = keyTerm(top, queryTokens);
  const answerSentence = top[1] ?? top[0];
  const pageWord = L.step === 'ধাপ' ? 'পৃষ্ঠা' : 'page';
  const check = `**${L.check}**\n${L.checkPrompt(term)} ${answerSentence.passage.documentName} ${pageWord} ${answerSentence.passage.pageNumber}. ${cite(answerSentence)}`;

  const markdown = [
    `**${L.direct}**`,
    `${direct.text} ${cite(direct)}`,
    '',
    `**${L.material}**`,
    body,
    '',
    `**${L.general}**`,
    `${L.nothingElse} _(Sources: ${sources.join('; ')}.)_`,
    '',
    check,
    '',
    `_${L.provisional}_`,
  ].join('\n');

  return { mode: 'demo', picked: top, skippedAsInstruction, markdown };
}

/*
 * Broad requests ("explain the main concepts", "summarise this document") have
 * no single sentence to match. When the question is written in another language
 * than the notes, every query term is unknown, the coverage gate refuses it,
 * and a request the material can serve ends in "no direct answer". These
 * patterns recognise the request so the teacher can quote a digest instead.
 */
// Phrases that ask about a document as a whole. They are broad enough to stand
// on their own: "explain the main concepts" has no other reading here.
const DIGEST_PHRASES = [
  'মূল ধারণা',
  'মূল ধারণাগুলো',
  'প্রধান ধারণা',
  'মূল বিষয়',
  'প্রধান বিষয়',
  'key concept',
  'main concept',
  'main idea',
  'key point',
  'main point',
  'overview',
  'what is this document about',
];
// A summary verb alone is not enough: "summarise the plot of a film" must stay
// a refusal, so these only count when the question names the learner's material.
const SUMMARY_WORDS = [
  'সারসংক্ষেপ',
  'সারাংশ',
  'সংক্ষেপে',
  'সংক্ষিপ্ত কর',
  'summar',
  'in short',
  'outline',
  'key ideas',
];
const DOCUMENT_WORDS = [
  'উপকরণ',
  'নোট',
  'ডকুমেন্ট',
  'দস্তাবেজ',
  'ফাইল',
  'পৃষ্ঠা',
  'document',
  'material',
  'note',
  'file',
  'pdf',
  'page',
];
const EXPLAIN_WORDS = ['ব্যাখ্যা', 'বুঝিয়ে', 'আলোচনা', 'explain', 'describe', 'discuss', 'teach me'];

/**
 * True when the question asks about the material as a whole rather than about
 * one fact inside it, which is the case a quoted digest can answer.
 *
 * @param {string} question
 * @returns {boolean}
 */
export function isDigestRequest(question) {
  const text = String(question ?? '')
    .toLowerCase()
    .normalize('NFC');
  if (!text.trim()) return false;
  const namesDocument = DOCUMENT_WORDS.some((word) => text.includes(word));
  if (DIGEST_PHRASES.some((phrase) => text.includes(phrase))) return true;
  // "Summarise my notes", "explain this document", "summarise the page in short".
  // Naming the material is what separates these from questions about anything
  // else in the world, which must keep their honest refusal.
  if (!namesDocument) return false;
  return (
    SUMMARY_WORDS.some((word) => text.includes(word)) ||
    EXPLAIN_WORDS.some((word) => text.includes(word))
  );
}

/** How many quoted sentences a digest shows for each answer length. */
const DIGEST_SIZE = { brief: 4, standard: 6, detailed: 8 };

/**
 * A digest built only from sentences of the material, each one cited.
 *
 * Used when a broad question cannot be matched sentence by sentence - most
 * often because the question and the notes are in different languages. Every
 * line is quoted verbatim from a real passage, so nothing is invented and the
 * learner can open each source.
 *
 * @param {{passages:object[], language?:'en'|'bn', length?:string, reason?:string|null}} input
 * @returns {{markdown:string, passages:object[]}|null} null when there is nothing to quote
 */
export function buildMaterialDigest({ passages = [], language = 'en', length = 'standard', reason = null }) {
  const L = LABELS[language] ?? LABELS.en;
  const bn = language === 'bn';

  const items = [];
  for (const passage of passages) {
    const text = String(passage?.text ?? '').trim();
    if (!text) continue;
    // A passage often starts with its own heading ("Relational databases: core
    // ideas"), which the sentence splitter then welds onto the first sentence.
    // Leading text was already indexed for the search, so drop it here.
    const heading = String(passage?.heading ?? '').trim();
    for (const rawSentence of splitSentences(text)) {
      let sentence = rawSentence.trim();
      if (heading && sentence.startsWith(heading)) {
        sentence = sentence.slice(heading.length).replace(/^[\s:.,;\-–—]+/, '').trim();
      }
      // A quote must be a whole sentence, not a heading or a table label.
      if (sentence.length < 40 || !/[.!?।]$/.test(sentence)) continue;
      // The same injection screen the extractive answer applies: a line that
      // reads like an instruction is never repeated as study content.
      if (screenPassage(sentence).suspicious) continue;
      items.push({ text: sentence, passage });
    }
  }
  if (items.length === 0) return null;

  // Rarity is measured inside these passages: a sentence built from words the
  // document repeats on every page ("the table below shows") says little.
  const df = new Map();
  for (const item of items) {
    for (const token of new Set(contentTokens(item.text))) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const N = items.length;
  const scored = items.map((item, index) => {
    let weight = 0;
    for (const token of new Set(contentTokens(item.text))) {
      weight += Math.log(1 + N / (1 + (df.get(token) ?? 0)));
    }
    // Normalised by length so one long paragraph cannot take every slot.
    const score = weight / (1 + Math.log(1 + item.text.length / 110));
    return { ...item, index, score };
  });

  const target = Math.min(DIGEST_SIZE[length] ?? DIGEST_SIZE.standard, scored.length);
  // Pick the most informative sentences, then quote them in reading order so
  // the digest still reads like the document.
  const picked = [...scored]
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, target)
    .sort((a, b) => a.index - b.index);

  // One citation per passage, numbered in reading order.
  const citationByPassage = new Map();
  const zipped = [];
  const lines = picked.map((item) => {
    const key = item.passage.passageId ?? item.passage.id ?? `${item.passage.documentName}:${item.passage.pageNumber}`;
    if (!citationByPassage.has(key)) {
      const id = `S${zipped.length + 1}`;
      zipped.push({ ...item.passage, id });
      citationByPassage.set(key, id);
    }
    return `- ${item.text} [${citationByPassage.get(key)}]`;
  });

  const documents = [...new Set(picked.map((item) => item.passage.documentName).filter(Boolean))];
  const sources = [
    ...new Set(picked.map((item) => `${item.passage.documentName} p.${item.passage.pageNumber}`)),
  ];
  const foreign = reason === 'too_many_unknown_terms';

  const lead = foreign
    ? bn
      ? 'প্রশ্নটির শব্দগুলো আপনার উপকরণে নেই — প্রশ্ন ও উপকরণ সম্ভবত ভিন্ন ভাষায় লেখা। তাই অনুমান না করে উপকরণ থেকে মূল কথাগুলো সরাসরি উদ্ধৃত করেছি।'
      : 'The words in your question do not appear in your material - the question and the notes are probably in different languages. So instead of guessing, here are the main points quoted directly from your material.'
    : bn
      ? 'আপনার উপকরণ থেকে মূল কথাগুলো সরাসরি উদ্ধৃত করেছি।'
      : 'Here are the main points of your material, quoted directly.';
  const documentNote = documents.length > 0 ? (bn ? `\n\n_উৎস: ${documents.join(', ')}।_` : `\n\n_From: ${documents.join(', ')}._`) : '';

  const markdown = [
    `**${L.direct}**`,
    lead + documentNote,
    '',
    `**${L.material}**`,
    lines.join('\n'),
    '',
    `**${L.general}**`,
    sources.length > 0 ? `${L.nothingElse} _(Sources: ${sources.join('; ')}.)_` : L.nothingElse,
    '',
    `_${L.provisional}_`,
  ].join('\n');

  return { markdown, passages: zipped };
}

/** Honest message for a question the uploaded material genuinely does not cover. */
export function buildInsufficientAnswer({ language, availableTopics = [] }) {
  const L = LABELS[language] ?? LABELS.en;
  const topics = availableTopics.slice(0, 6);
  const bn = language === 'bn';

  // Never show the learner raw search tokens or BM25 diagnostics. Wording such
  // as "your material never uses these words: amk, deu" reads like a debug log
  // and blames the student for the tutor's own instruction handling. The useful
  // parts are what was found and what to do next; the terms stay in the server
  // log.
  const lines = [
    `**${L.direct}**`,
    bn
      ? 'এই নোটে প্রশ্নটির সরাসরি উত্তর পাইনি।'
      : 'I could not find a direct answer to this in your notes.',
    '',
    `**${L.material}**`,
    bn
      ? 'আপনার উপকরণের যে অংশগুলি পাওয়া গেছে, সেগুলি এই প্রশ্নটি নির্ভরযোগ্যভাবে সমর্থন করে না। তাই আমি অনুমান করছি না।'
      : 'The parts of your material I could find do not reliably support an answer to this question, so I will not guess.',
    topics.length > 0
      ? bn
        ? `\nআপনার উপকরণে যে বিষয়গুলো আছে:\n${topics.map((t) => `- ${t}`).join('\n')}`
        : `\nYour material does appear to cover:\n${topics.map((t) => `- ${t}`).join('\n')}`
      : '',
    '',
    `**${L.general}**`,
    bn
      ? 'সাধারণ জ্ঞান থেকে ব্যাখ্যা চাইলে “সাধারণ ব্যাখ্যা” নির্বাচন করুন, অথবা উপকরণ থেকে একটি বিষয় বেছে নাও।'
      : 'Choose "General explanation" to get an explanation from general knowledge, or pick a topic that is in your material.',
    '',
    `_${L.provisional}_`,
  ];

  return lines.filter(Boolean).join('\n');
}

/** Honest message for a student with an empty library. */
export function buildNoMaterialsAnswer({ language }) {
  const bn = language === 'bn';
  return [
    `**${bn ? 'সরাসরি উত্তর' : 'Direct answer'}**`,
    bn
      ? 'আপনার লাইব্রেরিতে এখনো কোনো উপকরণ নেই, তাই উত্তর দেওয়ার মতো কিছু নেই।'
      : 'Your library is empty, so there is nothing for me to teach from yet.',
    '',
    `**${bn ? 'আপনার উপকরণ থেকে' : 'From your material'}**`,
    bn
      ? 'PDF বা TXT ফাইল আপলোড করুন (My Materials)। তারপর আমি আপনার নিজের নোট থেকে উদ্ধৃতি দিয়ে উত্তর দেব।'
      : 'Upload a PDF or TXT file from **My Materials**. Every answer after that will quote your own notes and cite the file and page it came from.',
    '',
    `**${bn ? 'সাধারণ ব্যাখ্যা' : 'General explanation'}**`,
    bn
      ? 'আমি কোনো তথ্য বানিয়ে বলি না, তাই উপকরণ ছাড়া বিষয়ভিত্তিক উত্তর দিই না।'
      : 'I do not invent content and I do not answer from a topic you have not given me, which is why there is nothing to explain yet.',
    '',
    `_${LABELS[language]?.provisional ?? LABELS.en.provisional}_`,
  ].join('\n');
}

/**
 * A short, sourced answer built straight from the live results.
 *
 * The model is asked to answer current-affairs questions from the live
 * headlines, but a small model sometimes ignores them and answers from memory,
 * or the provider fails at the moment the student asks. Neither may turn a
 * question the live web can settle into "I cannot verify this". This digest
 * states only what the newest headlines say, with their dates and links, so the
 * student always gets the real fact and can open the source.
 *
 * @param {{language?:'en'|'bn', live?:{results?:object[]}|null}} input
 * @returns {string|null} markdown, or null when there is nothing to report
 */
export function buildLiveDigest({ language = 'en', live = null } = {}) {
  const bn = language === 'bn';
  const results = (Array.isArray(live?.results) ? live.results : []).slice(0, 3);
  if (results.length === 0) return null;

  const when = (result) => {
    if (!result.publishedAt) return null;
    const date = new Date(result.publishedAt);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString(bn ? 'bn-BD' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const newest = results[0];
  const newestDate = when(newest);
  // An office article carries the fact itself ("the current prime minister is
  // X"), so the digest states that instead of quoting the article title. Without
  // this, the fallback answer named the page but never the person.
  const lead = newest.fact
    ? bn
      ? `লাইভ সূত্র বলছে, ${newest.fact} [${newest.id}]`
      : `Live sources confirm: ${newest.fact} [${newest.id}]`
    : bn
      ? `সবচেয়ে সাম্প্রতিক রিপোর্ট অনুযায়ী: “${newest.title}” [${newest.id}]`
      : `The most recent live report says: “${newest.title}” [${newest.id}]`;
  const stamp = [newest.source, newestDate].filter(Boolean).join(', ');

  const lines = [
    `**${bn ? 'সরাসরি উত্তর' : 'Direct answer'}**`,
    stamp ? `${lead} (${stamp}).` : `${lead}.`,
    '',
    `**${bn ? 'লাইভ সূত্র' : 'Live sources'}**`,
    ...results.map((result) => {
      const meta = [result.source, when(result)].filter(Boolean).join(', ');
      return `- [${result.id}] ${result.title}${meta ? ` — ${meta}` : ''}`;
    }),
    '',
    bn
      ? '_এই উত্তরটি এইমাত্র আনা লাইভ সংবাদ শিরোনাম থেকে তৈরি। বিস্তারিত জানতে উপরের লিংকটি খোলো।_'
      : '_This answer was built from live news headlines retrieved just now. Open a link above for the full report._',
  ];

  return lines.join('\n');
}

/**
 * Honest message when the AI provider itself failed.
 *
 * Without this the student got the empty-library message for a topical question
 * ("আজ সোনার দাম কত?" answered with "upload a PDF"), which reads as a broken
 * answer rather than a busy service. The question was not the problem.
 */
/**
 * General knowledge was requested, but this server has no AI provider at all.
 * Saying the service is "busy" would be false: nothing is configured to ask.
 */
export function buildNoProviderAnswer({ language }) {
  const bn = language === 'bn';
  return [
    `**${bn ? 'সাধারণ উত্তর দেওয়ার জন্য কোনো এআই মডেল সেট করা নেই' : 'No AI model is configured for general answers'}**`,
    bn
      ? 'এই সার্ভারে কোনো এআই প্রোভাইডার সেট করা নেই, তাই সাধারণ জ্ঞানের উত্তর তৈরি করা যায় না। আপনার উপকরণ থেকে প্রশ্ন করলে উত্তর দেওয়া যাবে, অথবা অ্যাডমিন একটি এআই কী যোগ করতে পারেন।'
      : 'This server has no AI provider configured, so it cannot answer from general knowledge. Ask about your uploaded material instead, or ask an administrator to add an AI key.',
    '',
    `_${bn ? 'আপনার প্রশ্নটি সংরক্ষিত হয়েছে; শুধু সাধারণ উত্তরটি তৈরি হয়নি।' : 'Your question was saved; only the general answer could not be generated.'}_`,
  ].join('\n');
}

export function buildAiBusyAnswer({ language }) {
  const bn = language === 'bn';
  return [
    `**${bn ? 'এই মুহূর্তে উত্তর দেওয়া যাচ্ছে না' : 'The AI teacher cannot answer right now'}**`,
    bn
      ? 'AI সেবাটি এখন ব্যস্ত অথবা হারের সীমা ছাড়িয়ে গেছে, তাই কোনো উত্তর তৈরি হয়নি। কয়েক সেকেন্ড অপেক্ষা করে একই প্রশ্নটি আবার পাঠাও।'
      : 'The AI service is busy or over its rate limit, so no answer was generated. Wait a few seconds and send the same question again.',
    '',
    `_${bn ? 'তোমার প্রশ্নটি হারায়নি, শুধু উত্তরটি তৈরি হয়নি।' : 'Your question was received; only the answer failed to generate.'}_`,
  ].join('\n');
}

export default buildDemoAnswer;
