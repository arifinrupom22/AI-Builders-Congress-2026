/**
 * Regression tests for question quality.
 *
 * A student quiz must test concepts, not the uploaded file. Questions must
 * never mention the file name, a page number, "according to the PDF" or
 * "which sentence appears in the document", and true/false must be about a
 * real concept, not about whether a sentence is on a page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { buildDeterministicQuiz, extractDefinitions, quizHasLegacySourceQuestions } from '../src/quiz/generator.js';
import { buildQuizMessages } from '../src/ai/prompts.js';

const DATABASES = `A relational database is a collection of data organised as tables with rows and columns and related by keys.

Normalisation is the process of organising tables and columns to minimise data redundancy and dependency.

An index is a data structure that speeds up the retrieval of rows at the cost of extra storage and slower writes.

A transaction is a unit of work that is either committed in full or rolled back entirely.

A foreign key is a column that references the primary key of another table and enforces referential integrity.

The primary key is a column or set of columns that uniquely identifies each row in a table.`;

const PASSAGES = [
  {
    id: 'p1',
    passageId: 'p1',
    materialId: 'm1',
    documentName: 'databases-notes.pdf',
    pageNumber: 1,
    heading: 'Database basics',
    text: DATABASES,
  },
];

const SOURCE_TRIVIA = /databases-notes|databases|\.pdf|page\s+\d|appears?\s+in|according to/i;

test('demo standard quiz asks concept questions and never mentions the file or a page', () => {
  const quiz = buildDeterministicQuiz({
    passages: PASSAGES,
    questionCount: 8,
    seedText: 'quality-standard',
    language: 'en',
    style: 'mixed',
    difficulty: 'standard',
  });
  assert.equal(quiz.questions.length, 8);
  for (const question of quiz.questions) {
    assert.equal(question.type, 'mcq');
    assert.doesNotMatch(question.prompt, SOURCE_TRIVIA, `source trivia in prompt: ${question.prompt}`);
    assert.doesNotMatch(question.explanation, /databases-notes|\.pdf/i, 'file name leaked into explanation');
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
    assert.ok(question.source.documentName === 'databases-notes.pdf', 'source metadata is still kept for citations');
  }
  // Both directions are used: definition -> term and term -> definition.
  assert.ok(quiz.questions.some((q) => /What (does|is) |best defines/i.test(q.prompt)), 'definition questions exist');
  assert.ok(quiz.questions.some((q) => /Which term (matches|is described)/i.test(q.prompt)), 'reverse definition questions exist');
});

test('demo challenge quiz uses conceptual true/false and short answers, never file-presence items', () => {
  const quiz = buildDeterministicQuiz({
    passages: PASSAGES,
    questionCount: 9,
    seedText: 'quality-challenge',
    language: 'en',
    style: 'mixed',
    difficulty: 'challenge',
  });
  const types = new Set(quiz.questions.map((q) => q.type));
  assert.ok(types.has('mcq'));
  assert.ok(types.has('true_false'));
  assert.ok(types.has('short_answer'));

  for (const question of quiz.questions) {
    assert.doesNotMatch(question.prompt, SOURCE_TRIVIA, `source trivia in prompt: ${question.prompt}`);
    assert.doesNotMatch(question.explanation, /databases-notes|\.pdf/i, 'file name leaked into explanation');
  }
  for (const question of quiz.questions.filter((q) => q.type === 'true_false')) {
    assert.match(question.prompt, /^True or false: "/, 'true/false is about a statement of fact');
    assert.doesNotMatch(question.prompt, /does this statement appear|in the document|in the pdf/i);
    assert.deepEqual(question.options, ['True', 'False']);
  }
  for (const question of quiz.questions.filter((q) => q.type === 'short_answer')) {
    assert.match(question.prompt, /Write the term that matches this definition/i);
    assert.doesNotMatch(question.prompt, /"databases-notes.pdf"/);
    assert.ok(question.acceptedAnswers.length >= 1);
  }
});

test('demo quiz does not treat etymology or "example of" sentences as definitions', () => {
  const notes = [
    'Mechatronics is the synergistic integration of mechanical engineering, electronics, control engineering, computer science and information technology.',
    'The term mechatronics was coined by Tetsuro Mori in 1969 in Japan.',
    'A sensor measures a physical quantity such as temperature or pressure and converts it into an electrical signal.',
    'An actuator converts an electrical signal into physical motion. A servo motor is an example of an actuator.',
    'An open-loop control system is a system in which the control action is independent of the output. A washing machine is an example of an open-loop control system.',
    'A closed-loop control system is a system in which the control action depends on the output through feedback. A room air conditioner is an example of a closed-loop control system.',
    'The error signal is the difference between the reference value and the measured value: Error Signal = Reference Value - Measured Value.',
  ];
  const quiz = buildDeterministicQuiz({
    passages: [{ ...PASSAGES[0], documentName: 'mechatronics-notes.txt', text: notes.join('\n') }],
    questionCount: 8,
    seedText: 'mechatronics-quality',
    language: 'en',
    style: 'mixed',
    difficulty: 'standard',
  });
  for (const question of quiz.questions) {
    assert.doesNotMatch(question.prompt, /what is term|what (?:does|is) (?:the )?(?:term )?(?:washing machine|room air conditioner)\b/i, question.prompt);
    assert.ok(question.options.every((option) => !/is an example of/i.test(option)), 'an example sentence is not a definition option');
  }
  assert.ok(quiz.questions.some((q) => /sensor/i.test(q.prompt) || q.options.some((o) => /sensor/i.test(o))));
});

test('Bangla demo questions also avoid file names and page numbers', () => {
  const quiz = buildDeterministicQuiz({
    passages: PASSAGES,
    questionCount: 4,
    seedText: 'quality-bn',
    language: 'bn',
    style: 'mixed',
    difficulty: 'standard',
  });
  assert.ok(quiz.questions.length >= 3);
  for (const question of quiz.questions) {
    assert.doesNotMatch(question.prompt, /databases-notes|databases|\.pdf|পৃষ্ঠা\s*\d/i);
  }
});

test('a passive relation is not a definition, and a swapped true/false statement keeps its capital letter', () => {
  const notes = [
    'Mechatronics is an interdisciplinary engineering field that integrates mechanical engineering, electrical engineering, electronics, computer technology, and control systems.',
    'A mechatronic system integrates a mechanical system, sensors, actuators, and a microprocessor-based control system.',
    'An open-loop control system is a system in which the control action is independent of the output.',
    'A closed-loop control system is a system in which the control action depends on the output through feedback.',
    'A sensor measures a physical quantity such as temperature or pressure and converts it into an electrical signal.',
    'The error signal is the difference between the reference value and the measured value.',
    'The actual output is compared with the desired output, and the controller adjusts the input to reduce the error.',
    'The following are some important real-life applications of mechatronics systems.',
  ].join('\n');
  const passages = [
    {
      id: 'p1',
      passageId: 'p1',
      materialId: 'm1',
      documentName: 'mechatronics-notes.txt',
      pageNumber: 1,
      heading: 'Control systems',
      text: notes,
    },
  ];
  const definitions = extractDefinitions(passages);
  assert.equal(
    definitions.some((definition) => /^actual output$/i.test(definition.term)),
    false,
    'a passive relation must not become a definition of "actual output"',
  );
  assert.equal(
    definitions.some((definition) => /^following$/i.test(definition.term)),
    false,
    'a lead-in sentence must not become a definition of "following"',
  );

  const quiz = buildDeterministicQuiz({
    passages,
    questionCount: 8,
    seedText: 'case-and-predicate',
    language: 'en',
    style: 'mixed',
    difficulty: 'challenge',
  });
  assert.ok(quiz.questions.length >= 5);
  assert.equal(quiz.questions.some((q) => /what (?:is|does) actual output/i.test(q.prompt)), false);
  const trueFalse = quiz.questions.filter((q) => q.type === 'true_false');
  assert.ok(trueFalse.length > 0, 'challenge sets include true/false questions');
  for (const question of trueFalse) {
    const statement = question.prompt.match(/^True or false: "([\s\S]+)"$/)?.[1] ?? '';
    assert.ok(statement.length > 0);
    assert.match(statement, /^[A-Z]/, `statement must start with a capital letter: ${question.prompt}`);
  }
});

test('legacy source-lookup quizzes are recognised and kept out of practice', async (t) => {
  assert.equal(
    quizHasLegacySourceQuestions({ questions: [{ prompt: 'According to "databases-notes.pdf", what is a transaction?' }] }),
    true,
  );
  assert.equal(
    quizHasLegacySourceQuestions({ questions: [{ prompt: 'সত্য না মিথ্যা — এই বাক্যটি কি "notes.txt" নথিতে আছে?' }] }),
    true,
  );
  assert.equal(
    quizHasLegacySourceQuestions({ questions: [{ prompt: 'According to the overall equation, how many oxygen molecules are produced?' }] }),
    false,
    'a question that says "according to the equation" is about the concept, not the file',
  );

  const h = await createHarness();
  t.after(() => h.close());
  await h.api.upload('databases-notes.txt', Buffer.from(DATABASES, 'utf8'), { mimeType: 'text/plain' });
  const legacy = await h.api.post('/api/quiz/generate', { questionCount: 3 });
  const fresh = await h.api.post('/api/quiz/generate', { questionCount: 3 });
  assert.equal(legacy.status, 201);
  assert.equal(fresh.status, 201);

  // Turn the first stored quiz into the old file-lookup shape.
  await h.store.rewriteCollectionForRepair('quizzes', (record) => {
    if (record.id !== legacy.body.quiz.id) return false;
    record.questions[0].prompt = 'According to "databases-notes.txt", which sentence is true?';
    return true;
  });

  const history = await h.api.get('/api/quiz');
  assert.equal(history.body.quizzes.some((q) => q.id === legacy.body.quiz.id), false);
  assert.equal(history.body.quizzes.some((q) => q.id === fresh.body.quiz.id), true);
  const fetched = await h.api.get(`/api/quiz/${legacy.body.quiz.id}`);
  assert.equal(fetched.status, 409);
  assert.equal(fetched.body.error.code, 'legacy_quiz');
  const submitted = await h.api.post(`/api/quiz/${legacy.body.quiz.id}/submit`, { answers: [0, 0, 0] });
  assert.equal(submitted.status, 409);
});

test('mixed-language material stays in the quiz language and does not mix Bangla into an English quiz', () => {
  const notes = [
    'Mechatronics is an interdisciplinary engineering field that integrates mechanical engineering, electrical engineering, electronics, computer technology, and control systems.',
    'A mechatronic system integrates a mechanical system, sensors, actuators, and a microprocessor-based control system.',
    'An open-loop control system is a system in which the control action is independent of the output.',
    'A closed-loop control system is a system in which the control action depends on the output through feedback.',
    'A sensor measures a physical quantity such as temperature or pressure and converts it into an electrical signal.',
    'The error signal is the difference between the reference value and the measured value.',
  ].join('\n');
  const banglaNotes = [
    'অস্টিওপোরোসিস হচ্ছে ক্যালসিয়ামের অভাবজনিত রোগ।',
    'টেনডন হলো পেশি ও অস্থিকে যুক্ত করা fibrous যোজক কলা।',
  ].join('\n');
  const passages = [
    {
      id: 'p1',
      passageId: 'p1',
      materialId: 'm1',
      documentName: 'mechatronics.pdf',
      pageNumber: 1,
      heading: 'Control systems',
      text: notes,
      material: { language: 'en' },
    },
    {
      id: 'p2',
      passageId: 'p2',
      materialId: 'm2',
      documentName: 'biology.pdf',
      pageNumber: 1,
      heading: 'অস্থিতন্ত্র',
      text: banglaNotes,
      material: { language: 'bn' },
    },
  ];
  const quiz = buildDeterministicQuiz({
    passages,
    questionCount: 8,
    seedText: 'mixed-language',
    language: 'en',
    style: 'mixed',
    difficulty: 'challenge',
  });
  assert.ok(quiz.questions.length >= 5);
  for (const question of quiz.questions) {
    assert.doesNotMatch(question.prompt, /[\u0980-\u09FF]/, `Bangla leaked into an English quiz: ${question.prompt}`);
    assert.doesNotMatch(question.explanation ?? '', /[\u0980-\u09FF]/);
    assert.ok(question.options.every((option) => !/[\u0980-\u09FF]/.test(option)));
  }
});

test('AI quiz prompt forbids source trivia and asks for conceptual questions', () => {
  const messages = buildQuizMessages({
    passages: [{ ...PASSAGES[0], id: 'S1' }],
    questionCount: 5,
    language: 'en',
    topic: 'databases',
  });
  const system = messages[0].content;
  assert.match(system, /Test the CONCEPT, not the file/i);
  assert.match(system, /Never mention a file name, PDF name, page number/i);
  assert.match(system, /appears in the notes/i);
  assert.match(system, /Do not copy a whole passage sentence as the question stem/i);
  assert.match(system, /plausible/i);
  assert.match(system, /sourceIds/i);
});

test('generated quiz through the API exposes no file name in question prompts', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const upload = await h.api.upload('databases-notes.txt', Buffer.from(DATABASES, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(upload.status, 201);
  const res = await h.api.post('/api/quiz/generate', {
    questionCount: 4,
    materialIds: [upload.body.material.id],
  });
  assert.equal(res.status, 201);
  for (const question of res.body.quiz.questions) {
    assert.doesNotMatch(question.prompt, SOURCE_TRIVIA, `source trivia in prompt: ${question.prompt}`);
    assert.equal(question.sourceDocument, 'databases-notes.txt', 'source stays available for the citation link');
  }
});
