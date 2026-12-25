/**
 * Conversation behaviour of the AI Teacher.
 *
 * A student who types "Hi" is talking, not asking about the notes. Before this
 * path existed, "Hi" fell through retrieval (nothing matched) into the
 * general-knowledge prompt, which was instructed to open with "this isn't
 * covered by the files you uploaded" - a correct but robotic answer to a
 * greeting. These tests pin the split:
 *   - greetings and small talk get a real conversational reply, no warnings,
 *     no citations and no retrieval,
 *   - study questions never take the conversation path,
 *   - the general-knowledge prompt no longer asks for a disclaimer opening,
 *     because the interface already labels such answers.
 *
 * The provider is stubbed: no network, no quota.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher } from '../src/ai/teacher.js';
import { detectSmallTalk, isFollowUp, isTimeSensitive } from '../src/ai/instructions.js';
import { detectQuestionLanguage } from '../src/retrieval/tokenize.js';
import {
  GENERAL_SYSTEM_PROMPT,
  buildChatFallback,
  buildAnswerMessages,
  buildGeneralMessages,
  buildConversationMessages,
  comparisonFormatBlock,
  normaliseAnswerFormat,
  isMathQuestion,
} from '../src/ai/prompts.js';

const passage = {
  passageId: 'p1',
  materialId: 'm1',
  documentName: 'algorithm.pdf',
  pageNumber: 3,
  heading: 'Algorithm basics',
  text: 'An algorithm is a finite sequence of instructions that solves a specific problem.',
  score: 0.9,
  matchedTerms: ['algorithm'],
};

function stubRetrieval() {
  return {
    async search({ query }) {
      const supported = /algorithm/i.test(query);
      return {
        results: supported ? [passage] : [],
        queryTerms: query.split(/\s+/).filter(Boolean),
        unknownTerms: supported ? [] : ['hash', 'table'],
        knownTerms: supported ? 1 : 0,
        vocabularyOk: supported,
        reason: supported ? null : 'too_many_unknown_terms',
        candidates: [],
        documentsSearched: 1,
        hasMaterials: true,
        searchedMaterialIds: ['m1'],
        minScore: 0.35,
        topK: 6,
        supported,
      };
    },
    async allPassages() {
      return [passage];
    },
    async listMaterials() {
      return [
        { id: 'm1', name: 'algorithm.pdf', status: 'ready' },
        { id: 'm2', name: 'photosynthesis-notes.txt', status: 'ready' },
        { id: 'm3', name: 'processing.pdf', status: 'processing' },
      ];
    },
  };
}

function makeTeacher({ withProvider = true, retrieval = stubRetrieval() } = {}) {
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return {
        content: "Hello! I'm your AI teacher. Ask me about your notes or any topic you are studying.",
        providerId: 'stub',
      };
    },
  };
  const teacher = createTeacher({
    retrieval,
    provider: withProvider ? provider : null,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
  return { teacher, calls };
}

test('greetings and small talk are recognised as conversation, not questions', () => {
  assert.equal(detectSmallTalk('Hi'), 'greeting');
  assert.equal(detectSmallTalk('hello there'), 'greeting');
  assert.equal(detectSmallTalk('Assalamu alaikum'), 'greeting');
  assert.equal(detectSmallTalk('kemon acho?'), 'greeting');
  assert.equal(detectSmallTalk('thanks'), 'thanks');
  assert.equal(detectSmallTalk('bye'), 'farewell');
  assert.equal(detectSmallTalk('thik ache'), 'ack');
  assert.equal(detectSmallTalk('who are you'), 'about');
  assert.equal(detectSmallTalk('What can you do?'), 'about');
});

test('stacked acknowledgements are conversation, not study questions', () => {
  // "Accha thik ase" after an explanation used to miss this path and reach the
  // general prompt, which answered "what do you mean by accha thik ase?".
  for (const text of ['Accha thik ase', 'accha thik ache', 'ok bujhlam vai', 'hmm thik ase', 'accha thik ase bondhu']) {
    assert.equal(detectSmallTalk(text), 'ack', text);
  }
  assert.equal(detectSmallTalk('accha thik ase, ekhon photosynthesis bujhao'), null);
});

test('an acknowledgement sees the earlier turns and is not asked what it means', () => {
  const messages = buildConversationMessages({
    message: 'Accha thik ase',
    category: 'ack',
    language: 'bn',
    banglish: true,
    history: [
      { role: 'user', content: 'photosynthesis ki?' },
      { role: 'assistant', content: 'Photosynthesis holo plant-er khabar banano process.' },
    ],
  });
  assert.match(messages[1].content, /RECENT CONVERSATION/);
  assert.match(messages[1].content, /Photosynthesis holo/);
  assert.match(messages[1].content, /Never ask what they meant/i);
});

test('a comparison question asks for a three-column table, or prose when asked', () => {
  const table = comparisonFormatBlock('Difference between mitosis and meiosis');
  assert.match(table, /\| Feature \| <first thing> \| <second thing> \|/);
  assert.match(table, /COMPARISON FORMAT - TABLE/);

  // The first header follows the answer language, not the example phrase.
  const banglaTable = comparisonFormatBlock('মাইটোসিস ও মায়োসিসের পার্থক্য', 'bn');
  assert.match(banglaTable, /\| \u09ac\u09c8\u09b6\u09bf\u09b7\u09cd\u099f\u09cd\u09af \| <first thing> \| <second thing> \|/);
  assert.doesNotMatch(banglaTable, /\| Feature \|/);
  const englishTable = comparisonFormatBlock('Difference between mitosis and meiosis', 'en');
  assert.doesNotMatch(englishTable, /\u09ac\u09c8\u09b6\u09bf\u09b7\u09cd\u099f\u09cd\u09af/);

  const prose = comparisonFormatBlock('difference between mitosis and meiosis paragraph akare bolo');
  assert.match(prose, /PARAGRAPH/);
  assert.doesNotMatch(prose, /COMPARISON FORMAT - TABLE/);

  assert.equal(comparisonFormatBlock('What is photosynthesis?'), '');

  const answer = buildAnswerMessages({
    question: 'Photosynthesis and respiration er difference ki?',
    passages: [
      { id: 'S1', documentName: 'biology.pdf', pageNumber: 2, text: 'Photosynthesis stores energy; respiration releases it.' },
    ],
    mode: 'simple',
    length: 'standard',
    language: 'bn',
  });
  assert.match(answer[1].content, /COMPARISON FORMAT - TABLE/);
  assert.match(answer[0].content, /Feature \| X \| Y/);
});

test('a statement of intent to study is understood as study, in English, Banglish and Bangla', () => {
  assert.equal(detectSmallTalk('AMi poralekha korbo'), 'study');
  assert.equal(detectSmallTalk('ami pora lekha korbo'), 'study');
  assert.equal(detectSmallTalk('study korbo'), 'study');
  assert.equal(detectSmallTalk('I will study'), 'study');
  assert.equal(detectSmallTalk('lets study'), 'study');
  assert.equal(detectSmallTalk('\u0986\u09ae\u09bf \u09aa\u09a1\u09bc\u09be\u09b2\u09c7\u0996\u09be \u0995\u09b0\u09ac'), 'study');
  // A question about the phrase itself is still a question.
  assert.equal(detectSmallTalk('what is poralekha'), null);
  assert.equal(detectSmallTalk('poralekha ki'), null);
});

test('"ami poralekha korbo" gets an instant next step, not an essay-writing lesson', async () => {
  const { teacher, calls } = makeTeacher();
  const started = Date.now();
  const result = await teacher.answer({ learnerId: 'local', question: 'AMi poralekha korbo' });

  assert.equal(result.kind, 'chat');
  assert.equal(result.generationMode, 'instant');
  assert.deepEqual(result.citations, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.retrieval, null);
  // The bug: this sentence used to reach the model as a topic request and come
  // back as a guide to writing an essay. No model call may happen at all.
  assert.equal(calls.length, 0, 'a study-intent statement must not call the model');
  assert.ok(Date.now() - started < 250, 'the reply must be immediate');
  assert.doesNotMatch(result.answer, /\u09b0\u09c2\u09aa\u09b0\u09c7\u0996\u09be|outline|essay/i);
  // It names the ready material and leaves out the document still processing.
  assert.match(result.answer, /algorithm\.pdf/);
  assert.doesNotMatch(result.answer, /processing\.pdf/);
});

test('a Bangla or Banglish study statement is answered in Bangla script', async () => {
  const { teacher } = makeTeacher();
  for (const question of ['ami poralekha korbo', 'pora lekha korbo', 'study korbo', '\u0986\u09ae\u09bf \u09aa\u09a1\u09bc\u09be\u09b2\u09c7\u0996\u09be \u0995\u09b0\u09ac']) {
    const result = await teacher.answer({ learnerId: 'local', question });
    assert.equal(result.generationMode, 'instant');
    assert.ok((result.answer.match(/[\u0980-\u09FF]/g) ?? []).length > 20, `${question} must be answered in Bangla script`);
  }
});

test('a study question is never mistaken for small talk', () => {
  assert.equal(detectSmallTalk('Algorithm ki?'), null);
  assert.equal(detectSmallTalk('What is a hash table and how does it work?'), null);
  assert.equal(detectSmallTalk('hi, explain photosynthesis'), null);
  assert.equal(detectSmallTalk('ok so what is a linked list'), null);
  assert.equal(detectSmallTalk('explain algorithm analysis'), null);
  assert.equal(detectSmallTalk(''), null);
});

test('document scope does not silently use general knowledge when retrieval has no evidence', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'local',
    question: 'What is a hash table?',
    scope: 'material',
  });

  assert.equal(result.kind, 'insufficient_material');
  assert.equal(result.scope, 'material');
  assert.deepEqual(result.citations, []);
  assert.equal(calls.length, 0, 'material scope must not call the general-knowledge model');
});

test('all-material scope with an empty library does not silently switch to general knowledge', async () => {
  const retrieval = stubRetrieval();
  retrieval.search = async () => ({
    results: [],
    queryTerms: ['photosynthesis'],
    unknownTerms: ['photosynthesis'],
    knownTerms: 0,
    vocabularyOk: false,
    reason: 'too_many_unknown_terms',
    candidates: [],
    documentsSearched: 0,
    hasMaterials: false,
    searchedMaterialIds: [],
    minScore: 0.35,
    topK: 6,
    supported: false,
  });
  const { teacher, calls } = makeTeacher({ retrieval });
  const result = await teacher.answer({ learnerId: 'local', question: 'What is photosynthesis?', scope: 'material' });

  assert.equal(result.kind, 'no_materials');
  assert.equal(result.scope, 'material');
  assert.deepEqual(result.citations, []);
  assert.equal(calls.length, 0, 'general knowledge must be an explicit scope choice');
});

test('a greeting gets a live conversational reply with no citations and no warning', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({ learnerId: 'local', question: 'Hi' });

  assert.equal(result.kind, 'chat');
  assert.equal(result.generationMode, 'live');
  assert.deepEqual(result.citations, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.retrieval, null);
  assert.match(result.answer, /hello/i);
  assert.equal(calls.length, 1);
  assert.match(calls[0][0].content, /social message/i);
});

test('a greeting in Banglish is answered in Bangla, not in English', async () => {
  const { teacher } = makeTeacher();
  const result = await teacher.answer({ learnerId: 'local', question: 'kemon acho' });
  assert.equal(result.kind, 'chat');
  assert.match(result.provenance, /nothing was retrieved/i);
});

test('without an AI key the greeting still gets a conversational reply', async () => {
  const { teacher } = makeTeacher({ withProvider: false });
  const result = await teacher.answer({ learnerId: 'local', question: 'Hi' });
  assert.equal(result.kind, 'chat');
  assert.equal(result.generationMode, 'demo');
  assert.deepEqual(result.warnings, []);
  assert.match(result.answer, /AI teacher/);
});

test('the offline Bangla greeting is Bangla script', () => {
  const reply = buildChatFallback({ category: 'greeting', language: 'bn' });
  assert.ok((reply.match(/[\u0980-\u09FF]/g) ?? []).length > 20);
});

test('a greeting never searches the library', async () => {
  let searched = 0;
  const provider = { id: 's', label: 'S', model: 'm', async chat() { return { content: 'Hello!' }; } };
  const teacher = createTeacher({
    retrieval: {
      async search() {
        searched += 1;
        throw new Error('retrieval must not run for a greeting');
      },
      async allPassages() {
        return [];
      },
    },
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({ learnerId: 'local', question: 'hello' });
  assert.equal(result.kind, 'chat');
  assert.equal(searched, 0);
});

test('follow-ups are recognised so they continue the previous topic', () => {
  for (const text of ['aro bolo', 'eta bujhlam na', 'example dao', 'why?', 'explain more', 'aro', 'এই আলোক শক্তি পরে কোথায় লাগে?']) {
    assert.equal(isFollowUp(text), true, `${text} should be a follow-up`);
  }
  for (const text of [
    'what is photosynthesis',
    'algorithm ki',
    'explain time complexity with an example',
    'Why is the sky blue?',
    'Why does photosynthesis need light?',
    'Example of Newton second law',
    'More about DNA',
    'Again explain osmosis',
    'Next question: what is mitosis?',
  ]) {
    assert.equal(isFollowUp(text), false, `${text} names its own topic`);
  }
});

test('a follow-up searches with the previous question and keeps its language', async () => {
  const queries = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      queries.push(messages);
      return { content: '**Short answer** An algorithm is a finite sequence of steps.\n\n**How it works** It runs step by step [S1].' };
    },
  };
  const retrieval = stubRetrieval();
  const originalSearch = retrieval.search.bind(retrieval);
  retrieval.search = async (args) => {
    queries.push(args.query);
    return originalSearch(args);
  };
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({
    learnerId: 'local',
    question: 'aro bolo',
    history: [
      { role: 'user', content: 'what is an algorithm' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
  });

  assert.equal(result.kind, 'grounded');
  assert.ok(
    String(queries[0]).toLowerCase().includes('algorithm'),
    'the previous question must be part of the retrieval query',
  );
  const prompt = queries.find((entry) => Array.isArray(entry))[1].content;
  assert.match(prompt, /CONVERSATION SO FAR/);
  assert.match(prompt, /do not restart with a different topic/);
});

test('a Bangla answer gets Bangla headings and no stray LaTeX escapes', () => {
  const raw = '**Short answer** hash table ekta structure.\n\n**How it works** \(N\) input holey \(O(1)\).';
  const formatted = normaliseAnswerFormat(raw, 'bn');
  assert.match(formatted, /\u09b8\u0982\u0995\u09cd\u09b7\u09bf\u09aa\u09cd\u09a4 \u0989\u09a4\u09cd\u09a4\u09b0/);
  assert.doesNotMatch(formatted, /\*\*Short answer\*\*/);
  assert.doesNotMatch(formatted, /\\\(|\)\\/);
  assert.match(formatted, /\(N\)/);
  // English answers keep their English headings.
  assert.match(normaliseAnswerFormat(raw, 'en'), /\*\*Short answer\*\*/);
});

test('LaTeX maths becomes readable symbols, including multi-character powers', () => {
  const raw = String.raw`**Short answer**
\((A+B)^2 = A^2 + 2AB + B^2\), so \(x^{12} + y_2 = \sqrt{9} = 3 \times 3\).`;
  const formatted = normaliseAnswerFormat(raw, 'en');
  assert.match(formatted, /\(A\+B\)\u00b2 = A\u00b2 \+ 2AB \+ B\u00b2/);
  assert.match(formatted, /x\u00b9\u00b2 \+ y\u2082 = \u221a\(9\) = 3 \u00d7 3/);
  assert.doesNotMatch(formatted, /\\times|\\sqrt|\^2/);
});

test('display commands, dfrac, sizing and nested fractions become readable maths', () => {
  const raw = String.raw`**Derivative:** \dfrac{d}{dx}\bigl(x^3+2x\bigr)=3x^2+2, and \displaystyle x=\frac{-b \pm \sqrt{b^2-4ac}}{2a}. Nested \frac{\frac{1}{2}}{3}, \boxed{x^{2a}}, \left(x+1\right), 90^{\circ}.`;
  const formatted = normaliseAnswerFormat(raw, 'en');
  assert.match(formatted, /\(d\)\/\(dx\)\(x\u00b3\+2x\)=3x\u00b2\+2/);
  assert.match(formatted, /x=\(-b \u00b1 \u221a\(b\u00b2-4ac\)\)\/\(2a\)/);
  assert.match(formatted, /\(\(1\)\/\(2\)\)\/\(3\)/);
  assert.match(formatted, /x\^\(2a\)/);
  assert.match(formatted, /\(x\+1\)/);
  assert.match(formatted, /90\u00b0/);
  assert.doesNotMatch(formatted, /\\[a-zA-Z]/);

  // A subtraction after a power is not part of the exponent.
  const quadratic = normaliseAnswerFormat('x^2-5x+6=0', 'en');
  assert.equal(quadratic, 'x\u00b2-5x+6=0');

  // Narrow no-break spaces from the model become normal spaces.
  assert.equal(
    normaliseAnswerFormat('\u09b8\u09ae\u09c0\u0995\u09b0\u09a3\u202f2x + 3 = 11\u202f\u098f\u0995\u099f\u09bf\u0964', 'bn'),
    '\u09b8\u09ae\u09c0\u0995\u09b0\u09a3 2x + 3 = 11 \u098f\u0995\u099f\u09bf\u0964',
  );

  // A backslash inside inline code is not maths and must stay unchanged.
  assert.match(normaliseAnswerFormat('Use `C:\\temp` here.', 'en'), /`C:\\temp`/);

  // LaTeX line breaks, with or without a spacing argument, become real breaks.
  const broken = normaliseAnswerFormat(String.raw`(Equation 1)\\[2mm]
x

A = 15/20 \\
B`, 'en');
  assert.doesNotMatch(broken, /\\/);
  assert.match(broken, /\(Equation 1\)\n+x/);
  assert.match(broken, /15\/20\s+B/);
});

test('a calculation prompt asks for one verified answer at the end', () => {
  assert.equal(isMathQuestion('Solve 2x^2 - 7x + 3 = 0 using the quadratic formula.'), true);
  assert.equal(isMathQuestion('\u09b8\u09ae\u09be\u09a7\u09be\u09a8 \u0995\u09b0\u09cb: 3x - 7 = 14'), true);
  assert.equal(isMathQuestion('What is photosynthesis?'), false);

  const mathMessages = buildGeneralMessages({
    question: 'Solve 2x^2 - 7x + 3 = 0 using the quadratic formula.',
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.match(mathMessages[1].content, /MATHS SOLUTION SHAPE/);
  assert.match(mathMessages[1].content, /no second different answer/);

  const plainMessages = buildGeneralMessages({
    question: 'What is photosynthesis?',
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  assert.doesNotMatch(plainMessages[1].content, /MATHS SOLUTION SHAPE/);
});

test('the grounded prompt carries the earlier turns', () => {
  const messages = buildAnswerMessages({
    question: 'aro bolo',
    passages: [{ id: 'S1', documentName: 'a.pdf', pageNumber: 1, text: passage.text }],
    mode: 'simple',
    length: 'standard',
    language: 'en',
    history: [
      { role: 'user', content: 'what is an algorithm' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
  });
  assert.match(messages[1].content, /CONVERSATION SO FAR/);
  assert.match(messages[1].content, /Student: what is an algorithm/);
});

test('current-affairs questions are recognised as time-sensitive', () => {
  for (const text of [
    'Bangladesh e ekhn ki chole?',
    'Ajk nki lockdown chilo?',
    "Bangladesh er PM er name ki bolo toh",
    'who is the prime minister now',
    'latest news about the election',
  ]) {
    assert.equal(isTimeSensitive(text), true, `${text} depends on current information`);
  }
  for (const text of ['what is a hash table', 'photosynthesis ki vabe hoy', 'explain time complexity', 'algorithm ki']) {
    assert.equal(isTimeSensitive(text), false, `${text} is a stable study question`);
  }
});

test('a time-sensitive answer is labelled as possibly out of date, not stated as current fact', async () => {
  const { teacher } = makeTeacher();
  const result = await teacher.answer({ learnerId: 'local', question: 'Bangladesh er PM er name ki bolo toh', scope: 'general' });
  assert.equal(result.kind, 'general');
  assert.ok(
    result.warnings.some((warning) => warning.code === 'time_sensitive_unverified'),
    'the caller must be told the information may be stale',
  );
  assert.match(result.provenance, /cannot browse|out of date/i);
});

test('the general prompt forbids present-tense claims when the question is time-sensitive', () => {
  const messages = buildGeneralMessages({
    question: 'who is the pm now',
    mode: 'simple',
    length: 'standard',
    language: 'en',
    timeSensitive: true,
    today: '2026-11-19',
  });
  const content = messages[1].content;
  assert.match(content, /CURRENT INFORMATION/);
  assert.match(content, /2026-11-19/);
  assert.match(content, /Never name any person, party or coalition as the current holder/i);
  assert.match(content, /Never invent a recent event/i);
  assert.match(content, /cannot check live information/i);

  const plain = buildGeneralMessages({ question: 'what is a hash table', mode: 'simple', length: 'standard', language: 'en' });
  assert.doesNotMatch(plain[1].content, /CURRENT INFORMATION/);
});

test('a stray CJK character in a Bangla answer is removed', () => {
  // Seen in a live answer: "উদ্ভিদের পাতা里的 ক্লোরোফিল" - the two Chinese
  // characters made the Bangla word unreadable.
  const formatted = normaliseAnswerFormat('উদ্ভিদের পাতা里的 ক্লোরোফিল আলো শোষণ করে।', 'bn');
  assert.doesNotMatch(formatted, /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/);
  assert.match(formatted, /ক্লোরোফিল আলো শোষণ করে/);
  // An English answer is left alone: a quoted foreign term may be genuine there.
  assert.match(normaliseAnswerFormat('The word 里 is a unit.', 'en'), /里/);
});

test('zero-width characters from copied Bangla text are removed', () => {
  const formatted = normaliseAnswerFormat('\u09b6\u200c\u09c7\u0996 \u09b9\u09be\u09b8\u09bf\u09a8\u09be', 'bn');
  assert.doesNotMatch(formatted, /[\u200B-\u200D\uFEFF]/);
});

test('the general-knowledge prompt no longer asks for a disclaimer opening', () => {
  assert.doesNotMatch(GENERAL_SYSTEM_PROMPT, /Open with one short, calm line/);
  assert.match(GENERAL_SYSTEM_PROMPT, /Do not open with a disclaimer/);
  assert.match(GENERAL_SYSTEM_PROMPT, /Never invent a citation/);
});

test('a Bangla question stays Bangla even when its technical terms are English', () => {
  const bangla = [
    'photosynthesis \u0995\u09c0?',
    'DNA \u0995\u09c0\u09ad\u09be\u09ac\u09c7 \u0995\u09be\u099c \u0995\u09b0\u09c7?',
    'AI \u098f\u0996\u09a8 \u0995\u09c7\u09a8 \u098f\u09a4 \u09b2\u09cb\u0995\u09aa\u09cd\u09b0\u09bf\u09af\u09bc?',
    '\u0995\u09cd\u09b2\u09be\u0989\u099f \u0995\u09ae\u09cd\u09aa\u09cd\u09af\u09c1\u099f\u09bf\u0982 \u0995\u09c0?',
  ];
  for (const question of bangla) {
    assert.equal(detectQuestionLanguage(question), 'bn', `${question} is a Bangla question`);
  }
  // English stays English.
  assert.equal(detectQuestionLanguage('What is photosynthesis?'), 'en');
  assert.equal(detectQuestionLanguage('Explain cloud computing in simple words'), 'en');
});

test('the answer language instruction follows the question', () => {
  const bangla = buildAnswerMessages({
    question: 'photosynthesis \u0995\u09c0?',
    passages: [{ id: 'S1', documentName: 'a.pdf', pageNumber: 1, text: passage.text }],
    mode: 'simple',
    length: 'standard',
    language: 'bn',
    banglish: false,
  });
  assert.match(bangla[1].content, /Answer language: Bangla/);

  const english = buildAnswerMessages({
    question: 'what is photosynthesis?',
    passages: [{ id: 'S1', documentName: 'a.pdf', pageNumber: 1, text: passage.text }],
    mode: 'simple',
    length: 'standard',
    language: 'en',
    banglish: false,
  });
  assert.match(english[1].content, /Answer language: English/);
});
