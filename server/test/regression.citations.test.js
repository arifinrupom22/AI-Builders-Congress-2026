/**
 * Citation and claim verification regressions.
 *
 * The reported failure: the model answered a question correctly but added a
 * wavelength the cited passage never mentions, and a second answer cited
 * nothing at all while still looking "grounded". Both are reproduced here with
 * a stubbed provider, then pinned:
 *   - an uncited live answer gets one constrained retry,
 *   - a still-uncited answer is replaced by the extractive, passage-backed text,
 *   - a cited sentence with a number its passage does not contain is retried,
 *     then removed rather than shown,
 *   - the original file endpoint answers only its owner.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createTeacher } from '../src/ai/teacher.js';
import {
  preparePassages,
  findUnsupportedClaims,
  SUPPORT_MIN_COVERAGE,
} from '../src/ai/grounding.js';
import { createHarness } from './helpers/harness.js';

const passage = {
  passageId: 'p1',
  materialId: 'm1',
  documentName: 'light.pdf',
  pageNumber: 2,
  heading: 'Visible light',
  text: 'Chlorophyll absorbs light most strongly in the blue and red parts of the visible spectrum.',
  score: 0.9,
  matchedTerms: ['chlorophyll', 'light'],
};

function retrievalStub() {
  return {
    async search() {
      return {
        results: [passage],
        queryTerms: ['chlorophyll'],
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
      return [{ id: 'm1', name: 'light.pdf', status: 'ready' }];
    },
  };
}

/** A provider whose replies are scripted; every call is recorded. */
function scriptedProvider(replies) {
  const calls = [];
  let index = 0;
  return {
    calls,
    provider: {
      id: 'stub',
      label: 'Stub',
      model: 'stub-1',
      async chat({ messages }) {
        calls.push(messages);
        const reply = replies[Math.min(index, replies.length - 1)];
        index += 1;
        if (reply instanceof Error) throw reply;
        return { content: typeof reply === 'function' ? reply(messages) : reply };
      },
    },
  };
}

function makeTeacher(provider) {
  return createTeacher({
    retrieval: retrievalStub(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
}

test('an uncited live answer is retried once and the cited retry is kept', async () => {
  const { provider, calls } = scriptedProvider([
    'Chlorophyll absorbs blue and red light.',
    'Chlorophyll absorbs light in the blue and red parts of the spectrum [S1].',
  ]);
  const result = await makeTeacher(provider).answer({ learnerId: 'x', question: 'What does chlorophyll absorb?' });

  assert.equal(calls.length, 2, 'one constrained retry');
  assert.equal(result.generationMode, 'live');
  assert.deepEqual(result.citations.map((c) => c.id), ['S1']);
  assert.equal(result.verification.retried, true);
  assert.equal(result.verification.citationsVerified, true);
  assert.match(result.answer, /\[S1\]/);
});

test('an answer that never cites is not shown as grounded: the extractive answer replaces it', async () => {
  const { provider, calls } = scriptedProvider(['Chlorophyll absorbs blue and red light.']);
  const result = await makeTeacher(provider).answer({
    learnerId: 'x',
    question: 'What does chlorophyll absorb?',
  });

  assert.equal(calls.length, 2, 'exactly one retry, never a loop');
  assert.equal(result.kind, 'grounded');
  assert.equal(result.generationMode, 'demo');
  assert.ok(result.warnings.some((w) => w.code === 'answer_not_cited'));
  assert.ok(result.answer.length > 0);
  assert.ok(result.citations.length > 0, 'the extractive answer still carries its source');
});

test('a cited sentence with a figure the passage does not contain is retried and corrected', async () => {
  const { provider, calls } = scriptedProvider([
    'Chlorophyll absorbs light at 550 nm most strongly [S1].',
    'Chlorophyll absorbs light most strongly in the blue and red parts of the spectrum [S1].',
  ]);
  const result = await makeTeacher(provider).answer({
    learnerId: 'x',
    question: 'What does chlorophyll absorb?',
  });

  assert.equal(calls.length, 2);
  assert.equal(result.generationMode, 'live');
  assert.equal(result.answer.includes('550'), false, 'the invented wavelength is gone');
  assert.match(result.answer, /\[S1\]/);
  assert.equal(result.verification.unsupportedClaimsRemoved, 0);
});

test('an invented figure that survives the retry is removed, not shown', async () => {
  const { provider } = scriptedProvider(['Chlorophyll absorbs most strongly at 550 nm [S1].']);
  const result = await makeTeacher(provider).answer({
    learnerId: 'x',
    question: 'What does chlorophyll absorb?',
  });

  assert.equal(result.answer.includes('550'), false);
  assert.ok(result.warnings.some((w) => w.code === 'unsupported_claims_removed'));
  assert.ok(result.verification.unsupportedClaimsRemoved >= 1);
});

test('findUnsupportedClaims accepts a number the cited passage really states', () => {
  const prepared = preparePassages([passage]).passages;
  assert.deepEqual(findUnsupportedClaims('It absorbs blue light [S1].', prepared), []);
  assert.equal(
    findUnsupportedClaims('It absorbs light at 550 nm [S1].', prepared).length,
    1,
  );
});

test('a non-numeric claim about a different thing is not accepted as supported', () => {
  const prepared = preparePassages([passage]).passages;
  const problems = findUnsupportedClaims(
    'Mitochondria generate most of the cell energy during the light reactions [S1].',
    prepared,
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].reason, 'unsupported_wording');
  assert.ok(problems[0].coverage < SUPPORT_MIN_COVERAGE);
});

test('two sources that disagree both keep their own citation', async () => {
  const second = {
    passageId: 'p2',
    materialId: 'm2',
    documentName: 'carotenoids.pdf',
    pageNumber: 4,
    heading: 'Accessory pigments',
    text: 'Carotenoids absorb light mainly in the blue and green parts of the visible spectrum.',
    score: 0.87,
    matchedTerms: ['light'],
  };
  const retrieval = {
    async search() {
      return {
        results: [passage, second],
        queryTerms: ['light'],
        unknownTerms: [],
        knownTerms: 1,
        vocabularyOk: true,
        reason: null,
        candidates: [],
        documentsSearched: 2,
        hasMaterials: true,
        searchedMaterialIds: ['m1', 'm2'],
        minScore: 0.35,
        topK: 6,
        supported: true,
      };
    },
    async allPassages() {
      return [passage, second];
    },
    async listMaterials() {
      return [
        { id: 'm1', name: 'light.pdf', status: 'ready' },
        { id: 'm2', name: 'carotenoids.pdf', status: 'ready' },
      ];
    },
  };
  const { provider } = scriptedProvider([
    'Chlorophyll absorbs blue and red light [S1]. Carotenoids absorb light in the blue and green parts of the spectrum [S2].',
  ]);
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({ learnerId: 'x', question: 'Which pigments absorb which light?' });
  assert.deepEqual(result.citations.map((c) => c.id), ['S1', 'S2']);
  assert.equal(result.verification.unsupportedClaimsRemoved, 0);
  assert.equal(result.warnings.some((w) => w.code === 'unsupported_claims_removed'), false);
});

test('a cited Bangla answer is kept when its passage supports it', () => {
  const banglaPassage = {
    passageId: 'b1',
    materialId: 'm3',
    documentName: 'উদ্ভিদ.pdf',
    pageNumber: 1,
    heading: 'সালোকসংশ্লেষণ',
    text: 'সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তরের প্রক্রিয়া।',
    score: 0.9,
  };
  const prepared = preparePassages([banglaPassage]).passages;
  const problems = findUnsupportedClaims(
    'সালোকসংশ্লেষণ আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তর করে [S1]।',
    prepared,
  );
  assert.deepEqual(problems, []);
});

test('the stored original is served to its owner only', async () => {
  const harness = await createHarness();
  try {
    const uploaded = await harness.api.upload('notes.txt', Buffer.from('Visible light is measured in nanometres.'), {
      mimeType: 'text/plain',
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const id = uploaded.body.material.id;

    const own = await fetch(`${harness.api.baseUrl}/api/materials/${id}/file`, {
      headers: { 'x-learner-id': 'test-learner' },
    });
    assert.equal(own.status, 200);
    assert.equal(own.headers.get('cache-control'), 'private, no-store');
    assert.match(own.headers.get('content-disposition') ?? '', /attachment/);
    assert.match(await own.text(), /nanometres/);

    const foreign = await fetch(`${harness.api.baseUrl}/api/materials/${id}/file`, {
      headers: { 'x-learner-id': 'someone-else' },
    });
    assert.equal(foreign.status, 404);
  } finally {
    await harness.close();
  }
});
