/**
 * Regression tests from the full judge-style audit.
 *
 * Each test reproduces a real defect a student or judge saw in offline/demo
 * mode on the bundled Markdown notes: Markdown headings quoted inside answers,
 * the wrong definition picked for "What is a transaction?", the ACID list
 * dropping Durability, flashcards that named the source file, visuals that
 * refused a notes page full of definitions, learning-path titles made of verbs,
 * challenge quizzes repeating one concept across three formats, and follow-up
 * questions refusing despite an inherited topic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { buildLocalCards } from '../src/flashcards/service.js';
import { buildDeterministicQuiz } from '../src/quiz/generator.js';
import { splitMultiPartQuestion } from '../src/ai/multiPart.js';
import { findUncitedClaims } from '../src/ai/grounding.js';
import { normaliseAiVisual } from '../src/visuals/service.js';
import { createTeacher } from '../src/ai/teacher.js';

const DB_NOTES = `# Database transactions

A transaction is a sequence of operations performed as a single logical unit of work. Either every operation in the transaction is applied, or none of them is applied at all.

## ACID properties

**Atomicity** guarantees that all operations in the transaction complete successfully or the transaction is rolled back entirely.

**Consistency** means the database moves from one valid state to another valid state, so every transaction respects the declared constraints.

**Isolation** determines how the effects of concurrent transactions interleave. At the serialisable level, the outcome is the same as if the transactions had run one after another, which is the strongest guarantee.

**Durability** states that once a transaction commits, its effects survive a crash.

## Isolation levels

The read uncommitted level permits dirty reads. Read committed prevents dirty reads but allows non-repeatable reads. Repeatable read prevents a row read twice from changing, and serialisable prevents phantom rows from appearing.

Every isolation level trades some concurrency for correctness. Choose the weakest level that keeps the application correct.`;

async function seed(h, name, text) {
  const res = await h.api.upload(name, Buffer.from(text, 'utf8'), { mimeType: 'text/markdown' });
  assert.equal(res.status, 201, `upload failed: ${JSON.stringify(res.body)}`);
  return res.body.material;
}

test('demo summary uses clean key terms and real section headings in study order', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);

  const res = await h.api.post('/api/summary', { materialIds: [material.id], language: 'en' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const terms = res.body.keyTerms.map((entry) => entry.term);
  for (const expected of ['transaction', 'Atomicity', 'Consistency', 'Isolation', 'Durability']) {
    assert.ok(terms.some((term) => term.toLowerCase() === expected.toLowerCase()), `missing key term ${expected}: ${terms}`);
  }
  assert.ok(!terms.some((term) => ['read', 'prevents', 'applied', 'another', 'level'].includes(term.toLowerCase())), `junk key terms: ${terms}`);
  for (const term of res.body.keyTerms) assert.equal(term.documentName, 'database-transactions.md');

  assert.doesNotMatch(res.body.summary, /^#{1,6}\s/m, 'markdown heading leaked into the summary');
  assert.doesNotMatch(res.body.summary, /\*\*(?:Atomicity|Consistency|Isolation|Durability)\*\* (?:guarantees|means|determines|states)/, 'bold source text leaked into a quote');
  assert.match(res.body.summary, /1\. Database transactions/);
  assert.match(res.body.summary, /2\. ACID properties/);
  assert.match(res.body.summary, /3\. Isolation levels/);
  const points = res.body.summary.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(new Set(points).size, points.length, 'a key point was repeated');
  assert.match(res.body.summary, /\*\*Durability\*\* — Durability states/);
});

test('flashcard questions never name the source file or page', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);
  const res = await h.api.post('/api/flashcards/generate', { materialIds: [material.id], cardCount: 7 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  for (const card of res.body.deck.cards) {
    assert.doesNotMatch(card.question, /database-transactions|\.md|\.pdf|ফাইলে/i, `source file in card: ${card.question}`);
    assert.doesNotMatch(card.question, /\*\*|^#/m, `markdown in card: ${card.question}`);
  }

  const passages = [
    {
      id: 'p1',
      passageId: 'p1',
      materialId: 'm1',
      documentName: 'database-transactions.md',
      pageNumber: 1,
      text: 'Atomicity guarantees that all operations in the transaction complete successfully or the transaction is rolled back entirely. Consistency means the database moves from one valid state to another valid state.',
    },
  ];
  for (const difficulty of ['standard', 'challenge']) {
    for (const language of ['en', 'bn']) {
      const built = buildLocalCards({ passages, cardCount: 4, language, difficulty });
      for (const card of built.cards) {
        assert.doesNotMatch(card.question, /database-transactions|\.md/i, `${difficulty}/${language}: ${card.question}`);
      }
    }
  }
});

test('demo visuals build a concept map from definitions in Markdown notes', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);

  const res = await h.api.post('/api/visuals/generate', { materialIds: [material.id] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const visual = res.body.visual;
  assert.equal(visual.kind, 'concept-map');
  const labels = visual.nodes.map((node) => node.label.toLowerCase());
  for (const expected of ['transaction', 'atomicity', 'consistency', 'isolation', 'durability']) {
    assert.ok(labels.includes(expected), `missing node ${expected}: ${labels}`);
  }
  assert.ok(visual.edges.length >= 3, `expected definition links, got ${visual.edges.length}`);
  for (const node of visual.nodes) {
    assert.doesNotMatch(node.explanation, /\*\*|^#/m, `markdown leaked into node: ${node.explanation}`);
  }
  const readCommitted = visual.nodes.find((node) => node.label.toLowerCase() === 'read committed');
  if (readCommitted) {
    assert.match(readCommitted.explanation, /^Read committed prevents dirty reads/, readCommitted.explanation);
  }

  // A notes page with no ordered steps still refuses a flowchart honestly.
  const refused = await h.api.post('/api/visuals/generate', { materialIds: [material.id], kind: 'flowchart' });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error.code, 'visual_not_supported');
});

test('learning path titles are the concepts the notes define', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);

  const res = await h.api.post('/api/learning-path/generate', { materialIds: [material.id], topic: 'database transactions' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const titles = res.body.path.steps.map((step) => step.title);
  for (const expected of ['transaction', 'Atomicity', 'Consistency', 'Isolation', 'Durability']) {
    assert.ok(titles.includes(expected), `missing path step ${expected}: ${titles}`);
  }
  assert.ok(!titles.some((title) => /^(read|prevents|applied|operation|level)$/i.test(title)), `junk step titles: ${titles}`);
});

test('demo teacher answers the transaction, ACID, example, follow-up and mixed-language questions', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);

  const ask = async (question, sessionId) => {
    const res = await h.api.post('/api/chat', { question, mode: 'simple', materialIds: [material.id], ...(sessionId ? { sessionId } : {}) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };

  const transaction = await ask('What is a transaction in a database?');
  assert.equal(transaction.kind, 'grounded');
  assert.match(transaction.answer, /A transaction is a sequence of operations performed as a single logical unit of work/);
  assert.doesNotMatch(transaction.answer, /^#{1,6}\s/m);
  assert.doesNotMatch(transaction.answer, /\*\*Atomicity\*\* guarantees/);

  const acid = await ask('List the ACID properties.');
  assert.equal(acid.kind, 'grounded');
  for (const property of ['Atomicity', 'Consistency', 'Isolation', 'Durability']) {
    assert.match(acid.answer, new RegExp(property), `ACID list missing ${property}: ${acid.answer}`);
  }
  assert.doesNotMatch(acid.answer, /^#{1,6}\s/m);
  assert.doesNotMatch(acid.answer, /\*\*Atomicity\*\*/);
  assert.match(acid.answer, /under "ACID properties"/, 'headings keep their real capitalisation');

  const both = await ask('What is atomicity and what is durability?');
  assert.match(both.answer, /Atomicity/);
  assert.match(both.answer, /Durability/);

  const example = await ask('Give an example of a transaction.');
  assert.match(example.answer, /A transaction is a sequence of operations/);
  assert.match(example.answer, /does not give an explicit example/i);

  const mixed = await ask('transaction ki? simple kore bujhao');
  assert.match(mixed.answer, /A transaction is a sequence of operations/);
  assert.ok(
    !(mixed.warnings ?? []).some((warning) => warning.code === 'partial_material_coverage'),
    `mixed-language instruction produced a false partial-coverage warning: ${JSON.stringify(mixed.warnings)}`,
  );

  const first = await ask('What is a transaction?');
  const followUp = await ask('Explain more', first.sessionId);
  assert.equal(followUp.kind, 'grounded', `follow-up refused: ${JSON.stringify(followUp.warnings)}`);
  assert.ok(followUp.citations.length >= 1);
  assert.match(followUp.answer, /transaction/i);

  const missing = await ask('How does a sensor work?');
  assert.equal(missing.kind, 'insufficient_material');
  if (missing.answer.includes('Your material does appear to cover')) {
    assert.doesNotMatch(missing.answer, /^#{1,6}\s|\*\*Atomicity\*\*|\*\*Durability\*\*/m, `markdown leaked into topic list: ${missing.answer}`);
    assert.match(missing.answer, /- Atomicity/);
  }
});

test('multi-part splitter ignores instruction-only trailing segments', () => {
  assert.deepEqual(splitMultiPartQuestion('transaction ki? simple kore bujhao'), { isMultiPart: false, parts: [] });
  assert.deepEqual(splitMultiPartQuestion('Explain more'), { isMultiPart: false, parts: [] });
  assert.deepEqual(splitMultiPartQuestion('transaction ki? ব্যাখ্যা করো'), { isMultiPart: false, parts: [] });
  const real = splitMultiPartQuestion('What is a process and why does deadlock happen?');
  assert.equal(real.isMultiPart, true);
  assert.equal(real.parts.length, 2);
  // "explain photosynthesis" names a real subject, so it stays a second part.
  const named = splitMultiPartQuestion('What is a process and explain photosynthesis?');
  assert.equal(named.isMultiPart, true);
  assert.equal(named.parts.length, 2);
  assert.match(named.parts[1], /photosynthesis/i);
});

test('challenge quiz gives every concept its own question before any repeat', () => {
  const text = [
    'A stack is a data structure that stores items in last-in-first-out order.',
    'A queue is a data structure that stores items in first-in-first-out order.',
    'An array is a fixed-size collection of elements stored in contiguous memory.',
    'A linked list is a sequence of nodes where each node points to the next node.',
    'A tree is a hierarchical data structure with a root and child nodes.',
    'A graph is a collection of vertices connected by edges.',
  ].join('\n\n');
  const passages = [
    {
      id: 'p1',
      passageId: 'p1',
      materialId: 'm1',
      documentName: 'data-structures.md',
      pageNumber: 1,
      heading: 'Data structures',
      text,
    },
  ];
  const quiz = buildDeterministicQuiz({
    passages,
    questionCount: 6,
    seedText: 'unique-concepts',
    language: 'en',
    style: 'mixed',
    difficulty: 'challenge',
  });
  assert.equal(quiz.questions.length, 6);
  const types = new Set(quiz.questions.map((question) => question.type));
  assert.ok(types.has('mcq') && types.has('true_false') && types.has('short_answer'));

  const definitionsUsed = quiz.questions.map((question) => {
    if (question.type === 'mcq') return question.options[question.answerIndex].toLowerCase();
    return (question.prompt.match(/“([^”]+)”|"([^"]+)"/) ?? []).slice(1).filter(Boolean)[0]?.toLowerCase() ?? question.prompt.toLowerCase();
  });
  assert.equal(new Set(definitionsUsed).size, definitionsUsed.length, `concept repeated across formats: ${JSON.stringify(quiz.questions.map((q) => q.prompt))}`);
});

test('markdown table header and separator rows are not counted as uncited claims', () => {
  const table = [
    '| Feature | Precision | Recall |',
    '| --- | --- | --- |',
    '| Meaning | Retrieved documents that are relevant [S1] | Relevant documents that were retrieved [S1] |',
  ].join('\n');
  const passages = [{ id: 'S1', text: 'Precision measures retrieved documents that are relevant. Recall measures relevant documents that were retrieved.' }];
  assert.deepEqual(findUncitedClaims(table, passages), []);
});

test('a why-question about a concept in the notes is grounded, not sent to general knowledge', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);
  const query = encodeURIComponent('Why does atomicity matter when a transaction fails halfway through?');
  const search = await h.api.get(`/api/materials/search?q=${query}&materialIds=${material.id}`);
  assert.equal(search.status, 200, JSON.stringify(search.body));
  assert.equal(search.body.supported, true, `question was refused by retrieval: ${JSON.stringify(search.body)}`);
  assert.ok(search.body.results.length >= 1);
  assert.equal(search.body.results[0].documentName, 'database-transactions.md');
});

test('demo true/false statements use grammatical concept names', () => {
  const quiz = buildDeterministicQuiz({
    passages: [
      {
        id: 'p1',
        passageId: 'p1',
        materialId: 'm1',
        documentName: 'database-transactions.md',
        pageNumber: 1,
        heading: 'Database transactions',
        text: DB_NOTES,
      },
    ],
    questionCount: 6,
    seedText: 'article-check',
    language: 'en',
    style: 'mixed',
    difficulty: 'challenge',
  });
  const statements = quiz.questions.filter((q) => q.type === 'true_false');
  assert.ok(statements.length >= 1);
  for (const question of statements) {
    assert.doesNotMatch(
      question.prompt,
      /\b(?:a|an)\s+(?:atomicity|consistency|isolation|durability|normalisation)\b/i,
      `awkward article: ${question.prompt}`,
    );
  }
});

test('demo difference question quotes both concepts in the direct answer', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const notes = `Precision measures the fraction of retrieved documents that are relevant.\n\nRecall measures the fraction of relevant documents that were retrieved.\n\nF1 score is the harmonic mean of precision and recall.`;
  const material = await seed(h, 'ir-notes.txt', notes);
  const res = await h.api.post('/api/chat', {
    question: 'What is the difference between precision and recall?',
    mode: 'simple',
    materialIds: [material.id],
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const direct = res.body.answer.split('**From your material**')[0];
  assert.match(direct, /Precision measures/);
  assert.match(direct, /Recall measures/);
  assert.doesNotMatch(res.body.answer, /^[ \t]*\d+[.)][ \t]*$/m, 'dangling list marker');
});

test('quiz options never reveal the answer by mixing scripts in one question', () => {
  const notes = [
    'সালোকসংশ্লেষণ হলো সেই জৈবিক প্রক্রিয়া যাতে সবুজ উদ্ভিদ সূর্যের আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তরিত করে।',
    'ক্লোরোফিল হলো সবুজ পাতায় পাওয়া একটি রঞ্জক, যা আলো শোষণ করে এবং সালোকসংশ্লেষণ শুরু করতে সাহায্য করে।',
    'ক্যালভিন চক্র হলো সালোকসংশ্লেষণের সেই ধাপ যেখানে কার্বন ডাই-অক্সাইড থেকে গ্লুকোজ তৈরি হয়।',
    'অ্যাটিপি হলো কোষের শক্তি মুদ্রা, যা বিভিন্ন জৈবিক প্রক্রিয়ার জন্য প্রয়োজনীয় শক্তি সরবরাহ করে।',
    'কোষশ্বাসন হলো সেই প্রক্রিয়া যার মাধ্যমে গ্লুকোজ ভেঙে কোষ শক্তি উৎপন্ন হয়।',
  ].join(' ');
  const quiz = buildDeterministicQuiz({
    passages: [
      {
        id: 'p1',
        passageId: 'p1',
        materialId: 'm1',
        documentName: 'database-transactions.md',
        pageNumber: 1,
        heading: 'Database transactions',
        text: DB_NOTES,
      },
      {
        id: 'p2',
        passageId: 'p2',
        materialId: 'm2',
        documentName: 'bangla-photosynthesis.txt',
        pageNumber: 1,
        heading: 'সালোকসংশ্লেষণ',
        text: notes,
      },
    ],
    questionCount: 8,
    seedText: 'mixed-script-check',
    language: 'en',
    style: 'mixed',
    difficulty: 'standard',
  });
  assert.ok(quiz.questions.length >= 5, `expected a mixed quiz, got ${quiz.questions.length}`);
  for (const question of quiz.questions) {
    if (question.options.length <= 1) continue;
    const scripts = new Set(question.options.map((option) => /[\u0980-\u09FF]/.test(option)));
    assert.equal(
      scripts.size,
      1,
      `options mix scripts and give the answer away: ${question.prompt} ${JSON.stringify(question.options)}`,
    );
  }
});

test('invisible-only questions and empty feedback are rejected', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h, 'database-transactions.md', DB_NOTES);

  for (const question of ['\u200b\u200b\u200b', '\u200e\u200e\u200e', '\u2060\u2060', '\u00ad\u00ad\u00ad']) {
    const invisible = await h.api.post('/api/chat', { question, materialIds: [material.id] });
    assert.equal(invisible.status, 400, JSON.stringify(invisible.body));
  }

  for (const body of [{}, { note: '   ' }, { note: '\u200b\u200b' }, { role: 'student' }, { device: 'laptop' }]) {
    const emptyFeedback = await h.api.post('/api/feedback', body);
    assert.equal(emptyFeedback.status, 400, `${JSON.stringify(body)} -> ${JSON.stringify(emptyFeedback.body)}`);
  }
  const realFeedback = await h.api.post('/api/feedback', { note: 'The quiz worked well.' });
  assert.equal(realFeedback.status, 201, JSON.stringify(realFeedback.body));
});

test('concept map leaves out isolated nodes from unrelated documents', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const db = await seed(h, 'database-transactions.md', DB_NOTES);
  const ir = await seed(
    h,
    'information-retrieval-notes.txt',
    'Information retrieval is the task of finding material in an unstructured store that matches an information need. Precision measures the fraction of retrieved documents that are relevant. Recall measures the fraction of relevant documents that were retrieved.',
  );
  const res = await h.api.post('/api/visuals/generate', { materialIds: [db.id, ir.id] });
  if (res.status === 201 && res.body.visual.kind === 'concept-map') {
    const idSet = new Set(res.body.visual.nodes.map((node) => node.id));
    const referenced = new Set();
    for (const edge of res.body.visual.edges) {
      assert.ok(idSet.has(edge.from) && idSet.has(edge.to), `edge points at a missing node: ${JSON.stringify(edge)}`);
      referenced.add(edge.from);
      referenced.add(edge.to);
    }
    for (const node of res.body.visual.nodes) {
      assert.ok(referenced.has(node.id), `isolated node in concept map: ${node.label}`);
    }
    assert.deepEqual(
      res.body.visual.nodes.map((node) => node.id),
      res.body.visual.nodes.map((_, index) => `n${index + 1}`),
      'node ids must stay sequential after filtering',
    );
  }
});

test('Bangla question function words do not block retrieval', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const bnNotes = `সালোকসংশ্লেষণ হলো সেই জৈবিক প্রক্রিয়া যাতে সবুজ উদ্ভিদ সূর্যের আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তরিত করে।

সালোকসংশ্লেষণ মূলত দুটি ধাপে সম্পন্ন হয়: আলোক নির্ভর বিক্রিয়া এবং ক্যালভিন চক্র।`;
  const material = await seed(h, 'bangla-photosynthesis.txt', bnNotes);
  for (const question of ['সালোকসংশ্লেষণ কী এবং এর দুটি ধাপ', 'সালোকসংশ্লেষণ সম্পর্কে বলো']) {
    const query = encodeURIComponent(question);
    const search = await h.api.get(`/api/materials/search?q=${query}&materialIds=${material.id}`);
    assert.equal(search.status, 200, JSON.stringify(search.body));
    assert.equal(search.body.supported, true, `${question} was refused: ${JSON.stringify(search.body)}`);
    assert.ok(search.body.results.length >= 1);
  }
});

test('unverified edge labels are removed while grounded links stay', () => {
  const passages = [{
    id: 'S1',
    text: 'A transaction is a unit of work. Atomicity guarantees all operations succeed. Isolation controls concurrent transactions.',
  }];
  const { visual } = normaliseAiVisual(
    {
      nodes: [
        { label: 'transaction', explanation: 'A unit of work.', sourceIds: ['S1'] },
        { label: 'Atomicity', explanation: 'All operations succeed.', sourceIds: ['S1'] },
        { label: 'Isolation', explanation: 'Controls concurrent transactions.', sourceIds: ['S1'] },
      ],
      edges: [
        { from: 'transaction', to: 'Atomicity', label: 'requires', sourceIds: ['S1'] },
        { from: 'transaction', to: 'Isolation', label: '   ', sourceIds: ['S1'] },
      ],
    },
    'concept-map',
    passages,
  );
  assert.ok(visual, 'grounded nodes and links must still produce a map');
  assert.equal(visual.edges.length, 2);
  assert.ok(visual.edges.every((edge) => edge.label === null), 'unverified edge labels must be removed');
});

test('reply names the fallback provider that actually answered', async () => {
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
  const retrieval = {
    async search() {
      return {
        results: [passage],
        queryTerms: ['algorithm'],
        unknownTerms: [],
        knownTerms: 1,
        vocabularyOk: true,
        reason: null,
        candidates: [],
        documentsSearched: 1,
        hasMaterials: true,
        searchedMaterialIds: ['m1'],
        minScore: 0.35,
        topK: 6,
        supported: true,
      };
    },
    async allPassages() {
      return [passage];
    },
    async listMaterials() {
      return [{ id: 'm1', name: 'algorithm.pdf', status: 'ready' }];
    },
  };
  const provider = {
    id: 'groq',
    label: 'Groq',
    model: 'primary-model',
    providers: [
      { id: 'groq', label: 'Groq', model: 'primary-model' },
      { id: 'gemini', label: 'Gemini', model: 'fallback-model' },
    ],
    async chat() {
      return {
        content: 'An algorithm is a finite sequence of instructions that solves a specific problem [S1].',
        providerId: 'gemini',
        providerLabel: 'Gemini',
      };
    },
  };
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
  const result = await teacher.answer({ learnerId: 'local', question: 'Explain algorithm', scope: 'material' });
  assert.equal(result.generationMode, 'live');
  assert.equal(result.provider.id, 'gemini');
  assert.equal(result.provider.model, 'fallback-model');
  assert.match(result.provenance, /Gemini \(fallback-model\)/);
  assert.doesNotMatch(result.provenance, /Groq/);
});
