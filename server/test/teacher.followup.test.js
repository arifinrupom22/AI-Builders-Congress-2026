/**
 * The behaviour students actually judge the tutor on:
 *   - "answer it in English" re-answers the previous question instead of
 *     searching the notes for the word "english",
 *   - a question the material does not cover still gets a real answer, clearly
 *     labelled as general knowledge and with no invented citation,
 *   - two unrelated documents are not blended into one answer.
 *
 * The provider is stubbed: no network, no quota.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher, focusOnDominantDocument } from '../src/ai/teacher.js';
import { detectAnswerRequest } from '../src/ai/instructions.js';
import { resolveFollowUp } from '../src/ai/followUp.js';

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
        unknownTerms: supported ? [] : ['english', 'ans', 'ta'],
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
  };
}

function makeTeacher() {
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return { content: 'An algorithm is a precise recipe for solving a problem. [S1]', providerId: 'stub' };
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
  return { teacher, calls };
}

test('answer instructions are detected without swallowing real questions', () => {
  const english = detectAnswerRequest('Ans ta english e bujhao');
  assert.equal(english.language, 'en');
  assert.equal(english.explicit, true);
  assert.equal(english.stripped, '');

  assert.equal(detectAnswerRequest('Banglay bujhao').language, 'bn');
  assert.equal(detectAnswerRequest('explain in English').language, 'en');

  // A content question that merely contains a language word is not an instruction.
  const content = detectAnswerRequest('What is photosynthesis in plants?');
  assert.equal(content.language, null);
});

test('"answer in English" re-answers the previous question instead of refusing', async () => {
  const { teacher, calls } = makeTeacher();

  const first = await teacher.answer({ learnerId: 'l1', question: 'What is an algorithm?' });
  assert.equal(first.kind, 'grounded');

  const followUp = await teacher.answer({
    learnerId: 'l1',
    question: 'Ans ta english e bujhao',
    previousQuestion: 'What is an algorithm?',
  });

  assert.equal(followUp.kind, 'grounded');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /What is an algorithm\?/, 'the previous question is the one being answered');
  assert.match(prompt, /Answer language: English/, 'the requested language is honoured');
});

test('"answer in English" re-answers the previous question with an empty library too', async () => {
  const calls = [];
  const emptyRetrieval = {
    async search({ query }) {
      return {
        results: [],
        queryTerms: [],
        unknownTerms: [],
        knownTerms: 0,
        vocabularyOk: true,
        reason: 'empty_index',
        candidates: [],
        documentsSearched: 0,
        hasMaterials: false,
        searchedMaterialIds: [],
        minScore: 0.35,
        topK: 6,
        supported: false,
      };
    },
    async allPassages() {
      return [];
    },
  };
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return { content: 'The sky is blue because air scatters blue light.' };
    },
  };
  const teacher = createTeacher({
    retrieval: emptyRetrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const followUp = await teacher.answer({
    learnerId: 'l1',
    question: 'Explain it in English',
    previousQuestion: 'Why is the sky blue?',
    scope: 'general',
  });

  assert.equal(followUp.kind, 'general');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nWhy is the sky blue\?/);
  assert.match(prompt, /Answer language: English/);
});

test('an explicit general-knowledge question gets a real answer labelled as general knowledge', async () => {
  const { teacher, calls } = makeTeacher();

  const result = await teacher.answer({ learnerId: 'l1', question: 'What is a hash table?', scope: 'general' });

  assert.equal(result.kind, 'general');
  assert.equal(result.generationMode, 'live');
  assert.deepEqual(result.citations, []);
  assert.ok(result.warnings.some((warning) => warning.code === 'explicit_general_scope'));
  assert.ok(result.warnings.some((warning) => warning.code === 'answered_outside_material'));
  assert.match(result.provenance, /general knowledge/i);

  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.doesNotMatch(prompt, /\[S\d\]/);
});

test('without a provider the offline teacher still refuses honestly', async () => {
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider: null,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({ learnerId: 'l1', question: 'What is a hash table?' });
  assert.equal(result.kind, 'insufficient_material');
  assert.equal(result.generationMode, 'demo');
});

test('one dominant document is not blended with an unrelated one', () => {
  const hits = [
    { materialId: 'a', documentName: 'Algorithm Lecture 1.pdf', score: 0.9 },
    { materialId: 'a', documentName: 'Algorithm Lecture 1.pdf', score: 0.8 },
    { materialId: 'b', documentName: 'photosynthesis-notes.txt', score: 0.3 },
  ];
  const focused = focusOnDominantDocument(hits);
  assert.equal(focused.results.length, 2);
  assert.equal(focused.keptDocument, 'Algorithm Lecture 1.pdf');
  assert.deepEqual(focused.dropped, ['photosynthesis-notes.txt']);

  // Comparable scores mean the two documents really are about the same question.
  const mixed = [
    { materialId: 'a', documentName: 'A.pdf', score: 0.9 },
    { materialId: 'a', documentName: 'A.pdf', score: 0.8 },
    { materialId: 'b', documentName: 'B.pdf', score: 0.85 },
  ];
  assert.equal(focusOnDominantDocument(mixed).dropped.length, 0);
});

test('an explicit English request is not answered in Bangla', async () => {
  const calls = [];
  const bangla = '\u0985\u09cd\u09af\u09be\u09b2\u0997\u09b0\u09bf\u09a6\u09ae \u09b9\u09b2\u09cb \u09a7\u09be\u09aa\u09c7 \u09a7\u09be\u09aa\u09c7 \u09a8\u09bf\u09b0\u09cd\u09a6\u09c7\u09b6\u09a8\u09be\u09b0 \u098f\u0995\u099f\u09bf \u09b8\u09c7\u099f \u09af\u09be \u09b8\u09ae\u09b8\u09cd\u09af\u09be \u09b8\u09ae\u09be\u09a7\u09be\u09a8 \u0995\u09b0\u09c7। '.repeat(6);
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return { content: calls.length === 1 ? bangla : 'An algorithm is a step-by-step set of instructions. [S1]', providerId: 'stub' };
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'Explain it in English',
    previousQuestion: 'What is an algorithm?',
  });

  assert.equal(result.kind, 'grounded');
  assert.equal(calls.length, 2, 'the Bangla answer is retried once');
  assert.doesNotMatch(result.answer, /[\u0980-\u09FF]/, 'the final answer is English');
});

test('a follow-up that drops or replaces a term rewrites the previous question', () => {
  const previous = 'Diff between C and C++';
  assert.equal(resolveFollowUp('C++ baad diye java er sathe compare koro', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('C++ bad diye Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('C++ ke baad diye Java er sathe compare koro', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('use Java instead of C++', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('replace C++ with Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('compare C with Java instead of C++', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('C++ er bodle Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('compare with Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('what about Java?', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('now compare with Python', 'Diff between C and Java'), 'Diff between C and Python');
  assert.equal(resolveFollowUp('please compare with Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('ok now compare with Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('C++ baad diye Java-er sathe compare koro', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('without C++ compare Java', previous), 'Diff between C and Java');
  assert.equal(resolveFollowUp('drop C++ and Java', previous), 'Diff between C and Java');
  assert.equal(
    resolveFollowUp('Java \u098f\u09b0 \u09b8\u09be\u09a5\u09c7 \u09a4\u09c1\u09b2\u09a8\u09be \u0995\u09b0\u09cb', 'C \u098f\u09ac\u0982 C++ \u098f\u09b0 \u09aa\u09be\u09b0\u09cd\u09a5\u0995\u09cd\u09af'),
    'C \u098f\u09ac\u0982 Java \u098f\u09b0 \u09aa\u09be\u09b0\u09cd\u09a5\u0995\u09cd\u09af',
  );
  // A new question that only contains "instead of" must not become a rewrite,
  // and an edit that names a term absent from the previous question does nothing.
  assert.equal(resolveFollowUp('What is Python instead of Java?', 'What is Java?'), null);
  assert.equal(resolveFollowUp('C++ baad diye Java', 'Explain Java'), null);
  assert.equal(
    resolveFollowUp('C++ \u09ac\u09be\u09a6 \u09a6\u09bf\u09df\u09c7 Java \u098f\u09b0 \u09b8\u09be\u09a5\u09c7 \u09a4\u09c1\u09b2\u09a8\u09be \u0995\u09b0\u09cb', 'C \u098f\u09ac\u0982 C++ \u098f\u09b0 \u09aa\u09be\u09b0\u09cd\u09a5\u0995\u09cd\u09af'),
    'C \u098f\u09ac\u0982 Java \u098f\u09b0 \u09aa\u09be\u09b0\u09cd\u09a5\u0995\u09cd\u09af',
  );
  // A new standalone question is not rewritten or swallowed into the old one.
  assert.equal(resolveFollowUp('What is photosynthesis?', previous), null);
  assert.equal(resolveFollowUp('Explain it in English', previous), null);
});

test('a new standalone question is not answered as the previous one', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'Why is the sky blue?',
    previousQuestion: 'What is an algorithm?',
    history: [
      { role: 'user', content: 'What is an algorithm?' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
    scope: 'general',
  });
  assert.equal(result.kind, 'general');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nWhy is the sky blue\?/);
  assert.doesNotMatch(prompt, /CONVERSATION SO FAR/);
  assert.doesNotMatch(prompt, /What is an algorithm/);
});

test('a new question that mentions English is not replaced by the previous question', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'What is photosynthesis in English?',
    previousQuestion: 'What is an algorithm?',
    history: [{ role: 'user', content: 'What is an algorithm?' }],
    scope: 'material_ai',
  });
  assert.equal(result.kind, 'general');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nWhat is photosynthesis in English\?/);
  assert.doesNotMatch(prompt, /## STUDENT QUESTION\nWhat is an algorithm/);
});

test('a new grounded question does not carry the earlier turns into the prompt', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'Explain the algorithm',
    previousQuestion: 'What is an algorithm?',
    history: [
      { role: 'user', content: 'What is an algorithm?' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
  });
  assert.equal(result.kind, 'grounded');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nExplain the algorithm/);
  assert.doesNotMatch(prompt, /CONVERSATION SO FAR/);
});

test('a replacement follow-up is resolved before retrieval and keeps history', async () => {
  const calls = [];
  const queries = [];
  const languagePassage = {
    passageId: 'p1',
    materialId: 'm1',
    documentName: 'languages.txt',
    pageNumber: 1,
    heading: 'C and Java',
    text: 'C is a procedural compiled language. Java is an object-oriented compiled language that runs on the JVM.',
    score: 0.9,
    matchedTerms: ['java'],
  };
  const retrieval = {
    async search({ query }) {
      queries.push(query);
      const supported = /java/i.test(query) && /\bc\b/i.test(query);
      return {
        results: supported ? [languagePassage] : [],
        queryTerms: query.split(/\s+/).filter(Boolean),
        unknownTerms: supported ? [] : ['unknown'],
        knownTerms: supported ? 2 : 0,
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
      return [languagePassage];
    },
    async listMaterials() {
      return [{ id: 'm1', name: 'languages.txt', status: 'ready' }];
    },
  };
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return {
        content: '\u09b8\u09bf \u098f\u0995\u099f\u09bf \u09aa\u09cd\u09b0\u09b8\u09c7\u09a1\u09c1\u09b0\u09be\u09b2 \u09ad\u09be\u09b7\u09be, \u0986\u09b0 \u099c\u09be\u09ad\u09be \u098f\u0995\u099f\u09bf \u0985\u09ac\u099c\u09c7\u0995\u09cd\u099f-\u0993\u09b0\u09bf\u09df\u09c7\u09a8\u09cd\u099f\u09c7\u09a1 \u09ad\u09be\u09b7\u09be \u09af\u09be JVM-\u098f \u099a\u09b2\u09c7 [S1]\u0964',
        providerId: 'stub',
      };
    },
  };
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'C++ baad diye java er sathe compare koro',
    previousQuestion: 'Diff between C and C++',
    history: [
      { role: 'user', content: 'Diff between C and C++' },
      { role: 'assistant', content: 'C is procedural and C++ adds OOP.' },
    ],
  });
  assert.equal(result.kind, 'grounded');
  assert.equal(result.generationMode, 'live');
  assert.ok(
    queries.some((query) => /Diff between C and Java/i.test(query) && !/C\+\+/.test(query)),
    `retrieval must search the resolved question: ${JSON.stringify(queries)}`,
  );
  const prompt = calls[0].find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nDiff between C and Java/);
  assert.match(prompt, /CONVERSATION SO FAR/);
  assert.match(prompt, /Student: Diff between C and C\+\+/);
  assert.match(prompt, /Tutor: C is procedural and C\+\+ adds OOP\./);
});

test('a chained follow-up across a short continuation still resolves the term', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'now compare with Python',
    previousQuestion: 'aro bolo',
    history: [
      { role: 'user', content: 'Diff between C and C++' },
      { role: 'assistant', content: 'C is procedural and C++ adds OOP.' },
      { role: 'user', content: 'C++ baad diye java er sathe compare koro' },
      { role: 'assistant', content: 'C is procedural and Java is object-oriented.' },
      { role: 'user', content: 'aro bolo' },
      { role: 'assistant', content: 'Java also has garbage collection.' },
    ],
    scope: 'general',
  });
  assert.equal(result.kind, 'general');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nDiff between C and Python/);
  assert.match(prompt, /CONVERSATION SO FAR/);
});

test('a replacement follow-up in general mode gets the resolved question and history', async () => {
  const { teacher, calls } = makeTeacher();
  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'Replace C++ with Java',
    previousQuestion: 'Diff between C and C++',
    history: [
      { role: 'user', content: 'Diff between C and C++' },
      { role: 'assistant', content: 'C is procedural and C++ adds OOP.' },
    ],
    scope: 'general',
  });
  assert.equal(result.kind, 'general');
  const prompt = calls.at(-1).find((message) => message.role === 'user').content;
  assert.match(prompt, /## STUDENT QUESTION\nDiff between C and Java/);
  assert.match(prompt, /CONVERSATION SO FAR/);
  assert.match(prompt, /Student: Diff between C and C\+\+/);
});
