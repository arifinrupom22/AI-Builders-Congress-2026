/**
 * Phase 7: partial education updates.
 *
 * A form may save only the field the student changed. Missing fields must keep
 * the saved value, while a field sent as an explicit empty value must clear.
 * Subject and syllabus are still checked against the class, and clearing the
 * class clears the record because the other fields belong to it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const FULL = {
  levelId: 'class-8',
  subjectId: 'science',
  syllabusId: 'nctb',
  chapter: 'Cells',
  board: 'Dhaka',
  curriculum: 'NCTB 2024',
  group: 'Science',
  institution: 'City School',
};

async function seedProfile(h) {
  const saved = await h.api.put('/api/learning/profile', {
    subjects: ['Science'],
    goals: 'Learn biology',
    minutesPerDay: 45,
    education: FULL,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.profile;
}

test('partial education update keeps every field it does not mention', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: { chapter: 'Photosynthesis' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const education = res.body.profile.education;
  assert.equal(education.levelId, 'class-8');
  assert.equal(education.classLevel, '8');
  assert.equal(education.subjectId, 'science');
  assert.equal(education.syllabusId, 'nctb');
  assert.equal(education.board, 'Dhaka');
  assert.equal(education.curriculum, 'NCTB 2024');
  assert.equal(education.group, 'Science');
  assert.equal(education.institution, 'City School');
  assert.equal(education.chapter, 'Photosynthesis');
  assert.deepEqual(res.body.profile.subjects, ['Science'], 'other preferences are kept too');

  const reloaded = await h.api.get('/api/learning/profile');
  assert.equal(reloaded.body.profile.education.chapter, 'Photosynthesis');
  assert.equal(reloaded.body.profile.education.institution, 'City School');
});

test('explicit empty values clear only the fields that are sent', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: { board: '', chapter: '', institution: '' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const education = res.body.profile.education;
  assert.equal(education.board, '');
  assert.equal(education.chapter, '');
  assert.equal(education.institution, '');
  assert.equal(education.levelId, 'class-8', 'the class is not touched');
  assert.equal(education.subjectId, 'science');
  assert.equal(education.syllabusId, 'nctb');
  assert.equal(education.group, 'Science');
  assert.equal(education.curriculum, 'NCTB 2024');
});

test('an explicit null clears subject and syllabus but keeps the class', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: { subjectId: null, syllabusId: null },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.profile.education.subjectId, null);
  assert.equal(res.body.profile.education.syllabusId, null);
  assert.equal(res.body.profile.education.levelId, 'class-8');
  assert.equal(res.body.profile.education.institution, 'City School');
  assert.equal(res.body.profile.education.chapter, 'Cells');
});

test('invalid subject and syllabus values are dropped, never saved', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: { subjectId: 'physics', syllabusId: 'hsc-board' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.profile.education.subjectId, null);
  assert.equal(res.body.profile.education.syllabusId, null);
  assert.equal(res.body.profile.education.levelId, 'class-8', 'the class is kept');
  assert.equal(res.body.profile.education.board, 'Dhaka', 'unrelated fields are kept');

  // A non-string value is a schema error, not a silent clear.
  const bad = await h.api.put('/api/learning/profile', {
    education: { board: 42 },
  });
  assert.equal(bad.status, 400);
});

test('changing the level keeps shared fields and drops stale class data', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: { levelId: 'hsc' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const education = res.body.profile.education;
  assert.equal(education.levelId, 'hsc');
  assert.equal(education.level, 'college');
  assert.equal(education.classLevel, '', 'the old class number does not follow the level');
  assert.equal(education.board, 'Dhaka', 'board exists for both school and college');
  assert.equal(education.institution, 'City School');
  assert.equal(education.chapter, 'Cells');
  // Science is not a subject of the HSC list, so the stale id is dropped.
  assert.equal(education.subjectId, null);
  assert.equal(education.syllabusId, null);
});

test('clearing the class clears the education record', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', { education: { levelId: null } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const education = res.body.profile.education;
  assert.equal(education.level, null);
  assert.equal(education.levelId, null);
  assert.equal(education.subjectId, null);
  assert.equal(education.board, '');
  assert.equal(education.institution, '');
  assert.deepEqual(res.body.profile.subjects, ['Science'], 'preferences stay');
});

test('a full education object still replaces every saved value', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await seedProfile(h);

  const res = await h.api.put('/api/learning/profile', {
    education: {
      levelId: 'class-5',
      subjectId: 'mathematics',
      syllabusId: 'nctb',
      chapter: '',
      board: '',
      curriculum: '',
      group: '',
      institution: 'New School',
      subjectCustom: '',
      universityName: '',
      department: '',
      degree: '',
      academicYear: '',
      semester: '',
      custom: '',
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const education = res.body.profile.education;
  assert.equal(education.levelId, 'class-5');
  assert.equal(education.classLevel, '5');
  assert.equal(education.subjectId, 'mathematics');
  assert.equal(education.board, '');
  assert.equal(education.chapter, '');
  assert.equal(education.group, '');
  assert.equal(education.institution, 'New School');
});

test('an old education shape is still migrated by a partial update', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  // Education saved before the catalogue existed: a stage plus a class number.
  await h.store.saveLearningProfile({
    id: 'legacy-profile',
    learnerId: 'test-learner',
    subjects: [],
    goals: '',
    examDate: null,
    minutesPerDay: 40,
    daysPerWeek: 5,
    language: 'auto',
    education: { level: 'school', classLevel: '9', board: 'Dhaka' },
    focusTopics: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const res = await h.api.put('/api/learning/profile', {
    education: { chapter: 'Algebra' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.profile.education.levelId, 'class-9');
  assert.equal(res.body.profile.education.board, 'Dhaka');
  assert.equal(res.body.profile.education.chapter, 'Algebra');
});
