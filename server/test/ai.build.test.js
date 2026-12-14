/**
 * Building study artefacts from the chat.
 *
 * The teacher must recognise "flashcards banao", "summary dao" and "visual map
 * chai" as build requests, call the page's own generator, and return a link.
 * It must not treat a question about those things, or a list of several kinds,
 * as a build.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBuildIntent, detectBuildOffer } from '../src/ai/buildIntent.js';
import { createTeacher } from '../src/ai/teacher.js';

test('a single build request is recognised in English, Bangla and Banglish', () => {
  assert.equal(detectBuildIntent('flashcards banao')?.kind, 'flashcards');
  assert.equal(detectBuildIntent('make flashcards from chapter 3')?.kind, 'flashcards');
  assert.equal(detectBuildIntent('ei chapter er summary dao')?.kind, 'summary');
  assert.equal(detectBuildIntent('summarise this chapter')?.kind, 'summary');
  assert.equal(detectBuildIntent('visual map chai')?.kind, 'visual');
  assert.equal(detectBuildIntent('এই অধ্যায়ের সারসংক্ষেপ দাও')?.kind, 'summary');
  assert.equal(detectBuildIntent('ফ্ল্যাশকার্ড বানাও')?.kind, 'flashcards');
});

test('the topic is kept, and the request words are dropped', () => {
  const intent = detectBuildIntent('make flashcards from chapter 3');
  assert.equal(intent.kind, 'flashcards');
  assert.match(intent.topic, /chapter 3/i);
  assert.doesNotMatch(intent.topic, /flashcards/i);
});

test('a question about a kind is not a build request', () => {
  assert.equal(detectBuildIntent('what is a mind map?'), null);
  assert.equal(detectBuildIntent('summary ki?'), null);
  assert.equal(detectBuildIntent('how do flashcards work'), null);
});

test('a list of several kinds is a capability question, not a build', () => {
  assert.equal(
    detectBuildIntent('help me to create quizzes, flashcards, summaries, or visual maps'),
    null,
  );
  assert.deepEqual(
    detectBuildOffer('help me to create quizzes, flashcards, summaries, or visual maps'),
    ['flashcards', 'summary', 'visual'],
  );
});

test('a plain request leaves no topic behind', () => {
  assert.equal(detectBuildIntent('flashcards banao').topic, '');
  assert.equal(detectBuildIntent('visual map chai').topic, '');
  assert.equal(detectBuildIntent('summary dao').topic, '');
});

function fakeBuilders(overrides = {}) {
  return {
    flashcards: {
      generate: async () => ({
        ok: true,
        deck: { id: 'deck-1', title: 'Chapter 3 deck', cards: [{}, {}, {}] },
        generationMode: 'demo',
        warnings: [],
        provenance: 'Built locally from your own material.',
      }),
      ...overrides.flashcards,
    },
    summary: {
      summarise: async () => ({
        ok: true,
        summary: 'A short cited summary.',
        citations: [],
        // The real summary service reports document names as strings.
        stats: { documents: ['Chapter 3.pdf'], passagesUsed: 6 },
        generationMode: 'demo',
        warnings: [],
        provenance: 'Built locally from your own material.',
      }),
      ...overrides.summary,
    },
    visuals: {
      build: async () => ({
        ok: true,
        visual: { id: 'visual-1', title: 'Chapter 3 map', kind: 'concept-map' },
        citations: [],
        generationMode: 'demo',
        warnings: [],
        provenance: 'Built locally from your own material.',
      }),
      ...overrides.visuals,
    },
  };
}

function teacherWith(builders) {
  return createTeacher({
    retrieval: {},
    provider: null,
    config: { retrieval: {} },
    logger: { warn() {}, info() {}, debug() {} },
    builders,
  });
}

test('the teacher builds a deck and returns a link to the page', async () => {
  const teacher = teacherWith(fakeBuilders());
  const result = await teacher.answer({ learnerId: 'local', question: 'flashcards banao' });

  assert.equal(result.kind, 'build');
  assert.equal(result.build.type, 'flashcards');
  assert.equal(result.build.count, 3);
  assert.equal(result.build.href, '#/flashcards');
  assert.match(result.answer, /3/);
});

test('the teacher builds a summary and a visual too', async () => {
  const teacher = teacherWith(fakeBuilders());

  const summary = await teacher.answer({ learnerId: 'local', question: 'summary dao' });
  assert.equal(summary.build.type, 'summary');
  assert.equal(summary.answer, 'A short cited summary.');
  // The card names the document it summarised, not a generic label.
  assert.equal(summary.build.title, 'Chapter 3.pdf');
  assert.equal(summary.build.count, 6);
  assert.match(summary.build.href, /^#\/summary/);

  const visual = await teacher.answer({ learnerId: 'local', question: 'visual map chai' });
  assert.equal(visual.build.type, 'visual');
  assert.equal(visual.build.kind, 'concept-map');
  assert.match(visual.build.href, /^#\/studio/);
});

test('a visual built from the chat is the saved one the studio lists', async () => {
  let asked = null;
  const builders = fakeBuilders({
    visuals: {
      build: async (params) => {
        asked = params;
        return {
          ok: true,
          visual: { id: 'drawing-1', title: 'Chapter 3 map', kind: 'concept-map' },
          record: { id: 'saved-visual-1' },
          citations: [],
          generationMode: 'demo',
          warnings: [],
          provenance: 'Built locally from your own material.',
        };
      },
    },
  });
  const result = await teacherWith(builders).answer({ learnerId: 'local', question: 'visual map chai' });

  assert.equal(asked.persist, true);
  assert.equal(result.build.id, 'saved-visual-1');
});

test('a refused build says why and still links to the page', async () => {
  const teacher = teacherWith(
    fakeBuilders({
      flashcards: {
        generate: async () => ({ ok: false, message: 'Upload a document first.' }),
      },
    }),
  );
  const result = await teacher.answer({ learnerId: 'local', question: 'flashcards banao' });

  assert.equal(result.build.failed, true);
  assert.match(result.answer, /Upload a document first/);
  assert.equal(result.build.href, '#/flashcards');
});
