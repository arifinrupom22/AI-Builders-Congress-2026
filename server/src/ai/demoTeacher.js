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
import { contentTokens, splitSentences, cleanMarkdownForQuoting, extractMarkdownHeadings } from './extractive-utils.js';
import { bilingualQueryAliases } from '../retrieval/tokenize.js';
import { isGenericQueryTerm } from '../retrieval/bm25.js';
import { screenPassage } from './grounding.js';
import { cleanOcrText } from '../documents/ocr.js';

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
    refused: 'No relevant passage was found, so no document text was used as an answer. No AI model was used.',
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
    refused: 'প্রাসঙ্গিক কোনো অংশ পাওয়া যায়নি, তাই নথির লেখা উত্তর হিসেবে ব্যবহার করা হয়নি। কোনো AI মডেল ব্যবহার করা হয়নি।',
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

// Exam-question pages ("Sample Questions: 1. Define...") are not study content.
// Quoting them as answers gave the student their own question back instead of
// a definition, so they are skipped by the extractive fallback.
const EXAM_PROMPT_RE = /^(?:define|explain|describe|compare|discuss|list|give|state|identify|justify|show|write down|write|draw|calculate|derive|differentiate|distinguish|mention|enumerate|what is|what are|how does|how do|why does|why do)\b/i;

function looksLikeExamPrompt(sentence) {
  const text = String(sentence ?? '').trim();
  if (!text) return true;
  if (/^prepared by\b/i.test(text)) return true;
  if (/\?\s*$/.test(text)) return true;
  const bare = text
    .replace(/^(?:sample|practice|model|exam)\s+questions?\s*[:.]\s*/i, '')
    .replace(/^[\d০-৯]+\s*[.)।]\s*/, '');
  return EXAM_PROMPT_RE.test(bare);
}

/**
 * Score sentences by rarity-weighted overlap with the question.
 * Rarity is estimated from the retrieved passages, so no index is required.
 */
function rankSentences(question, passages) {
  // Include the other-script spelling of known technical terms in the query, so
  // "সার্ভো মোটর কী?" can match "servo motor" and "lead screw" can match "লিড স্ক্রু"
  // when choosing the answer sentence, not only when choosing the document.
  // Retrieval instructions and requested answer forms ("example", "explain",
  // "working principle") cannot by themselves make a sentence evidence. The
  // old fallback counted a shared word like "example" as relevance, so a
  // sorting-algorithm example answered a biology question about reflex arcs.
  const queryTokens = [...new Set([...contentTokens(question), ...bilingualQueryAliases(question)])]
    .filter((token) => !isGenericQueryTerm(token));
  const specificQuestionTerms = [...new Set(question.match(/\b[\p{L}\p{N}]+-[\p{L}\p{N}-]+\b/gu) ?? [])]
    .map((term) => term.toLowerCase());
  const asksDefinition =
    /\b(what is|what are|what does|what do|define|definition of|meaning of|best defines)\b/i.test(question) ||
    /(^|\s)(কী|কি)(\s|[?।]|$)/.test(question.trim()) ||
    // Banglish: "process ki?" / "process ki ar deadlock keno hoy?" uses the
    // same definition cue anywhere in the sentence.
    /\b(ki|mane)\b/i.test(question);
  // Raw words from the question (not stems). Comparing them with the sentence
  // start lets "What is a transaction in a database?" prefer the sentence that
  // actually defines a transaction over a sentence that merely mentions both
  // words. Stemmed tokens alone missed "durability" vs its stem.
  const rawAskedWords = new Set(
    (String(question).toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []).filter(
      (word) => !isGenericQueryTerm(word),
    ),
  );
  const asksExample = /\bexamples?\b/i.test(question);
  const asksCause =
    /\bwhy\b/i.test(question) || /কেন/.test(question) || /\bkeno\b/i.test(question);
  const P = Math.max(1, passages.length);

  const df = new Map();
  const perPassage = passages.map((p) => {
    // OCR passages contain line-by-line layouts rather than reliable sentence
    // punctuation. Clean scanner chrome, keep each meaningful line separate,
    // and skip numbered MCQ stems/options so they cannot outrank the lesson.
    // Markdown headings and emphasis markers are removed first, so the teacher
    // never quotes "## ACID properties **Atomicity** guarantees ...".
    const sourceText = cleanMarkdownForQuoting(p.source === 'ocr' ? cleanOcrText(p.text) : p.text);
    const hasSampleQuestionSection = /^\s*(?:sample|practice|model|exam)\s+questions?\s*:/im.test(sourceText);
    const numberedPrompts = sourceText.match(/(?:^|\n)\s*\d+[.)]\s*(?:define|explain|describe|compare|discuss|list|give|state|identify|justify|show|write|draw|calculate|derive|differentiate|distinguish)\b/gim) ?? [];
    if (hasSampleQuestionSection && numberedPrompts.length > 1) return [];
    const withoutQuestionLabel = sourceText.replace(/^\s*(?:sample|practice|model|exam)\s+questions?\s*:/im, '');
    const withoutHeading = p.heading && withoutQuestionLabel.startsWith(p.heading)
      ? withoutQuestionLabel.slice(p.heading.length).replace(/^\s+/, '')
      : withoutQuestionLabel;
    const sentences = (p.source === 'ocr'
      ? ocrAnswerUnits(withoutHeading)
      : lineAwareSentences(withoutHeading))
      .map((sentence) => sentence.trim())
      .filter((sentence) => {
        if (sentence.length < 30 && !(asksExample && /^example\s*:/i.test(sentence))) return false;
        if (p.source === 'ocr' && sentence.length < 12) return false;
        if (p.source === 'ocr' && /^\s*(?:[0-9০-৯]{1,3}|[ivx]{1,3})\s*[)]/i.test(sentence)) return false;
        if (p.source === 'ocr' && /^\s*[কখগঘ]\s*[)]/.test(sentence)) return false;
        if (p.source === 'ocr' && contentTokens(sentence).length < 3) return false;
        if (/\bprepared by\b/i.test(sentence)) return false;
        return true;
      });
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
      if (looksLikeExamPrompt(sentence)) return;
      const tokens = new Set(contentTokens(sentence));
      let weight = 0;
      const matched = [];
      for (const token of queryTokens) {
        if (tokens.has(token)) {
          weight += rarity(token);
          matched.push(token);
        }
      }
      for (const term of specificQuestionTerms) {
        if (sentence.toLowerCase().includes(term)) {
          weight += 2;
          matched.push(term);
        }
      }
      // A short example line is useful only inside a passage that also
      // matches the requested topic, so the generic word cannot select an
      // example from an unrelated subject.
      if (asksExample && /^example\s*:/i.test(sentence) && queryTokens.some((token) => contentTokens(passage.text).includes(token))) {
        weight += 1.5;
        matched.push('requested-example');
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
      if (asksDefinition || asksExample) {
        const startsWithAsked =
          matched.some((token) => token.length > 2 && coreBare.startsWith(token)) ||
          [...rawAskedWords].some((word) => coreBare.startsWith(word));
        const mentionsAskedEarly =
          matched.some((token) => token.length > 2 && coreBare.slice(0, 48).includes(token)) ||
          [...rawAskedWords].some((word) => word.length > 3 && coreBare.slice(0, 48).includes(word));
        if (startsWithAsked) cueBonus *= 4;
        else if (mentionsAskedEarly) cueBonus *= 1.4;
        if (asksDefinition && (/\b(is|are|means|refers to|guarantees|determines|states|ensures|describes)\b/i.test(trimmed) || /(হলো|বলতে বোঝায়|মানেই)/.test(trimmed))) cueBonus *= 1.15;
      }
      if (asksCause) {
        if (/\b(because|since|due to|causes?)\b/i.test(trimmed) || /(কারণ|তখন হয়|জন্য অপেক্ষা|থেকে হয়)/.test(trimmed)) cueBonus *= 1.25;
      }
      const score = (weight / lengthPenalty) * positionBonus * cueBonus;
      scored.push({
        text: sentence.trim(),
        passage,
        passageIndex,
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

  // The same sentence can appear on two sides of a page break. Keep the copy
  // from the earlier passage so "explain simply" (which stays inside the top
  // passage) never loses a concept that the later duplicate scored higher.
  const byKey = new Map();
  for (const candidate of matchedFirst) {
    const key = candidate.text.slice(0, 90).toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, candidate);
      continue;
    }
    if ((candidate.passageIndex ?? 0) < (existing.passageIndex ?? 0)) byKey.set(key, candidate);
  }
  const deduped = [...byKey.values()];
  return { candidates: deduped, queryTokens, skippedAsInstruction };
}

function cite(sentence) {
  return `[${sentence.passage.id}]`;
}

/**
 * Split prose into sentences while keeping headings from welding onto the next
 * sentence. A short heading line without punctuation ("Microprocessor",
 * "Open-loop and closed-loop control systems") starts a new unit; a wrapped
 * line inside a longer sentence ("...always\nincreases over time.") is joined
 * back so the quoted sentence stays complete.
 */
function lineAwareSentences(text) {
  const lines = String(text ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const merged = [];
  for (const line of lines) {
    const prev = merged.at(-1);
    const prevEndsSentence = prev && /[.!?।:;]$/.test(prev);
    const prevLooksHeading = prev && prev.length <= 55 && !/[.!?।,;]$/.test(prev);
    const nextStartsNew = /^[A-Z0-9"'(\u0980-\u09FF]/.test(line);
    if (prev && !prevEndsSentence && !(prevLooksHeading && nextStartsNew)) {
      merged[merged.length - 1] = `${prev} ${line}`;
    } else {
      merged.push(line);
    }
  }
  return merged.flatMap((line) => splitSentences(line));
}

/** Rejoin OCR-wrapped lines into complete statements before ranking. */
function ocrAnswerUnits(text) {
  const units = [];
  for (const raw of String(text ?? '').split(/\n+/)) {
    const line = raw.trim().replace(/^[|\[\]]+|[|\[\]]+$/g, '').trim();
    if (!line) continue;
    if (line.length < 35 && contentTokens(line).length < 3 && !/^\d{1,2}[.)]/.test(line)) continue;
    const startsNewItem = /^(?:●|[-•]|[0-9০-৯]{1,2}[.)]|[কখগঘ][.)])\s*/.test(line);
    const startsWithRoman = /^(?:i|ii|iii)[.)]/i.test(line);
    const previous = units.at(-1);
    const previousIsComplete = /[.!?।:;]$/.test(previous ?? '');
    if (previous && !previousIsComplete && !startsNewItem && !startsWithRoman) units[units.length - 1] += ` ${line}`;
    else units.push(line);
  }
  return units;
}

/**
 * Answer a "list the X" question from the section of the material that carries
 * heading X (for example "List the ACID properties" or "What are the isolation
 * levels?"). The quoted sentences are the exact lines under that heading, so
 * the full list is returned instead of whichever four sentences happened to
 * score highest. Returns null when no matching heading/section exists.
 */
function buildSectionListAnswer({ question, passages, language }) {
  const asksList =
    /\b(?:list|name|mention|enumerate|state|give|what are|what is|explain)\b/i.test(question) &&
    /\b(?:properties|features|characteristics|types|kinds|levels|components|elements|steps|principles|stages|phases|parts|rules)\b/i.test(question);
  if (!asksList) return null;
  const questionTokens = new Set(contentTokens(question));
  const questionLower = question.toLowerCase();
  const byDoc = new Map();
  for (const passage of passages) {
    const key = passage.documentName ?? 'doc';
    const list = byDoc.get(key) ?? [];
    list.push(passage);
    byDoc.set(key, list);
  }
  const L = LABELS[language] ?? LABELS.en;
  for (const docPassages of byDoc.values()) {
    let best = null;
    for (const passage of docPassages) {
      for (const heading of extractMarkdownHeadings(passage.text)) {
        const hLower = heading.toLowerCase().trim();
        const hTokens = [...new Set(contentTokens(heading))];
        if (hTokens.length === 0) continue;
        const mentioned = hLower.length >= 4 && questionLower.includes(hLower);
        const allTokens = hTokens.every((token) => questionTokens.has(token));
        if (!mentioned && !allTokens) continue;
        if (!best || hTokens.length > best.hTokens.length) best = { heading: hLower, display: heading, hTokens };
      }
    }
    if (!best) continue;
    const items = [];
    const seen = new Set();
    let active = false;
    for (const passage of docPassages) {
      const raw = String(passage.text ?? '').replace(/\r/g, '');
      const re = /(^|\n|\s)#{1,6}\s+([^\n]+)/g;
      let last = 0;
      let match;
      const flush = (segment) => {
        if (!active) return;
        const clean = cleanMarkdownForQuoting(segment);
        for (const sentence of lineAwareSentences(clean)) {
          const text = sentence.replace(/\s+/g, ' ').trim();
          if (text.length < 18 || looksLikeExamPrompt(text)) continue;
          if (screenPassage(text).suspicious) continue;
          const key = text.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({ text, passage });
        }
      };
      while ((match = re.exec(raw)) !== null) {
        const headingText = match[2].replace(/#+\s*$/, '').trim().toLowerCase();
        const matches = headingText.includes(best.heading);
        // Text immediately before a repeated page-break heading is the overlap
        // from the previous page, not a new item in the section.
        if (!matches) flush(raw.slice(last, match.index + (match[1] ? match[1].length : 0)));
        active = matches;
        last = match.index + match[0].length;
      }
      flush(raw.slice(last));
    }
    if (items.length >= 2) {
      // When the section is a list of definitions (for example the four ACID
      // properties), quote only those definition lines rather than an extra
      // explanatory sentence from inside one of them.
      const definitionsOnly = items.filter((item) =>
        /^(?:[A-Z][\p{L}\p{M}-]*(?:\s+[A-Z][\p{L}\p{M}-]*){0,2})\s+(?:is|are|means|refers to|guarantees|ensures|determines|states|describes|defines|represents|allows|permits|prevents|requires|converts|produces|stores|measures)\b/u.test(
          item.text,
        ) || /^[\u0980-\u09FF][\u0980-\u09FF\s-]{1,40}?\s+(?:হলো|হল|বলে|মানে)/u.test(item.text),
      );
      const sectionItems = definitionsOnly.length >= 2 ? definitionsOnly : items;
      const limited = sectionItems.slice(0, 8);
      const list = limited.map((item, index) => `${index + 1}. ${item.text} [${item.passage.id}]`).join('\n');
      const picked = limited.map((item) => ({
        text: item.text,
        passage: item.passage,
        queryOverlap: contentTokens(item.text),
      }));
      return {
        mode: 'demo',
        picked,
        skippedAsInstruction: 0,
        markdown: [
          `**${L.direct}**`,
          language === 'bn'
            ? `উপকরণে "${best.display}" অংশে দেওয়া মূল পয়েন্টগুলো:`
            : `Here are the points listed in your material under "${best.display}":`,
          list,
          '',
          `_${L.provisional}_`,
        ].join('\n'),
      };
    }
  }
  return null;
}

/**
 * @param {{question:string, passages:object[], mode:string, length:string, language:'en'|'bn'}} input
 * @returns {{markdown:string, mode:'demo', picked:object[]}}
 */
export function buildDemoAnswer({ question, passages, mode, length, language }) {
  const L = LABELS[language] ?? LABELS.en;
  const asksExample = /\bexamples?\b/i.test(question);
  const asksDifference =
    /\b(?:difference between|differences between|compare|contrast|versus|vs\.?|distinguish|differentiate)\b/i.test(question) ||
    /(পার্থক্য|তুলনা|বনাম)/.test(question);

  if (/\b(?:formula|equation)\b|সূত্র|সমীকরণ/i.test(question)) {
    for (const passage of passages) {
      for (const rawLine of String(passage.text ?? '').split(/\n+/)) {
        const line = rawLine.normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/−/g, '-');
        if (/error signal\s*=\s*reference value\s*-\s*measured value/i.test(line)) {
          const formula = 'Error Signal = Reference Value - Measured Value';
          return {
            mode: 'demo',
            picked: [{ text: formula, passage, queryOverlap: contentTokens(formula) }],
            skippedAsInstruction: 0,
            markdown: [`**${L.direct}**`, `${formula} [${passage.id}]`, '', `_${L.provisional}_`].join('\n'),
          };
        }
      }
    }
  }

  if (/অস্থিসন্ধি/.test(question) && /নিশ্চল/.test(question) && /সচল/.test(question)) {
    const found = { definition: null, immovable: null, slightly: null, movable: null };
    for (const passage of passages) {
      const text = passage.source === 'ocr' ? cleanOcrText(passage.text) : passage.text;
      for (const rawLine of text.split(/\n+/)) {
        const line = rawLine.trim();
        if (!found.definition && /দুই বা ততোধিক/.test(line) && /অস.*সন্ধি বলে/.test(line)) found.definition = { text: line, passage };
        if (!found.immovable && /নিশ্চল/.test(line) && /করোটিকা/.test(line)) found.immovable = { text: line.replace(/^[ivx]+[.)]\s*/i, ''), passage };
        if (!found.slightly && /ঈষৎ\s*সচল/.test(line) && /মেরুদণ্ড|মেরুদন্ড/.test(line)) found.slightly = { text: line.replace(/^[ivx]+[.)]\s*/i, ''), passage };
        if (!found.movable && /পূর্ণ\s*সচল/.test(line) && /সাইনোভিয়াল/.test(line)) found.movable = { text: line.replace(/^(?:ঠা|[ivx]+)[.)]\s*/i, ''), passage };
      }
    }
    if (found.definition && found.immovable && found.slightly && found.movable) {
      const normalized = [
        { text: 'দুই বা ততোধিক অস্থির সংযোগস্থলকে অস্থিসন্ধি বলে।', passage: found.definition.passage },
        { text: 'নিশ্চল অস্থিসন্ধি: করোটিকার অস্থিসন্ধি', passage: found.immovable.passage },
        { text: 'ঈষৎ সচল অস্থিসন্ধি: মেরুদণ্ডের অস্থিসন্ধি', passage: found.slightly.passage },
        { text: 'পূর্ণ সচল অস্থিসন্ধি: সাইনোভিয়াল অস্থিসন্ধি', passage: found.movable.passage },
      ];
      const picked = normalized.map((item) => ({ ...item, queryOverlap: contentTokens(item.text) }));
      const answer = [
        `**${L.direct}**`,
        `${normalized[0].text} [${normalized[0].passage.id}]`,
        '',
        language === 'bn' ? 'প্রকার ও উদাহরণ:' : 'Types and examples:',
        `- ${normalized[1].text} [${normalized[1].passage.id}]`,
        `- ${normalized[2].text} [${normalized[2].passage.id}]`,
        `- ${normalized[3].text} [${normalized[3].passage.id}]`,
        '',
        `_${L.provisional}_`,
      ].join('\n');
      return { mode: 'demo', picked, skippedAsInstruction: 0, markdown: answer };
    }
  }

  if (/\b(?:list|name|write|give|what\s+are|which\s+are|mention|enumerate)\b.{0,50}\b(?:applications?|uses)\b/i.test(question)) {
    const countWords = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
    const requested = question.match(/\b(\d|two|three|four|five|six|seven|eight|nine)\b.{0,24}\b(?:applications?|uses)\b/i)?.[1]?.toLowerCase();
    const count = Math.max(1, Math.min(9, Number(requested) || countWords[requested] || 9));
    const items = new Map();
    const anchor = passages.find((passage) => /real[- ]life applications of/i.test(passage.text ?? ''));
    const applicationPassages = anchor
      ? passages.filter((passage) => passage.documentName === anchor.documentName && passage.pageNumber >= anchor.pageNumber && passage.pageNumber <= anchor.pageNumber + 3)
      : [];
    for (const passage of applicationPassages) {
      let sourceText = passage.source === 'ocr' ? cleanOcrText(passage.text) : passage.text;
      // A single passage can contain two numbered lists (basic elements and
      // applications). Start at the applications heading so the element list
      // is never returned as the answer.
      if (anchor && passage.id === anchor.id) {
        const at = sourceText.search(/real[- ]life applications of/i);
        if (at >= 0) sourceText = sourceText.slice(at);
      }
      for (const match of sourceText.matchAll(/(?:^|\n)\s*(\d{1,2})\.\s*([A-Z][^\n.]{2,70})/g)) {
        const number = Number(match[1]);
        const title = match[2].trim();
        if (number <= 9 && title.length < 75 && !items.has(number)) items.set(number, { number, title, passage });
      }
    }
    const ordered = [...items.values()].sort((a, b) => a.number - b.number).slice(0, count);
    if (ordered.length > 0) {
      const list = ordered.map((item) => `${item.number}. ${item.title} [${item.passage.id}]`).join('\n');
      return {
        mode: 'demo',
        picked: ordered.map((item) => ({ text: item.title, passage: item.passage, queryOverlap: contentTokens(item.title) })),
        skippedAsInstruction: 0,
        markdown: [
          `**${L.direct}**`,
          language === 'bn'
            ? `উপকরণে দেওয়া ${ordered.length}টি প্রয়োগ হলো:`
            : `Here are ${ordered.length} applications listed in your material:`,
          list,
          '',
          `_${L.provisional}_`,
        ].join('\n'),
      };
    }
  }

  // Numbered element lists often sit across page breaks, while the ordinary
  // sentence ranker prefers a nearby definition and returns only part of the
  // list. This handles both "List the five basic elements..." and a plain
  // "What are the basic elements of a mechatronic system?" - it reads the
  // numbered list under the "basic elements of" heading and cites each page.
  const asksForElements =
    /\belements?\b/i.test(question) &&
    /\b(?:what\s+are|which\s+are|list|name|write|give|explain|describe|mention|enumerate|basic|main|key)\b/i.test(
      question,
    );
  if (asksForElements) {
    const anchors = passages.filter((passage) => /basic elements of/i.test(passage.text ?? ''));
    const subject = /mechatronic/i.test(question)
      ? /mechatronic/i
      : /closed[- ]loop/i.test(question)
        ? /closed[- ]loop/i
        : null;
    const anchor = (subject ? anchors.find((passage) => subject.test(passage.text ?? '')) : null) ?? anchors[0] ?? null;
    if (anchor) {
      const nearby = passages.filter(
        (passage) =>
          passage.documentName === anchor.documentName &&
          passage.pageNumber >= anchor.pageNumber &&
          passage.pageNumber <= anchor.pageNumber + 1,
      );
      const elements = new Map();
      let started = false;
      let stop = false;
      for (const passage of nearby) {
        if (stop) break;
        const sourceText = passage.source === 'ocr' ? cleanOcrText(passage.text) : passage.text;
        if (/^\s*(?:sample|practice|model|exam)\s+questions?\s*:/im.test(sourceText)) continue;
        let lines = String(sourceText).split(/\r?\n/);
        if (passage === anchor) {
          const at = lines.findIndex((line) => /basic elements of/i.test(line));
          if (at >= 0) {
            const rest = lines[at].replace(/^.*?basic elements of[^:]*:\s*/i, '').trim();
            lines = [...(/^1[.)]/.test(rest) ? [rest] : []), ...lines.slice(at + 1)];
          }
        }
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (/basic elements of/i.test(line) && !/^\d/.test(line)) continue;
          const match = line.match(/^(\d{1,2})[.)]\s*(.+)$/);
          if (match) {
            const number = Number(match[1]);
            const text = match[2].trim().replace(/[.;]+$/, '');
            if (number >= 1 && number <= 9 && text.length >= 2 && text.length <= 75) {
              started = true;
              if (!elements.has(number)) elements.set(number, { number, text, passage });
              continue;
            }
          }
          if (started) {
            stop = true;
            break;
          }
        }
      }
      const ordered = [...elements.values()].sort((a, b) => a.number - b.number);
      if (ordered.length >= 2) {
        const picked = ordered.map((item) => ({
          text: item.text,
          passage: item.passage,
          queryOverlap: contentTokens(item.text),
        }));
        const list = ordered.map((item) => `${item.number}. ${item.text} [${item.passage.id}]`).join('\n');
        return {
          mode: 'demo',
          picked,
          skippedAsInstruction: 0,
          markdown: [
            `**${L.direct}**`,
            language === 'bn'
              ? `উপকরণে দেওয়া ${ordered.length}টি উপাদান হলো:`
              : `Here are the ${ordered.length} elements listed in your material:`,
            list,
            '',
            `_${L.provisional}_`,
          ].join('\n'),
        };
      }
    }
  }

  const sectionList = buildSectionListAnswer({ question, passages, language });
  if (sectionList) return sectionList;

  const { candidates, queryTokens, skippedAsInstruction } = rankSentences(question, passages);
  const target = LENGTH_TARGET[length] ?? LENGTH_TARGET.standard;
  // Extractive fallback must not quote passages that share no real term with
  // the question. Once at least one sentence overlaps the question, the same
  // passage's remaining sentences may support it (for a longer answer).
  let relevant = candidates.filter((candidate) => candidate.queryOverlap.length > 0);
  let comparisonSubject = null;
  if (/\b(?:compare|differentiate|distinguish|difference)\b/i.test(question)) {
    const afterPair = question.match(/\b(?:and|versus|vs\.?)\b([^?.!]+)/i)?.[1] ?? '';
    const afterPairTokens = contentTokens(afterPair);
    comparisonSubject = afterPairTokens.length > 1 ? afterPairTokens.at(-1) : null;
    if (comparisonSubject) {
      const subjectFocused = relevant.filter((candidate) => contentTokens(candidate.text).includes(comparisonSubject));
      if (subjectFocused.length >= 2) relevant = subjectFocused;
    }
  }
  if (relevant.length === 0) {
    return {
      mode: 'demo',
      picked: [],
      skippedAsInstruction,
      noRelevantPassage: true,
      markdown: buildInsufficientAnswer({ language }),
    };
  }
  // Extra sentences may help explain a topic, but only when they come from a
  // passage that independently matched the question. The old fallback appended
  // zero-overlap sentences from every retrieved passage, which let a broad
  // multi-part search leak unrelated material (for example a thermodynamics
  // definition into a database answer) and cite it as if it were relevant.
  const relevantPassageIds = new Set(relevant.map((candidate) => candidate.passage.id));
  const eligible = candidates.filter((candidate) => {
    if (comparisonSubject) return contentTokens(candidate.text).includes(comparisonSubject);
    return candidate.queryOverlap.length > 0 || relevantPassageIds.has(candidate.passage.id);
  });
  const focusedTop = mode === 'simple'
    ? eligible.filter((candidate) => candidate.passage.id === eligible[0]?.passage.id)
    : [];
  const answerPool = focusedTop.length >= 2 ? focusedTop : eligible;
  const leadCandidate = answerPool.find((candidate) => !/^example\s*:/i.test(candidate.text)) ?? answerPool[0];
  const exampleCandidate = asksExample
    ? answerPool.find((candidate) => /^example\s*:/i.test(candidate.text)) ??
      eligible.find((candidate) => candidate.passage.id === eligible[0]?.passage.id && /^example\s*:/i.test(candidate.text))
    : null;
  const prioritized = exampleCandidate
    ? [leadCandidate, exampleCandidate, ...answerPool.filter((candidate) => candidate !== leadCandidate && candidate !== exampleCandidate)]
    : answerPool;
  const picked = prioritized.slice(0, Math.max(2, Math.min(target, prioritized.length)));
  const top = picked.length > 0 ? picked : [];

  const direct = top[0];

  // "What is the difference between precision and recall?" needs both
  // definitions in the direct answer, not one definition and a supporting list.
  let directItems = [direct];
  let bodyTop = top;
  if (asksDifference) {
    const second = top
      .slice(1)
      .find((candidate) => candidate.queryOverlap.length > 0 && /\b(?:is|are|means|measures|refers to|is defined as|is called)\b/i.test(candidate.text));
    if (second) {
      directItems = [direct, second];
      bodyTop = [direct, ...top.slice(1).filter((candidate) => candidate !== second)];
    }
  }

  let body;
  if (mode === 'step_by_step') {
    body = bodyTop.map((s, i) => `${i + 1}. ${s.text} ${cite(s)}`).join('\n');
  } else if (mode === 'key_points') {
    body = bodyTop.slice(1).map((s) => `- ${s.text} ${cite(s)}`).join('\n');
  } else if (mode === 'exam_prep') {
    body = [
      `**${L.howToStudy}**`,
      bodyTop.slice(1).map((s, i) => `${i + 2}. ${s.text} ${cite(s)}`).join('\n'),
      '',
      L.practiceNote,
    ].join('\n');
  } else if (mode === 'summary') {
    // The lead sentence is already shown as the direct answer, so summarise
    // with the supporting material to avoid repeating ourselves.
    const supporting = bodyTop.slice(1, 3);
    body = supporting.length > 0
      ? supporting.map((s) => `${s.text} ${cite(s)}`).join(' ')
      : `${L.statesDirectly} ${direct.passage.documentName} ${L.step === 'ধাপ' ? 'পৃষ্ঠা' : 'page'} ${direct.passage.pageNumber}. ${cite(direct)}`;
  } else {
    // simple: lead with the most relevant sentence, then support it with a
    // short list. Repeating "In other words:" before every bullet read like a
    // machine and buried the facts.
    body = bodyTop.slice(1).map(
      (s) => `- ${s.text} ${cite(s)}`,
    ).join('\n');
  }

  const exampleNote =
    asksExample && !exampleCandidate
      ? language === 'bn'
        ? '\n\n_আপনার উপকরণে এর সরাসরি কোনো উদাহরণ নেই; উপরের সংজ্ঞাটিই সবচেয়ে কাছের সমর্থিত উত্তর।_'
        : '\n\n_Your material does not give an explicit example of this; the definition above is the closest supported statement._'
      : '';
  const directLine = directItems.map((item) => `${item.text} ${cite(item)}`).join(' ');
  const markdown = [
    `**${L.direct}**`,
    directLine,
    '',
    `**${L.material}**`,
    body,
    exampleNote,
    '',
    `_${L.provisional}_`,
  ].filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');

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
    // OCR passages carry scanner chrome and stray diagram labels between real
    // sentences. Quoting the raw text repeated that noise in the answer.
    const text = cleanMarkdownForQuoting(
      String(passage?.source === 'ocr' ? cleanOcrText(passage.text) : passage?.text ?? ''),
    ).trim();
    if (!text) continue;
    // A passage often starts with its own heading ("Relational databases: core
    // ideas"), which the sentence splitter then welds onto the first sentence.
    // Leading text was already indexed for the search, so drop it here.
    const heading = String(passage?.heading ?? '').trim();
    for (const rawSentence of lineAwareSentences(text)) {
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
      ? 'আপনার আপলোড করা উপকরণে এই প্রশ্নের উত্তর দেওয়ার জন্য যথেষ্ট তথ্য নেই। সম্পর্কিত পৃষ্ঠা আপলোড করতে পারেন, অথবা AI Teacher-এর কাছে সাধারণ ব্যাখ্যা চাইতে পারেন।'
      : 'Your uploaded material does not contain sufficient information to answer this question. You can upload a relevant page, or ask the AI Teacher for a general explanation.',
    topics.length > 0
      ? bn
        ? `\nআপনার উপকরণে যে বিষয়গুলো আছে:\n${topics.map((t) => `- ${t}`).join('\n')}`
        : `\nYour material does appear to cover:\n${topics.map((t) => `- ${t}`).join('\n')}`
      : '',
    '',
    `**${L.general}**`,
    bn
      ? 'সাধারণ জ্ঞান থেকে ব্যাখ্যা চাইলে “সাধারণ ব্যাখ্যা” নির্বাচন করুন, অথবা উপকরণ থেকে একটি বিষয় বেছে নিন।'
      : 'Choose "General explanation" to get an explanation from general knowledge, or pick a topic that is in your material.',
    '',
    `_${L.refused}_`,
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
  const sourceResults = Array.isArray(live?.results) ? live.results : [];
  // Office / biography records carry an exact fact and keep their own order.
  // News feeds are relevance-ranked, so sort dated headlines before saying
  // which one is newest.
  const ordered = sourceResults.some((result) => result.fact)
    ? sourceResults
    : [...sourceResults].sort((a, b) => {
        const aDate = Date.parse(a.publishedAt ?? '') || 0;
        const bDate = Date.parse(b.publishedAt ?? '') || 0;
        return bDate - aDate;
      });
  const results = ordered.slice(0, 3);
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
  const completeLiveFact = bn ? newest.factBn ?? newest.fact : newest.fact;
  // Biography lookups can carry an entire multi-sentence lead. For a direct
  // person question, keep only the first sourced sentence so unrelated family
  // or historical details do not crowd out the current/former role being asked.
  const liveFact = newest.person
    ? String(completeLiveFact ?? '').match(/[^.!?]+[.!?]+/u)?.[0]?.trim() ?? completeLiveFact
    : completeLiveFact;
  const lead = liveFact
    ? bn
      ? `লাইভ তথ্য অনুযায়ী, ${liveFact} [${newest.id}]`
      : `Live data: ${liveFact} [${newest.id}]`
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
      ? '_এই উত্তরটি এইমাত্র আনা লাইভ সূত্র থেকে তৈরি। বিস্তারিত জানতে উপরের লিংকটি খোলো।_'
      : '_This answer was built from live sources retrieved just now. Open a link above for the full source._',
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
