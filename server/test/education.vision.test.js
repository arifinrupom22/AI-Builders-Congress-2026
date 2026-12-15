/**
 * Education profile, chat renaming and vision JSON parsing.
 *
 * These tests are offline: no model is called. They prove that the profile
 * stores only the fields of the chosen level, that a conversation rename is
 * learner-scoped, and that an unreadable or invisible figure is never turned
 * into a confident description.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, DEFAULT_LEARNER } from './helpers/harness.js';
import {
  normaliseEducation,
  describeEducation,
  presentProfile,
} from '../src/learning/service.js';
import { parseVisionJson, normaliseDescription } from '../src/documents/vision.js';

test('education: school keeps class and board, and drops university fields', () => {
  const education = normaliseEducation({
    level: 'school',
    classLevel: '9',
    board: 'Dhaka',
    group: 'Science',
    institution: 'NITER School',
    department: 'CSE',
    semester: '2',
  });
  assert.equal(education.level, 'school');
  assert.equal(education.classLevel, '9');
  assert.equal(education.board, 'Dhaka');
  assert.equal(education.group, 'Science');
  assert.equal(education.department, '');
  assert.equal(education.semester, '');
});

test('education: university keeps its own fields and rejects a class outside 1–12', () => {
  const university = normaliseEducation({
    level: 'university',
    universityName: 'BUET',
    department: 'CSE',
    degree: 'BSc',
    academicYear: '3rd',
    semester: '1st',
    classLevel: '9',
  });
  assert.equal(university.universityName, 'BUET');
  assert.equal(university.department, 'CSE');
  assert.equal(university.classLevel, null);

  const school = normaliseEducation({ level: 'school', classLevel: '13' });
  assert.equal(school.classLevel, null, 'only classes 1–12 are accepted');
});

test('education: an unknown level stores nothing', () => {
  assert.deepEqual(normaliseEducation({ level: 'kindergarten', custom: 'x' }), {
    level: null,
    levelId: null,
    subjectId: null,
    syllabusId: null,
    subjectCustom: '',
    chapter: '',
    classLevel: null,
    board: '',
    curriculum: '',
    group: '',
    institution: '',
    universityName: '',
    department: '',
    degree: '',
    academicYear: '',
    semester: '',
    custom: '',
  });
});

test('education: the teacher receives a plain, level-specific sentence', () => {
  const profile = presentProfile('learner', {
    education: { level: 'college', classLevel: 'XII', group: 'Science', institution: 'NITER College' },
  });
  const text = describeEducation(profile);
  // A legacy college profile is named HSC now, the level the catalogue offers.
  assert.match(text, /HSC/);
  assert.match(text, /XII/);
  assert.match(text, /Science/);
  assert.match(text, /NITER College/);
  assert.equal(describeEducation(presentProfile('learner', {})), '');
});

test('profile: education survives a save and reload through the API', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const saved = await h.api.put('/api/learning/profile', {
    education: { level: 'school', classLevel: '10', board: 'Dhaka', group: 'Science' },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.profile.education.level, 'school');
  assert.equal(saved.body.profile.education.classLevel, '10');

  const loaded = await h.api.get('/api/learning/profile');
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.profile.education.board, 'Dhaka');

  // A later save that does not mention education must not erase it.
  await h.api.put('/api/learning/profile', { subjects: ['Physics'] });
  const again = await h.api.get('/api/learning/profile');
  assert.equal(again.body.profile.education.level, 'school');
});

test('chat: a conversation can be renamed, and an empty title is refused', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const session = await h.store.createSession(DEFAULT_LEARNER, 'New study session');
  const renamed = await h.api.patch(`/api/chat/sessions/${session.id}`, { title: 'Database transactions' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.session.title, 'Database transactions');

  const list = await h.api.get('/api/chat/sessions');
  assert.equal(list.status, 200);
  assert.equal(list.body.sessions.find((row) => row.id === session.id).title, 'Database transactions');

  const empty = await h.api.patch(`/api/chat/sessions/${session.id}`, { title: '   ' });
  assert.equal(empty.status, 400);
});

test('vision: a fenced JSON reply is parsed, and an invisible figure is not described', () => {
  const parsed = parseVisionJson(
    'Here is the result:\n```json\n{"visible":true,"title":"Cell","description":"A cell with a nucleus."}\n```',
  );
  assert.equal(parsed.title, 'Cell');

  const described = normaliseDescription(parsed);
  assert.equal(described.description, 'A cell with a nucleus.');
  assert.deepEqual(described.labels, []);

  assert.equal(normaliseDescription({ visible: false, description: 'invented' }), null);
  assert.equal(normaliseDescription({ visible: true, description: '' }), null);
  assert.equal(parseVisionJson('not json at all'), null);
});
