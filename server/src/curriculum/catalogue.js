/**
 * Curriculum catalogue: the class, subject and syllabus names the app offers.
 *
 * This is a label list, not syllabus content. It says which subjects a class
 * normally studies and which syllabus name applies, so the app can talk about
 * the student's level. It never stores chapters, topics or exam questions: the
 * chapter field is free text typed by the student, and the AI is told not to
 * claim a syllabus contains something unless the student's own material shows
 * it. Edit this file to match a deployment; ids must stay stable because they
 * are saved on profiles and materials.
 */

/** Class ids that belong to one subject/syllabus list. */
const SCHOOL_CLASSES = Array.from({ length: 12 }, (_, index) => index + 1);

export const LEVELS = [
  ...SCHOOL_CLASSES.map((number) => ({
    id: `class-${number}`,
    label: `Class ${number}`,
    stage: number <= 5 ? 'primary' : number <= 8 ? 'middle' : number <= 10 ? 'secondary' : 'higher',
    kind: 'school',
  })),
  { id: 'hsc', label: 'HSC', stage: 'hsc', kind: 'college' },
  { id: 'university', label: 'University', stage: 'university', kind: 'university' },
];

export const STAGE_LABELS = {
  primary: 'Primary (Class 1–5)',
  middle: 'Middle school (Class 6–8)',
  secondary: 'Secondary (Class 9–10)',
  higher: 'Higher secondary (Class 11–12)',
  hsc: 'HSC',
  university: 'University',
};

const PRIMARY_SUBJECTS = [
  { id: 'bangla', label: 'Bangla' },
  { id: 'english', label: 'English' },
  { id: 'mathematics', label: 'Mathematics' },
  { id: 'science', label: 'Science' },
  { id: 'bgs', label: 'Bangladesh and Global Studies' },
  { id: 'religion', label: 'Religion and Moral Education' },
  { id: 'ict', label: 'Information and Communication Technology' },
];

const MIDDLE_SUBJECTS = [...PRIMARY_SUBJECTS, { id: 'arts-crafts', label: 'Arts and Crafts' }];

const SECONDARY_SUBJECTS = [
  { id: 'bangla', label: 'Bangla' },
  { id: 'english', label: 'English' },
  { id: 'mathematics', label: 'Mathematics' },
  { id: 'science', label: 'Science' },
  { id: 'ict', label: 'Information and Communication Technology' },
  { id: 'bgs', label: 'Bangladesh and Global Studies' },
  { id: 'business-studies', label: 'Business Studies' },
  { id: 'accounting', label: 'Accounting' },
  { id: 'agriculture', label: 'Agriculture Studies' },
  { id: 'home-science', label: 'Home Science' },
];

const HIGHER_SUBJECTS = [
  { id: 'bangla', label: 'Bangla' },
  { id: 'english', label: 'English' },
  { id: 'ict', label: 'Information and Communication Technology' },
  { id: 'physics', label: 'Physics' },
  { id: 'chemistry', label: 'Chemistry' },
  { id: 'biology', label: 'Biology' },
  { id: 'higher-math', label: 'Higher Mathematics' },
  { id: 'accounting', label: 'Accounting' },
  { id: 'business-organization', label: 'Business Organization and Management' },
  { id: 'economics', label: 'Economics' },
  { id: 'civics', label: 'Civics and Good Governance' },
  { id: 'islamic-studies', label: 'Islamic Studies' },
  { id: 'logic', label: 'Logic' },
];

/** University subjects are the student's own course name, never a fixed list. */
const UNIVERSITY_SUBJECTS = [];

const SUBJECTS_BY_STAGE = {
  primary: PRIMARY_SUBJECTS,
  middle: MIDDLE_SUBJECTS,
  secondary: SECONDARY_SUBJECTS,
  higher: HIGHER_SUBJECTS,
  hsc: HIGHER_SUBJECTS,
  university: UNIVERSITY_SUBJECTS,
};

const SCHOOL_SYLLABUSES = [
  { id: 'nctb', label: 'NCTB national curriculum' },
  { id: 'nctb-english-version', label: 'NCTB English version' },
  { id: 'madrasah', label: 'Madrasah curriculum' },
  { id: 'technical', label: 'Technical and vocational' },
];

const HSC_SYLLABUSES = [
  { id: 'hsc-board', label: 'HSC board syllabus' },
  { id: 'hsc-madrasah', label: 'HSC madrasah syllabus' },
  { id: 'hsc-technical', label: 'HSC technical syllabus' },
];

const UNIVERSITY_SYLLABUSES = [{ id: 'university-course', label: 'My university course' }];

const SYLLABUSES_BY_STAGE = {
  primary: SCHOOL_SYLLABUSES,
  middle: SCHOOL_SYLLABUSES,
  secondary: SCHOOL_SYLLABUSES,
  higher: HSC_SYLLABUSES,
  hsc: HSC_SYLLABUSES,
  university: UNIVERSITY_SYLLABUSES,
};

const LEVEL_BY_ID = new Map(LEVELS.map((level) => [level.id, level]));

export function levelById(id) {
  return LEVEL_BY_ID.get(String(id ?? '')) ?? null;
}

export function isLevelId(id) {
  return LEVEL_BY_ID.has(String(id ?? ''));
}

/** Subjects offered for a level; empty for University, whose subject is typed. */
export function subjectsForLevel(levelId) {
  const level = levelById(levelId);
  return level ? SUBJECTS_BY_STAGE[level.stage] ?? [] : [];
}

export function syllabusesForLevel(levelId) {
  const level = levelById(levelId);
  return level ? SYLLABUSES_BY_STAGE[level.stage] ?? [] : [];
}

export function isSubjectForLevel(levelId, subjectId) {
  if (subjectId === 'custom') return true;
  return subjectsForLevel(levelId).some((subject) => subject.id === subjectId);
}

export function isSyllabusForLevel(levelId, syllabusId) {
  return syllabusesForLevel(levelId).some((syllabus) => syllabus.id === syllabusId);
}

/** The class number for a school level, else null. */
export function classNumberForLevel(levelId) {
  const match = /^class-(\d{1,2})$/.exec(String(levelId ?? ''));
  if (!match) return null;
  const number = Number(match[1]);
  return number >= 1 && number <= 12 ? String(number) : null;
}

/** Old profiles stored a stage and a class; turn that into a stable level id. */
export function levelIdFromLegacy({ level, classLevel } = {}) {
  if (level === 'school') {
    const number = Number(classLevel);
    if (Number.isInteger(number) && number >= 1 && number <= 12) return `class-${number}`;
    return null;
  }
  if (level === 'college') return 'hsc';
  if (level === 'university') return 'university';
  return null;
}

/**
 * How much detail a level gets. Used for the summary default and for quiz
 * difficulty, so one function decides it instead of two pages disagreeing.
 */
export function studyDepth(levelId) {
  const level = levelById(levelId);
  if (!level) return 'standard';
  if (level.stage === 'primary') return 'brief';
  if (level.stage === 'middle') return 'standard';
  if (level.stage === 'secondary') return 'standard';
  return 'detailed';
}

export function defaultSummaryLength(levelId) {
  const depth = studyDepth(levelId);
  return depth === 'brief' ? 'brief' : depth === 'detailed' ? 'detailed' : 'standard';
}

/** Difficulty the quiz starts with for a level; an explicit choice still wins. */
export function defaultQuizDifficulty(levelId) {
  const level = levelById(levelId);
  if (!level) return null;
  if (level.stage === 'primary' || level.stage === 'middle') return 'foundation';
  if (level.stage === 'secondary') return 'standard';
  return 'challenge';
}

/** The whole catalogue, for the client to build its selects. */
export function curriculumCatalogue() {
  const subjects = {};
  const syllabuses = {};
  for (const level of LEVELS) {
    subjects[level.id] = subjectsForLevel(level.id);
    syllabuses[level.id] = syllabusesForLevel(level.id);
  }
  return {
    levels: LEVELS,
    stageLabels: STAGE_LABELS,
    subjects,
    syllabuses,
    notes: [
      'This list is a guide for selecting a class and subject. The app does not store official syllabus content.',
      'Chapter or topic is typed by the student and is optional.',
      'University subjects are the student\'s own course name.',
    ],
  };
}

export function levelLabel(levelId) {
  return levelById(levelId)?.label ?? '';
}

export function subjectLabel(levelId, subjectId, subjectCustom = '') {
  if (subjectId === 'custom') return String(subjectCustom ?? '').trim();
  return subjectsForLevel(levelId).find((subject) => subject.id === subjectId)?.label ?? '';
}

export function syllabusLabel(levelId, syllabusId) {
  return syllabusesForLevel(levelId).find((syllabus) => syllabus.id === syllabusId)?.label ?? '';
}

export default {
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
  studyDepth,
  defaultSummaryLength,
  defaultQuizDifficulty,
  levelLabel,
  subjectLabel,
  syllabusLabel,
};
