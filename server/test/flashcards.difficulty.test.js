/**
 * Phase 5: flashcard difficulty follows the saved class.
 *
 * New decks read the class through the same `defaultQuizDifficulty` rule the
 * quiz uses. A saved deck keeps the difficulty it was built with, so changing
 * class never rewrites cards or review history.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const NOTES = `A cell membrane is a thin layer that controls which substances enter and leave a cell.

Mitochondria are organelles that release energy from glucose through cellular respiration.

Chlorophyll is the green pigment that absorbs light energy during photosynthesis.

An enzyme is a protein that speeds up a chemical reaction without being used up.

Diffusion is the movement of particles from a region of higher concentration to a region of lower concentration.

Osmosis is the movement of water across a membrane from a dilute solution to a concentrated one.`;

async function seed(h) {
  const res = await h.api.upload('biology.txt', Buffer.from(NOTES, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

async function setEducation(h, education) {
  const res = await h.api.put('/api/learning/profile', { education });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

test('flashcards: Class 5, 8, 10, HSC and University get the right difficulty', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);

  const cases = [
    { education: { levelId: 'class-5', subjectId: 'science', syllabusId: 'nctb' }, expected: 'foundation' },
    { education: { levelId: 'class-8', subjectId: 'science', syllabusId: 'nctb' }, expected: 'foundation' },
    { education: { levelId: 'class-10', subjectId: 'science', syllabusId: 'nctb' }, expected: 'standard' },
    { education: { levelId: 'hsc', subjectId: 'biology', syllabusId: 'hsc-board' }, expected: 'challenge' },
    {
      education: { levelId: 'university', subjectId: 'custom', subjectCustom: 'Botany' },
      expected: 'challenge',
    },
  ];

  for (const { education, expected } of cases) {
    await setEducation(h, education);
    const res = await h.api.post('/api/flashcards/generate', { cardCount: 5 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.deck.difficulty, expected, `${education.levelId} should be ${expected}`);
    assert.ok(res.body.deck.cards.length > 0);
    for (const card of res.body.deck.cards) {
      assert.ok(card.question.length > 8);
      assert.ok(card.answer.length > 0);
      assert.ok(card.source?.documentName, 'every card keeps its source');
    }
  }

  // The list endpoint carries the same value, so the library can show it.
  const list = await h.api.get('/api/flashcards');
  assert.equal(list.status, 200);
  assert.ok(list.body.decks.every((deck) => ['foundation', 'standard', 'challenge'].includes(deck.difficulty)));
});

test('flashcards: no saved class starts at standard, and a request can override', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);

  const noClass = await h.api.post('/api/flashcards/generate', { cardCount: 4 });
  assert.equal(noClass.status, 201);
  assert.equal(noClass.body.deck.difficulty, 'standard');

  await setEducation(h, { levelId: 'class-5' });
  const override = await h.api.post('/api/flashcards/generate', {
    cardCount: 4,
    difficulty: 'challenge',
  });
  assert.equal(override.status, 201);
  assert.equal(override.body.deck.difficulty, 'challenge');

  const foundation = await h.api.post('/api/flashcards/generate', {
    cardCount: 4,
    difficulty: 'foundation',
  });
  assert.equal(foundation.body.deck.difficulty, 'foundation');

  const bad = await h.api.post('/api/flashcards/generate', { cardCount: 4, difficulty: 'impossible' });
  assert.equal(bad.status, 400, 'an unknown difficulty is rejected by validation');
});

test('flashcards: all three manual overrides beat the class default, for that deck only', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);

  // A Class 8 profile defaults to foundation; each override still works.
  await setEducation(h, { levelId: 'class-8', subjectId: 'science', syllabusId: 'nctb' });

  const byDefault = await h.api.post('/api/flashcards/generate', { cardCount: 4 });
  assert.equal(byDefault.status, 201, JSON.stringify(byDefault.body));
  assert.equal(byDefault.body.deck.difficulty, 'foundation');

  const created = [];
  for (const difficulty of ['foundation', 'standard', 'challenge']) {
    const res = await h.api.post('/api/flashcards/generate', { cardCount: 4, difficulty });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.deck.difficulty, difficulty);
    created.push(res.body.deck);
  }

  // The saved list reports the difficulty each deck was built with.
  const list = await h.api.get('/api/flashcards');
  const byId = new Map(list.body.decks.map((deck) => [deck.id, deck]));
  for (const deck of created) {
    assert.equal(byId.get(deck.id)?.difficulty, deck.difficulty);
  }

  // A later class change rewrites none of the saved decks.
  await setEducation(h, { levelId: 'university', subjectId: 'custom', subjectCustom: 'Biology' });
  const after = await h.api.get('/api/flashcards');
  const afterById = new Map(after.body.decks.map((deck) => [deck.id, deck]));
  for (const deck of created) {
    assert.equal(afterById.get(deck.id)?.difficulty, deck.difficulty);
  }
  const unchanged = await h.api.get(`/api/flashcards/${byDefault.body.deck.id}`);
  assert.equal(unchanged.body.deck.difficulty, 'foundation');
});

test('flashcards: challenge cards still answer from the material', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await seed(h);
  await setEducation(h, { levelId: 'university', subjectId: 'custom', subjectCustom: 'Biology' });

  const res = await h.api.post('/api/flashcards/generate', { cardCount: 6, materialIds: [material.id] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const corpus = (await h.store.readPassages(material.id)).map((p) => p.text).join(' ').toLowerCase();
  for (const card of res.body.deck.cards) {
    const answer = card.answer.toLowerCase();
    // A reverse card answers with the term; every other card quotes a sentence.
    assert.ok(corpus.includes(answer.slice(0, Math.min(24, answer.length))), `not in material: ${answer}`);
  }
});

test('flashcards: changing class never rewrites a saved deck or its review history', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seed(h);

  await setEducation(h, { levelId: 'class-5', subjectId: 'science' });
  const first = await h.api.post('/api/flashcards/generate', { cardCount: 4 });
  assert.equal(first.status, 201);
  const deckId = first.body.deck.id;
  assert.equal(first.body.deck.difficulty, 'foundation');

  const cardId = first.body.deck.cards[0].id;
  const review = await h.api.post(`/api/flashcards/${deckId}/review`, {
    results: [{ cardId, grade: 'good' }],
  });
  assert.equal(review.status, 200, JSON.stringify(review.body));

  // Move to University after the deck exists.
  await setEducation(h, { levelId: 'university', subjectId: 'custom', subjectCustom: 'Biology' });

  const stored = await h.api.get(`/api/flashcards/${deckId}`);
  assert.equal(stored.status, 200);
  assert.equal(stored.body.deck.difficulty, 'foundation', 'the saved deck keeps its difficulty');
  assert.equal(stored.body.deck.cards.length, first.body.deck.cards.length);
  const card = stored.body.deck.cards.find((c) => c.id === cardId);
  assert.equal(card.stats.reviews, 1);
  assert.equal(card.stats.good, 1);
  assert.ok(card.schedule?.dueAt, 'the rating still set a due date');
  assert.equal(card.question, first.body.deck.cards.find((c) => c.id === cardId).question);

  // A new deck reads the new class.
  const second = await h.api.post('/api/flashcards/generate', { cardCount: 4 });
  assert.equal(second.status, 201);
  assert.equal(second.body.deck.difficulty, 'challenge');
  assert.notEqual(second.body.deck.id, deckId);
});
