/**
 * Personalised learning: profile, revision topics and analytics.
 *
 * Everything derived here comes from data the learner actually created:
 * quiz attempts, flashcard ratings and the topics they marked. The service does
 * not estimate ability. A topic is called "mastered" only when the practice
 * record meets the published rule in dna/service.js, and even then the label is
 * a practice record, not a guarantee.
 */
import crypto from 'node:crypto';
import { effectiveSchedule } from '../flashcards/service.js';
import {
  isLevelId,
  levelById,
  levelIdFromLegacy,
  classNumberForLevel,
  isSubjectForLevel,
  isSyllabusForLevel,
  levelLabel,
  subjectLabel,
  syllabusLabel,
} from '../curriculum/catalogue.js';

export const PROFILE_LIMITS = {
  subjects: 12,
  goalsChars: 600,
  minutesPerDay: { min: 10, max: 240 },
  daysPerWeek: { min: 1, max: 7 },
  focusTopics: 25,
  topicChars: 120,
};

export const LANGUAGE_VALUES = new Set(['auto', 'en', 'bn']);

export const EDUCATION_LEVELS = new Set(['school', 'college', 'university', 'other']);
export const SCHOOL_CLASSES = new Set(Array.from({ length: 12 }, (_, i) => String(i + 1)));

export const EMPTY_EDUCATION = {
  level: null,
  // Stable curriculum ids: class-1 … class-12, hsc, university.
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
};

export const EMPTY_PROFILE = {
  subjects: [],
  goals: '',
  examDate: null,
  minutesPerDay: 40,
  daysPerWeek: 5,
  language: 'auto',
  education: EMPTY_EDUCATION,
  focusTopics: [],
};

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Keep only the fields that belong to the chosen level, so switching from
 * University to School cannot leave a stale department in the profile.
 * Unknown levels are rejected (null), never stored.
 *
 * The class comes from the curriculum level id when it is present. Education
 * saved before Phase 4 has a stage and a class number only, so that older shape
 * is turned into the same level id rather than kept as a second source of
 * truth.
 */
export function normaliseEducation(raw) {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_EDUCATION };
  const levelId = isLevelId(raw.levelId) ? String(raw.levelId) : levelIdFromLegacy(raw);
  const level = levelId
    ? levelById(levelId)?.kind ?? null
    : EDUCATION_LEVELS.has(raw.level)
      ? raw.level
      : null;
  const text = (key, max = 120) => cleanText(raw[key], max);
  const base = { ...EMPTY_EDUCATION, level, levelId: levelId ?? null };
  // Subject and syllabus must belong to the chosen level, so a stale choice
  // from another level is dropped instead of silently kept.
  const subjectId =
    levelId && isSubjectForLevel(levelId, raw.subjectId) ? String(raw.subjectId) : null;
  const syllabusId =
    levelId && isSyllabusForLevel(levelId, raw.syllabusId) ? String(raw.syllabusId) : null;
  const curriculumFields = {
    subjectId,
    syllabusId,
    subjectCustom: subjectId === 'custom' ? text('subjectCustom', 80) : '',
    chapter: text('chapter', 120),
  };
  if (level === 'school') {
    return {
      ...base,
      ...curriculumFields,
      classLevel: classNumberForLevel(levelId) ?? (SCHOOL_CLASSES.has(String(raw.classLevel ?? '')) ? String(raw.classLevel) : null),
      board: text('board', 80),
      curriculum: text('curriculum', 80),
      group: text('group', 60),
      institution: text('institution'),
    };
  }
  if (level === 'college') {
    return {
      ...base,
      ...curriculumFields,
      classLevel: text('classLevel', 20),
      board: text('board', 80),
      curriculum: text('curriculum', 80),
      group: text('group', 60),
      institution: text('institution'),
    };
  }
  if (level === 'university') {
    return {
      ...base,
      ...curriculumFields,
      universityName: text('universityName'),
      department: text('department'),
      degree: text('degree', 80),
      academicYear: text('academicYear', 40),
      semester: text('semester', 40),
    };
  }
  if (level === 'other') return { ...base, ...curriculumFields, custom: text('custom', 240) };
  return { ...EMPTY_EDUCATION };
}

/**
 * Merge a partial education update with what is already saved.
 *
 * A field the request does not mention keeps its saved value. A field the
 * request sends — including an empty string — replaces it, so the Settings
 * form can still clear a value. Subject and syllabus are checked against the
 * new class by normaliseEducation, so a stale subject from another class is
 * dropped instead of kept. Clearing the class itself clears the record: an
 * education without a level has no valid subject, board or group.
 */
function mergeEducation(existing, patch) {
  const saved = existing && typeof existing === 'object' ? existing : {};
  const supplied = Object.fromEntries(
    Object.entries(patch ?? {}).filter(([, value]) => value !== undefined),
  );
  if (supplied.levelId !== undefined && !supplied.levelId && supplied.level === undefined) {
    return { ...EMPTY_EDUCATION };
  }
  const merged = { ...saved, ...supplied };
  // classLevel is derived from levelId for school classes. Keeping the old one
  // would label an HSC profile with the class number of its previous level.
  if (supplied.levelId !== undefined && supplied.levelId !== saved.levelId) {
    delete merged.classLevel;
  }
  return normaliseEducation(merged);
}

/**
 * The chosen class, subject and syllabus as short labels.
 *
 * Used by the pages that show the selection and by the summary route, so the
 * class is named in one way everywhere. Empty strings mean "not selected".
 */
export function educationSummary(profile) {
  const education = profile?.education ?? {};
  const levelId = education.levelId ?? null;
  return {
    levelId,
    levelLabel: levelLabel(levelId),
    subjectLabel: levelId ? subjectLabel(levelId, education.subjectId, education.subjectCustom) : '',
    syllabusLabel: levelId ? syllabusLabel(levelId, education.syllabusId) : '',
    chapter: education.chapter ?? '',
  };
}

/** One deterministic sentence for the teacher prompt; empty when nothing is set. */
export function describeEducation(profile) {
  const education = profile?.education;
  if (!education?.level) return '';
  const parts = [];
  const chosen = educationSummary(profile);
  if (chosen.levelLabel) parts.push(chosen.levelLabel);
  if (chosen.subjectLabel) parts.push(`Subject: ${chosen.subjectLabel}`);
  if (chosen.syllabusLabel) parts.push(`Syllabus: ${chosen.syllabusLabel}`);
  if (chosen.chapter) parts.push(`Chapter or topic: ${chosen.chapter}`);
  if (education.level === 'school') {
    if (!chosen.levelLabel) parts.push(education.classLevel ? `Class ${education.classLevel}` : 'School');
    if (education.group) parts.push(education.group);
    if (education.curriculum) parts.push(`Curriculum: ${education.curriculum}`);
    if (education.board) parts.push(`Board: ${education.board}`);
    if (education.institution) parts.push(`Institution: ${education.institution}`);
  } else if (education.level === 'college') {
    if (!chosen.levelLabel) parts.push('College');
    if (education.classLevel) parts.push(education.classLevel);
    if (education.group) parts.push(education.group);
    if (education.curriculum) parts.push(`Curriculum: ${education.curriculum}`);
    if (education.institution) parts.push(`Institution: ${education.institution}`);
  } else if (education.level === 'university') {
    if (!chosen.levelLabel) parts.push(education.degree || 'University');
    if (education.universityName) parts.push(education.universityName);
    if (education.department) parts.push(`Department of ${education.department}`);
    if (education.academicYear) parts.push(`Year ${education.academicYear}`);
    if (education.semester) parts.push(`Semester ${education.semester}`);
  } else if (education.custom) {
    parts.push(education.custom);
  }
  return parts.length > 0 ? `The student studies at this level: ${parts.join(', ')}.` : '';
}

/** A stored profile, or the defaults, with the focus list always present. */
export function presentProfile(learnerId, stored) {
  if (!stored) {
    return {
      learnerId,
      ...EMPTY_PROFILE,
      educationSummary: educationSummary(EMPTY_PROFILE),
      hasProfile: false,
      updatedAt: null,
    };
  }
  const education = normaliseEducation(stored.education);
  return {
    learnerId,
    subjects: Array.isArray(stored.subjects) ? stored.subjects : [],
    goals: stored.goals ?? '',
    examDate: stored.examDate ?? null,
    minutesPerDay: stored.minutesPerDay ?? EMPTY_PROFILE.minutesPerDay,
    daysPerWeek: stored.daysPerWeek ?? EMPTY_PROFILE.daysPerWeek,
    language: LANGUAGE_VALUES.has(stored.language) ? stored.language : 'auto',
    education,
    // Readable labels for the pages that show the choice, computed once here.
    educationSummary: educationSummary({ education }),
    focusTopics: Array.isArray(stored.focusTopics) ? stored.focusTopics : [],
    hasProfile: true,
    updatedAt: stored.updatedAt ?? null,
  };
}

const keyOf = (label) => cleanText(label, 240).toLowerCase();

function addSourcesTo(map, concept) {
  for (const doc of concept.documents ?? []) {
    if (!doc.materialId) continue;
    map.set(doc.materialId, {
      materialId: doc.materialId,
      documentName: doc.documentName,
      pages: doc.pages ?? [],
    });
  }
}

function quizHref({ topic, style, materialIds }) {
  const params = new URLSearchParams({ topic, style });
  if (materialIds.length > 0) params.set('materials', materialIds.join(','));
  return `/quiz?${params.toString()}`;
}

export function createLearningService({ store, dnaService, flashcardService }) {
  async function profile(learnerId) {
    return presentProfile(learnerId, await store.getLearningProfile(learnerId));
  }

  /**
   * Save preferences only. Focus topics are managed by their own action so a
   * profile form save can never silently erase a topic marked for revision.
   */
  async function saveProfile({ learnerId, input }) {
    const existing = (await store.getLearningProfile(learnerId)) ?? null;
    const now = new Date().toISOString();
    // A key that is absent keeps the saved value. An explicit value (including
    // an empty list or string) replaces it, so the form can still clear a field.
    const resolvedSubjects = input.subjects === undefined ? existing?.subjects ?? [] : input.subjects;
    const subjects = [...new Set(resolvedSubjects.map((subject) => cleanText(subject, 40)).filter(Boolean))]
      .slice(0, PROFILE_LIMITS.subjects);
    const resolvedLanguage =
      input.language === undefined
        ? LANGUAGE_VALUES.has(existing?.language)
          ? existing.language
          : 'auto'
        : LANGUAGE_VALUES.has(input.language)
          ? input.language
          : 'auto';
    const saved = {
      id: existing?.id ?? crypto.randomUUID(),
      learnerId,
      subjects,
      goals: cleanText(
        input.goals === undefined ? existing?.goals ?? '' : input.goals,
        PROFILE_LIMITS.goalsChars,
      ),
      examDate: input.examDate === undefined ? existing?.examDate ?? null : input.examDate,
      minutesPerDay: input.minutesPerDay ?? existing?.minutesPerDay ?? EMPTY_PROFILE.minutesPerDay,
      daysPerWeek: input.daysPerWeek ?? existing?.daysPerWeek ?? EMPTY_PROFILE.daysPerWeek,
      language: resolvedLanguage,
      // Only replace education when the request actually carries it, so a form
      // that edits unrelated preferences cannot erase a saved level.
      education:
        input.education === undefined
          ? normaliseEducation(existing?.education)
          : mergeEducation(existing?.education, input.education),
      focusTopics: existing?.focusTopics ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveLearningProfile(saved);
    return presentProfile(learnerId, saved);
  }

  async function setFocus({ learnerId, topic, add }) {
    const label = cleanText(topic, PROFILE_LIMITS.topicChars);
    if (label.length < 2) {
      return { ok: false, code: 'invalid_topic', message: 'Choose a topic with at least two characters.' };
    }
    const existing = await store.getLearningProfile(learnerId);
    const current = presentProfile(learnerId, existing);
    const key = keyOf(label);
    let focusTopics = current.focusTopics.filter((entry) => keyOf(entry.topic) !== key);
    if (add) {
      if (focusTopics.length >= PROFILE_LIMITS.focusTopics) {
        return {
          ok: false,
          code: 'too_many_topics',
          message: `You can mark up to ${PROFILE_LIMITS.focusTopics} topics for revision. Remove one first.`,
        };
      }
      focusTopics = [...focusTopics, { topic: label, addedAt: new Date().toISOString() }];
    }
    const saved = {
      id: existing?.id ?? crypto.randomUUID(),
      learnerId,
      ...EMPTY_PROFILE,
      ...current,
      focusTopics,
      hasProfile: undefined,
      updatedAt: new Date().toISOString(),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    delete saved.hasProfile;
    await store.saveLearningProfile(saved);
    return { ok: true, profile: presentProfile(learnerId, saved), action: add ? 'added' : 'removed', topic: label };
  }

  /**
   * Topic-level revision view. Due dates are card schedules; mastery states are
   * DNA evidence. The two are shown side by side, never merged into a score.
   */
  async function revision(learnerId) {
    const [dna, storedProfile, decks, due] = await Promise.all([
      dnaService.profile(learnerId),
      store.getLearningProfile(learnerId),
      store.listDecks(learnerId, { limit: 500 }),
      flashcardService ? flashcardService.due({ learnerId, summary: true }).catch(() => null) : null,
    ]);
    const learningProfile = presentProfile(learnerId, storedProfile);
    const focusByKey = new Map(learningProfile.focusTopics.map((entry) => [keyOf(entry.topic), entry]));
    const now = Date.now();
    const topics = new Map();

    const ensure = (label) => {
      const key = keyOf(label);
      if (!key) return null;
      if (!topics.has(key)) {
        topics.set(key, {
          key,
          topic: cleanText(label, 120),
          sources: new Map(),
          quiz: { answered: 0, correct: 0, accuracy: null },
          flashcards: { ratings: 0, dueCards: 0, newCards: 0, upcoming: 0, nextDueAt: null, decks: 0 },
          lastPractisedAt: null,
          mastery: { state: 'insufficient', label: 'Not enough evidence', reason: null },
          focus: null,
        });
      }
      return topics.get(key);
    };

    for (const concept of dna.concepts ?? []) {
      const entry = ensure(concept.concept);
      if (!entry) continue;
      entry.quiz = concept.quiz;
      entry.flashcards.ratings = concept.flashcards.ratings;
      entry.mastery = concept.mastery;
      entry.lastPractisedAt = [concept.quiz.lastPractisedAt, concept.flashcards.lastPractisedAt]
        .filter(Boolean)
        .sort()
        .pop() ?? null;
      addSourcesTo(entry.sources, concept);
    }

    for (const deck of decks) {
      const label = cleanText(deck.topic || deck.title, 120);
      const entry = ensure(label);
      if (!entry) continue;
      entry.flashcards.decks += 1;
      for (const card of deck.cards ?? []) {
        const schedule = effectiveSchedule(card, now);
        if (!card.stats?.reviews) {
          entry.flashcards.newCards += 1;
          continue;
        }
        if (schedule.dueAt && Date.parse(schedule.dueAt) <= now) entry.flashcards.dueCards += 1;
        else if (schedule.dueAt) entry.flashcards.upcoming += 1;
        if (schedule.dueAt && (!entry.flashcards.nextDueAt || schedule.dueAt < entry.flashcards.nextDueAt)) {
          entry.flashcards.nextDueAt = schedule.dueAt;
        }
      }
      if (deck.lastReviewedAt) {
        entry.lastPractisedAt =
          [entry.lastPractisedAt, deck.lastReviewedAt].filter(Boolean).sort().pop() ?? null;
      }
    }

    for (const focus of learningProfile.focusTopics) {
      const entry = ensure(focus.topic);
      if (entry) entry.focus = focus;
    }

    const list = [...topics.values()].map((entry) => {
      const state =
        entry.flashcards.dueCards > 0
          ? 'due'
          : entry.mastery.state === 'insufficient' && entry.quiz.answered === 0 && entry.flashcards.ratings === 0
            ? 'not_started'
            : entry.mastery.state;
      const rank = { due: 0, needs_revision: 1, developing: 2, not_started: 3, insufficient: 3, mastered: 4 };
      const materialIds = [...entry.sources.keys()];
      const reasons = [];
      if (entry.mastery.reason) reasons.push(entry.mastery.reason);
      if (entry.flashcards.dueCards > 0) {
        reasons.push(`${entry.flashcards.dueCards} card(s) are due now from your own ratings.`);
      }
      if (entry.flashcards.newCards > 0) {
        reasons.push(`${entry.flashcards.newCards} card(s) have never been rated.`);
      }
      if (entry.focus) reasons.push(`You marked this topic for extra revision on ${entry.focus.addedAt.slice(0, 10)}.`);
      return {
        topic: entry.topic,
        state,
        label:
          state === 'due'
            ? 'Cards due'
            : state === 'not_started'
              ? 'Not practised yet'
              : entry.mastery.label,
        reason: reasons.join(' ') || 'No practice is recorded for this topic yet.',
        focus: Boolean(entry.focus),
        focusedAt: entry.focus?.addedAt ?? null,
        mastery: entry.mastery,
        quiz: entry.quiz,
        flashcards: entry.flashcards,
        lastPractisedAt: entry.lastPractisedAt,
        sources: [...entry.sources.values()],
        action:
          entry.flashcards.dueCards > 0
            ? { label: 'Review due cards', href: '/review' }
            : { label: 'Practise this topic', href: quizHref({ topic: entry.topic, style: 'recall', materialIds }) },
        _rank: rank[state] ?? 3,
      };
    });

    list.sort((a, b) => a._rank - b._rank || String(b.lastPractisedAt ?? '').localeCompare(String(a.lastPractisedAt ?? '')));
    for (const entry of list) delete entry._rank;

    const counts = {
      dueCards: due?.counts?.due ?? 0,
      newCards: due?.counts?.newCards ?? 0,
      dueTopics: list.filter((entry) => entry.state === 'due').length,
      needsRevision: list.filter((entry) => entry.state === 'needs_revision').length,
      mastered: list.filter((entry) => entry.state === 'mastered').length,
      developing: list.filter((entry) => entry.state === 'developing').length,
      notStarted: list.filter((entry) => entry.state === 'not_started' || entry.state === 'insufficient').length,
      focusTopics: list.filter((entry) => entry.focus).length,
      totalTopics: list.length,
    };

    return {
      learnerId,
      generatedAt: new Date().toISOString(),
      profile: learningProfile,
      counts,
      topics: list,
      hasEnoughData: Boolean(dna.hasEnoughData),
      masteryRule: dna.masteryRule,
      scheduleNote:
        'Due dates come only from your own flashcard ratings (Again 10 min; Hard, Good and Easy grow the last interval, capped at 120 days). Quiz evidence and mastery labels never move a due date.',
      disclaimer:
        'Revision order combines card due dates, quiz evidence and topics you marked. "Mastered" means the recorded practice meets the published rule; it is not a guarantee of knowledge.',
    };
  }

  /** Quiz performance (verified) and mastery evidence (estimated from practice). */
  async function analytics(learnerId) {
    const [dna, rev, storedProfile] = await Promise.all([
      dnaService.profile(learnerId),
      revision(learnerId),
      store.getLearningProfile(learnerId),
    ]);
    const repeated = (dna.concepts ?? [])
      .flatMap((concept) =>
        (concept.mistakes ?? [])
          .filter((mistake) => mistake.repeated)
          .map((mistake) => ({ topic: concept.concept, ...mistake })),
      )
      .sort((a, b) => b.wrong - a.wrong)
      .slice(0, 8);
    return {
      learnerId,
      generatedAt: new Date().toISOString(),
      hasEnoughData: Boolean(dna.hasEnoughData),
      learningProfile: presentProfile(learnerId, storedProfile),
      verified: {
        // Only quiz answers have known correctness. This is the one accuracy
        // figure the product is allowed to call "quiz performance".
        questionsAnswered: dna.totals.questionsAnswered,
        questionsCorrect: dna.totals.questionsCorrect,
        accuracy: dna.totals.overallAccuracy,
        quizzesAttempted: dna.totals.quizzesAttempted,
        label: 'Verified quiz performance',
      },
      mastery: {
        // Derived from practice evidence, not a verified test of knowledge.
        definition: dna.masteryMeaning,
        rule: dna.masteryRule,
        counts: {
          mastered: rev.counts.mastered,
          needsRevision: rev.counts.needsRevision,
          developing: rev.counts.developing,
          notStarted: rev.counts.notStarted,
        },
      },
      revision: rev.counts,
      repeatedMistakes: repeated,
      topics: rev.topics,
      disclaimer:
        'Quiz accuracy is exact-answer performance on questions you submitted. Mastery states are evidence-based estimates from recorded practice, not verified knowledge, grades, or ability.',
    };
  }

  return { profile, saveProfile, setFocus, revision, analytics };
}

export default createLearningService;
