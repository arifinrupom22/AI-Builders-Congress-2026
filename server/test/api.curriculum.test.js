/**
 * Phase 4: class, subject and syllabus integration over real HTTP.
 *
 * The profile, the summary default and the quiz default all read the same
 * catalogue, so these tests drive them through the real app instead of
 * asserting the helpers twice.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, SAMPLE_TEXT } from './helpers/harness.js';

const CLASS_5 = {
  levelId: 'class-5',
  subjectId: 'science',
  syllabusId: 'nctb',
  chapter: 'Plants',
};

test('curriculum catalogue is served to the form with stable ids', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const res = await h.api.get('/api/curriculum');
  assert.equal(res.status, 200);
  const ids = res.body.levels.map((level) => level.id);
  for (const id of ['class-1', 'class-5', 'class-8', 'class-10', 'class-12', 'hsc', 'university']) {
    assert.ok(ids.includes(id), id);
  }
  assert.ok(res.body.subjects['class-5'].some((s) => s.id === 'science'));
  assert.ok(res.body.syllabuses['hsc'].some((s) => s.id === 'hsc-board'));
});

test('level, subject and syllabus save and come back on reload and every level shape', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  // One profile per level the brief names, saved and read back the way a page
  // reload or a new login reads it.
  const cases = [
    { levelId: 'class-5', subjectId: 'science', syllabusId: 'nctb' },
    { levelId: 'class-8', subjectId: 'mathematics', syllabusId: 'nctb' },
    { levelId: 'class-10', subjectId: 'accounting', syllabusId: 'nctb' },
    { levelId: 'hsc', subjectId: 'physics', syllabusId: 'hsc-board' },
    {
      levelId: 'university',
      subjectId: 'custom',
      subjectCustom: 'Computer Science',
      syllabusId: 'university-course',
    },
  ];
  for (const education of cases) {
    const saved = await h.api.put('/api/learning/profile', { education });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.profile.education.levelId, education.levelId);

    const reloaded = await h.api.get('/api/learning/profile');
    assert.equal(reloaded.status, 200);
    assert.equal(reloaded.body.profile.education.levelId, education.levelId);
    assert.equal(reloaded.body.profile.education.subjectId, education.subjectId);
    assert.equal(reloaded.body.profile.education.syllabusId, education.syllabusId);
    assert.ok(reloaded.body.profile.educationSummary.levelLabel);
    assert.ok(reloaded.body.profile.educationSummary.subjectLabel);
  }
});

test('a class-only update keeps the other saved preferences', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const full = await h.api.put('/api/learning/profile', {
    subjects: ['Physics', 'Mathematics'],
    goals: 'Pass the HSC exam with good marks',
    minutesPerDay: 55,
    daysPerWeek: 6,
    language: 'bn',
    education: { levelId: 'class-10', subjectId: 'physics', syllabusId: 'nctb' },
  });
  assert.equal(full.status, 200, JSON.stringify(full.body));

  // A request that changes only the class must not wipe the rest.
  const classOnly = await h.api.put('/api/learning/profile', {
    education: { levelId: 'hsc', subjectId: 'physics', syllabusId: 'hsc-board' },
  });
  assert.equal(classOnly.status, 200, JSON.stringify(classOnly.body));
  const profile = classOnly.body.profile;
  assert.deepEqual(profile.subjects, ['Physics', 'Mathematics']);
  assert.equal(profile.goals, 'Pass the HSC exam with good marks');
  assert.equal(profile.minutesPerDay, 55);
  assert.equal(profile.daysPerWeek, 6);
  assert.equal(profile.language, 'bn');
  assert.equal(profile.education.levelId, 'hsc');

  // An explicit empty value still clears a field.
  const cleared = await h.api.put('/api/learning/profile', { subjects: [], goals: '' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body.profile.subjects, []);
  assert.equal(cleared.body.profile.goals, '');
  assert.equal(cleared.body.profile.education.levelId, 'hsc', 'the class is still kept');
});

test('a subject from another class is not stored', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const saved = await h.api.put('/api/learning/profile', {
    education: { levelId: 'class-5', subjectId: 'physics', syllabusId: 'hsc-board' },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.profile.education.subjectId, null);
  assert.equal(saved.body.profile.education.syllabusId, null);
});

test('changing the level keeps old materials usable and untagged', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const upload = await h.api.upload('biology.txt', Buffer.from(SAMPLE_TEXT, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(upload.status, 201);
  const id = upload.body.material.id;

  await h.api.put('/api/learning/profile', { education: CLASS_5 });
  await h.api.put('/api/learning/profile', {
    education: { levelId: 'hsc', subjectId: 'biology', syllabusId: 'hsc-board' },
  });

  const list = await h.api.get('/api/materials');
  assert.equal(list.status, 200);
  const found = list.body.materials.find((m) => m.id === id);
  assert.ok(found, 'the old material is still in the library');
  assert.equal(found.levelId, null, 'an untagged document stays untagged');

  // A class tag is optional, checked against the catalogue, and removable.
  const tagged = await h.api.patch(`/api/materials/${id}`, { levelId: 'hsc' });
  assert.equal(tagged.status, 200);
  assert.equal(tagged.body.material.levelId, 'hsc');

  const bad = await h.api.patch(`/api/materials/${id}`, { levelId: 'class-99' });
  assert.equal(bad.status, 400);

  const cleared = await h.api.patch(`/api/materials/${id}`, { levelId: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.material.levelId, null);
});

test('summary default detail and quiz default difficulty follow the class', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const upload = await h.api.upload('plants.txt', Buffer.from(SAMPLE_TEXT, 'utf8'), {
    mimeType: 'text/plain',
  });
  const id = upload.body.material.id;

  await h.api.put('/api/learning/profile', { education: CLASS_5 });

  const summary = await h.api.post('/api/summary', { materialIds: [id] });
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.equal(summary.body.length, 'brief');
  assert.equal(summary.body.level?.levelLabel, 'Class 5');
  assert.ok(summary.body.pages.length >= 1, 'Previous/Next pages remain');

  // An explicit length in the form still wins.
  const explicit = await h.api.post('/api/summary', { materialIds: [id], length: 'detailed' });
  assert.equal(explicit.status, 200);
  assert.equal(explicit.body.length, 'detailed');

  const quiz = await h.api.post('/api/quiz/generate', { materialIds: [id], questionCount: 3, difficulty: 'auto' });
  assert.equal(quiz.status, 201, JSON.stringify(quiz.body));
  assert.equal(quiz.body.difficulty, 'foundation');

  await h.api.put('/api/learning/profile', {
    education: { levelId: 'university', subjectId: 'custom', subjectCustom: 'Botany' },
  });
  const universityQuiz = await h.api.post('/api/quiz/generate', {
    materialIds: [id],
    questionCount: 3,
    difficulty: 'auto',
  });
  assert.equal(universityQuiz.status, 201);
  assert.equal(universityQuiz.body.difficulty, 'challenge');
});
