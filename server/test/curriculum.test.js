import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS,
  curriculumCatalogue,
  levelById,
  isLevelId,
  subjectsForLevel,
  syllabusesForLevel,
  isSubjectForLevel,
  isSyllabusForLevel,
  classNumberForLevel,
  levelIdFromLegacy,
  defaultSummaryLength,
  defaultQuizDifficulty,
} from '../src/curriculum/catalogue.js';
import { normaliseEducation, educationSummary, describeEducation } from '../src/learning/service.js';

test('catalogue: every school class 1-12, HSC and University has a stable id', () => {
  const ids = LEVELS.map((level) => level.id);
  for (let n = 1; n <= 12; n += 1) assert.ok(ids.includes(`class-${n}`), `class-${n}`);
  assert.ok(ids.includes('hsc'));
  assert.ok(ids.includes('university'));
  assert.equal(new Set(ids).size, ids.length, 'ids must be unique');
  for (const id of ids) {
    assert.ok(isLevelId(id));
    assert.equal(levelById(id).id, id);
  }
});

test('catalogue: subjects and syllabuses belong to the level they are offered for', () => {
  assert.ok(subjectsForLevel('class-5').some((s) => s.id === 'science'));
  assert.ok(subjectsForLevel('class-10').some((s) => s.id === 'accounting'));
  assert.ok(subjectsForLevel('hsc').some((s) => s.id === 'physics'));
  assert.equal(subjectsForLevel('university').length, 0, 'university subject is typed');

  assert.ok(isSubjectForLevel('class-8', 'mathematics'));
  assert.equal(isSubjectForLevel('class-8', 'physics'), false, 'physics is not a Class 8 subject');
  assert.ok(isSubjectForLevel('university', 'custom'));

  assert.ok(syllabusesForLevel('class-10').some((s) => s.id === 'nctb'));
  assert.ok(isSyllabusForLevel('hsc', 'hsc-board'));
  assert.equal(isSyllabusForLevel('class-10', 'hsc-board'), false);
});

test('catalogue: legacy profiles become the same level ids', () => {
  assert.equal(levelIdFromLegacy({ level: 'school', classLevel: '8' }), 'class-8');
  assert.equal(levelIdFromLegacy({ level: 'college', classLevel: 'HSC' }), 'hsc');
  assert.equal(levelIdFromLegacy({ level: 'university' }), 'university');
  assert.equal(levelIdFromLegacy({ level: 'other' }), null);
  assert.equal(classNumberForLevel('class-10'), '10');
  assert.equal(classNumberForLevel('hsc'), null);
});

test('catalogue: class changes the summary detail and the quiz difficulty', () => {
  assert.equal(defaultSummaryLength('class-5'), 'brief');
  assert.equal(defaultSummaryLength('class-8'), 'standard');
  assert.equal(defaultSummaryLength('class-10'), 'standard');
  assert.equal(defaultSummaryLength('hsc'), 'detailed');
  assert.equal(defaultSummaryLength('university'), 'detailed');
  assert.equal(defaultSummaryLength(null), 'standard');

  assert.equal(defaultQuizDifficulty('class-5'), 'foundation');
  assert.equal(defaultQuizDifficulty('class-8'), 'foundation');
  assert.equal(defaultQuizDifficulty('class-10'), 'standard');
  assert.equal(defaultQuizDifficulty('hsc'), 'challenge');
  assert.equal(defaultQuizDifficulty('university'), 'challenge');
  assert.equal(defaultQuizDifficulty(null), null);
});

test('catalogue: the client gets every list in one payload', () => {
  const data = curriculumCatalogue();
  assert.equal(data.levels.length, LEVELS.length);
  assert.ok(data.subjects['class-5'].length > 0);
  assert.ok(data.syllabuses['hsc'].length > 0);
  assert.ok(Array.isArray(data.notes) && data.notes.length > 0);
});

test('education: a Class 8 profile keeps its subject and syllabus', () => {
  const education = normaliseEducation({
    levelId: 'class-8',
    subjectId: 'science',
    syllabusId: 'nctb',
    chapter: '  Cell division ',
  });
  assert.equal(education.level, 'school');
  assert.equal(education.levelId, 'class-8');
  assert.equal(education.classLevel, '8');
  assert.equal(education.subjectId, 'science');
  assert.equal(education.syllabusId, 'nctb');
  assert.equal(education.chapter, 'Cell division');

  const profile = { education };
  const summary = educationSummary(profile);
  assert.equal(summary.levelLabel, 'Class 8');
  assert.equal(summary.subjectLabel, 'Science');
  assert.equal(summary.syllabusLabel, 'NCTB national curriculum');
  assert.match(describeEducation(profile), /Class 8/);
});

test('education: a subject from another class is dropped, not guessed', () => {
  const education = normaliseEducation({
    levelId: 'class-5',
    subjectId: 'physics',
    syllabusId: 'hsc-board',
  });
  assert.equal(education.subjectId, null);
  assert.equal(education.syllabusId, null);
});

test('education: HSC and University keep their own fields', () => {
  const hsc = normaliseEducation({ levelId: 'hsc', subjectId: 'physics', syllabusId: 'hsc-board', group: 'Science' });
  assert.equal(hsc.level, 'college');
  assert.equal(hsc.group, 'Science');

  const uni = normaliseEducation({
    levelId: 'university',
    subjectId: 'custom',
    subjectCustom: '  Computer Science ',
    syllabusId: 'university-course',
    degree: 'BSc',
  });
  assert.equal(uni.level, 'university');
  assert.equal(uni.subjectCustom, 'Computer Science');
  assert.equal(educationSummary({ education: uni }).subjectLabel, 'Computer Science');
  assert.match(describeEducation({ education: uni }), /University/);
});

test('education: an old saved profile is upgraded without losing its class', () => {
  const education = normaliseEducation({
    level: 'school',
    classLevel: '10',
    group: 'Science',
    institution: 'City School',
  });
  assert.equal(education.levelId, 'class-10');
  assert.equal(education.classLevel, '10');
  assert.equal(education.institution, 'City School');
});
