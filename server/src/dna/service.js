/**
 * Learning DNA — an evidence profile of what this learner has actually done.
 *
 * Everything here is a count of recorded activity: quiz questions answered,
 * how many were correct, and the flashcards the learner rated themselves. No
 * concept is ever labelled "mastered", no ability is estimated, and no learning
 * gain is claimed — the profile reports what was recorded, and says so.
 *
 * Two rules keep it honest:
 *
 *  1. Accuracy comes only from quiz attempts, where correctness is known.
 *     Flashcard ratings are self-assessment: they are reported as ratings,
 *     never converted into an accuracy figure.
 *  2. Where there is too little evidence to point anywhere, the concept says
 *     "not enough practice data yet" rather than guessing from one data point.
 *
 * Every query is scoped to the learner id the request was made with, so two
 * study profiles on the same machine never see each other's evidence.
 */
import { GENERAL_TOPIC, topicLabelFor } from '../quiz/topics.js';

/** The literal phrase the UI mirrors, so "thin evidence" reads the same everywhere. */
export const INSUFFICIENT_DATA = 'not enough practice data yet';

/**
 * A concept needs at least this much evidence of one kind before the profile
 * will say anything about it. One answered question is an anecdote, not a
 * signal; one self-rated card even less so.
 */
const MIN_QUIZ_ANSWERS_FOR_SIGNAL = 2;
const MIN_RATINGS_FOR_SIGNAL = 2;

/**
 * The same ceiling the revision queue uses: below this accuracy (on at least
 * two answered questions) the evidence is worth acting on. A perfect score is
 * never presented as a weak area.
 */
const PRACTICE_ACCURACY_THRESHOLD = 80;

/** Self-ratings of "Again"/"Hard" at or above this share suggest another pass. */
const WEAK_RATING_SHARE = 0.5;

/**
 * "Mastered" needs enough evidence to mean something: several answered
 * questions, more than one quiz, high accuracy, and no strong signal from the
 * learner's own ratings. Even then it describes a practice record only.
 */
export const MASTERY_RULE = {
  minAnswers: 6,
  minQuizzes: 2,
  accuracy: 90,
  maxWeakRatingShare: 0.4,
  revisionAccuracy: PRACTICE_ACCURACY_THRESHOLD,
  minAnswersForSignal: MIN_QUIZ_ANSWERS_FOR_SIGNAL,
};

const GRADES = ['again', 'hard', 'good', 'easy'];

const percent = (correct, total) => (total > 0 ? Math.round((correct / total) * 100) : null);

const plural = (count, singular, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`;

function laterOf(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Concepts are merged on a normalised label, so casing/spacing never splits one. */
/**
 * Display label for a recorded topic. Quiz topics are section headings, which
 * arrive as raw markdown ("# Database transactions"); the hash is punctuation
 * from the source, not part of the concept's name.
 */
function conceptLabel(label) {
  return String(label ?? '')
    .replace(/^#{1,6}\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function conceptKey(label) {
  return conceptLabel(label).toLowerCase();
}

function addDocument(concept, source) {
  if (!source) return;
  const name = source.documentName ?? source.name ?? null;
  const materialId = source.materialId ?? null;
  if (!name && !materialId) return;
  const key = materialId || name;
  const existing = concept.documents.get(key) ?? {
    materialId,
    documentName: name ?? 'Your material',
    pages: new Set(),
  };
  if (Number.isFinite(Number(source.pageNumber)) && Number(source.pageNumber) > 0) {
    existing.pages.add(Number(source.pageNumber));
  }
  concept.documents.set(key, existing);
}

function ensureConcept(concepts, label) {
  const key = conceptKey(label);
  const existing = concepts.get(key);
  if (existing) return existing;
  const created = {
    concept: conceptLabel(label) || GENERAL_TOPIC,
    key,
    documents: new Map(),
    quiz: {
      questions: 0,
      answered: 0,
      correct: 0,
      skipped: 0,
      quizzes: new Set(),
      lastPractisedAt: null,
    },
    flashcards: {
      ratings: 0,
      reviewedCards: 0,
      grades: Object.fromEntries(GRADES.map((grade) => [grade, 0])),
      decks: new Set(),
      lastPractisedAt: null,
    },
    // Repeated misses, keyed by the question text the learner actually saw.
    mistakes: new Map(),
  };
  concepts.set(key, created);
  return created;
}

/**
 * One plain-words verdict per concept, driven only by the counts above.
 * `suggested` is null when the evidence is too thin to say either way.
 */
export function morePracticeFor({ quiz, flashcards }) {
  const answered = quiz.answered;
  const ratings = flashcards.ratings;
  const evidence = answered + ratings;

  if (evidence === 0) {
    return {
      state: 'not-enough-data',
      suggested: null,
      reason: `${INSUFFICIENT_DATA}: nothing has been recorded for this concept.`,
    };
  }

  if (answered < MIN_QUIZ_ANSWERS_FOR_SIGNAL && ratings < MIN_RATINGS_FOR_SIGNAL) {
    return {
      state: 'not-enough-data',
      suggested: null,
      reason: `${INSUFFICIENT_DATA}: ${plural(answered, 'quiz question')} answered and ${plural(
        ratings,
        'flashcard rating',
      )} recorded — too little to point anywhere.`,
    };
  }

  const accuracy = percent(quiz.correct, answered);
  if (answered >= MIN_QUIZ_ANSWERS_FOR_SIGNAL && accuracy < PRACTICE_ACCURACY_THRESHOLD) {
    return {
      state: 'suggested',
      suggested: true,
      reason: `You answered ${quiz.correct} of ${answered} questions correctly here (${accuracy}%). That is a real signal to come back to this concept.`,
    };
  }

  const weakRatings = flashcards.grades.again + flashcards.grades.hard;
  if (ratings >= MIN_RATINGS_FOR_SIGNAL && weakRatings / ratings >= WEAK_RATING_SHARE) {
    return {
      state: 'suggested',
      suggested: true,
      reason: `${weakRatings} of your ${ratings} flashcard ratings here were "Again" or "Hard". Your own ratings suggest another pass would help.`,
    };
  }

  if (answered >= MIN_QUIZ_ANSWERS_FOR_SIGNAL && accuracy !== null) {
    return {
      state: 'none-suggested',
      suggested: false,
      reason: `You answered ${quiz.correct} of ${answered} questions correctly (${accuracy}%). The recorded evidence does not currently point to extra practice — this is not a mastery claim.`,
    };
  }

  return {
    state: 'none-suggested',
    suggested: false,
    reason: `Your ${plural(ratings, 'flashcard rating')} here lean "Good" or "Easy". Nothing recorded points to extra practice — this is not a mastery claim.`,
  };
}

/**
 * Distinguish, from recorded practice only, a topic with a strong practice
 * record from one that needs revision. With too little evidence the state is
 * `insufficient` and no judgement is made.
 */
export function masteryFor({ quiz, flashcards }) {
  const answered = quiz.answered;
  const ratings = flashcards.ratings;
  const weakRatings = flashcards.grades.again + flashcards.grades.hard;
  const weakShare = ratings > 0 ? weakRatings / ratings : 0;
  const accuracy = percent(quiz.correct, answered);

  if (answered >= MIN_QUIZ_ANSWERS_FOR_SIGNAL && accuracy < PRACTICE_ACCURACY_THRESHOLD) {
    return {
      state: 'needs_revision',
      label: 'Needs revision',
      reason: `You answered ${quiz.correct} of ${answered} questions correctly (${accuracy}%). That is below the ${PRACTICE_ACCURACY_THRESHOLD}% revision line.`,
    };
  }
  if (ratings >= MIN_RATINGS_FOR_SIGNAL && weakShare >= WEAK_RATING_SHARE) {
    return {
      state: 'needs_revision',
      label: 'Needs revision',
      reason: `${weakRatings} of ${ratings} flashcard ratings were "Again" or "Hard".`,
    };
  }
  if (
    answered >= MASTERY_RULE.minAnswers &&
    quiz.quizzes.size >= MASTERY_RULE.minQuizzes &&
    accuracy >= MASTERY_RULE.accuracy &&
    weakShare <= MASTERY_RULE.maxWeakRatingShare
  ) {
    return {
      state: 'mastered',
      label: 'Strong practice record',
      reason: `You answered ${quiz.correct} of ${answered} questions correctly (${accuracy}%) across ${quiz.quizzes.size} quizzes, with no strong weak-rating signal. This is a practice record, not a guarantee.`,
    };
  }
  if (answered >= MIN_QUIZ_ANSWERS_FOR_SIGNAL || ratings >= MIN_RATINGS_FOR_SIGNAL) {
    return {
      state: 'developing',
      label: 'Developing',
      reason:
        answered >= MIN_QUIZ_ANSWERS_FOR_SIGNAL
          ? `You answered ${quiz.correct} of ${answered} questions correctly (${accuracy}%). More evidence is needed before calling this strong or weak.`
          : `${ratings} self-ratings are recorded. More quiz evidence is needed before calling this strong or weak.`,
    };
  }
  return {
    state: 'insufficient',
    label: 'Not enough evidence',
    reason: `${INSUFFICIENT_DATA}: ${plural(answered, 'quiz question')} answered and ${plural(ratings, 'flashcard rating')} recorded.`,
  };
}

export function createDnaService({ store }) {
  async function profile(learnerId) {
    const [attempts, decks, materials] = await Promise.all([
      store.listAttempts(learnerId, { limit: 500 }),
      store.listDecks(learnerId, { limit: 500 }),
      store.listMaterials(learnerId),
    ]);

    const concepts = new Map();
    let questionsAnswered = 0;
    let questionsCorrect = 0;
    let questionsSkipped = 0;
    let lastActivityAt = null;

    // --- quiz evidence: correctness is known, so only this yields accuracy ---
    for (const attempt of attempts) {
      lastActivityAt = laterOf(lastActivityAt, attempt.createdAt);
      for (const result of attempt.results ?? []) {
        if (!result) continue;
        // A concept is the section heading the question came from. Older attempts
        // stored the document name as the topic, and a file name is not a
        // concept, so it is replaced with the general label here.
        const label = topicLabelFor(result.topic);
        const concept = ensureConcept(concepts, label);
        concept.quiz.questions += 1;
        concept.quiz.quizzes.add(attempt.quizId ?? attempt.id);
        concept.quiz.lastPractisedAt = laterOf(concept.quiz.lastPractisedAt, attempt.createdAt);
        if (result.skipped) {
          questionsSkipped += 1;
          concept.quiz.skipped += 1;
        } else {
          questionsAnswered += 1;
          concept.quiz.answered += 1;
          if (result.correct) {
            questionsCorrect += 1;
            concept.quiz.correct += 1;
          } else if (result.prompt) {
            const key = String(result.prompt).trim().toLowerCase().slice(0, 240);
            const mistake = concept.mistakes.get(key) ?? {
              prompt: String(result.prompt).trim(),
              wrong: 0,
              lastWrongAt: null,
              source: result.source ?? null,
            };
            mistake.wrong += 1;
            mistake.lastWrongAt = laterOf(mistake.lastWrongAt, attempt.createdAt);
            if (result.source) mistake.source = result.source;
            concept.mistakes.set(key, mistake);
          }
        }
        addDocument(concept, result.source);
      }
    }

    // --- flashcard evidence: self-ratings, never an accuracy figure ---------
    let ratings = 0;
    let cardsReviewed = 0;
    for (const deck of decks) {
      // A deck saved by an older build may carry no card list; that is not
      // evidence, and it must not break the whole profile.
      for (const card of deck.cards ?? []) {
        if (!card) continue;
        const reviews = card.stats?.reviews ?? 0;
        if (reviews === 0) continue;
        const label = topicLabelFor(deck.topic);
        const concept = ensureConcept(concepts, label);
        concept.flashcards.ratings += reviews;
        concept.flashcards.reviewedCards += 1;
        concept.flashcards.decks.add(deck.id);
        for (const grade of GRADES) {
          concept.flashcards.grades[grade] += card.stats?.[grade] ?? 0;
        }
        concept.flashcards.lastPractisedAt = laterOf(
          concept.flashcards.lastPractisedAt,
          card.stats?.lastReviewedAt ?? deck.lastReviewedAt ?? null,
        );
        lastActivityAt = laterOf(lastActivityAt, card.stats?.lastReviewedAt ?? deck.lastReviewedAt ?? null);
        ratings += reviews;
        cardsReviewed += 1;
        addDocument(concept, card.source);
      }
    }

    const list = [...concepts.values()]
      .map((concept) => {
        const accuracy = percent(concept.quiz.correct, concept.quiz.answered);
        // Skipped questions are recorded activity, but they are not evidence a
        // practice signal can be read from, so they are reported separately and
        // never counted here.
        const evidenceCount = concept.quiz.answered + concept.flashcards.ratings;
        return {
          concept: concept.concept,
          key: concept.key,
          documents: [...concept.documents.values()]
            .map((doc) => ({
              materialId: doc.materialId,
              documentName: doc.documentName,
              pages: [...doc.pages].sort((a, b) => a - b),
            }))
            .sort((a, b) => a.documentName.localeCompare(b.documentName)),
          quiz: {
            quizzes: concept.quiz.quizzes.size,
            questions: concept.quiz.questions,
            answered: concept.quiz.answered,
            correct: concept.quiz.correct,
            skipped: concept.quiz.skipped,
            accuracy,
            lastPractisedAt: concept.quiz.lastPractisedAt,
          },
          flashcards: {
            decks: concept.flashcards.decks.size,
            reviewedCards: concept.flashcards.reviewedCards,
            ratings: concept.flashcards.ratings,
            grades: { ...concept.flashcards.grades },
            lastPractisedAt: concept.flashcards.lastPractisedAt,
          },
          evidenceCount,
          morePractice: morePracticeFor(concept),
          mastery: masteryFor(concept),
          // The same question missed more than once is the clearest signal a
          // learner can act on. One miss is shown as a mistake but never as a
          // repeated one.
          repeatedMistakes: [...concept.mistakes.values()].filter((m) => m.wrong >= 2).length,
          mistakes: [...concept.mistakes.values()]
            .sort((a, b) => b.wrong - a.wrong || String(b.lastWrongAt).localeCompare(String(a.lastWrongAt)))
            .slice(0, 3)
            .map((mistake) => ({
              prompt: mistake.prompt,
              wrong: mistake.wrong,
              repeated: mistake.wrong >= 2,
              lastWrongAt: mistake.lastWrongAt,
              source: mistake.source
                ? {
                    materialId: mistake.source.materialId ?? null,
                    documentName: mistake.source.documentName ?? null,
                    pageNumber: mistake.source.pageNumber ?? null,
                  }
                : null,
            })),
        };
      })
      .sort((a, b) => b.evidenceCount - a.evidenceCount || a.concept.localeCompare(b.concept));

    const materialsPractised = new Set();
    for (const concept of concepts.values()) {
      for (const doc of concept.documents.values()) {
        if (doc.materialId) materialsPractised.add(doc.materialId);
      }
    }

    return {
      learnerId,
      generatedAt: new Date().toISOString(),
      hasEnoughData: list.some((concept) => concept.evidenceCount >= 2),
      insufficientDataLabel: INSUFFICIENT_DATA,
      // Published so the UI explains the same rule the server applies.
      practiceAccuracyThreshold: PRACTICE_ACCURACY_THRESHOLD,
      masteryRule: MASTERY_RULE,
      masteryMeaning:
        'A strong practice record needs at least 6 answered questions across 2 quizzes at 90% or higher. It describes recorded practice, not guaranteed knowledge.',
      totals: {
        quizzesAttempted: attempts.length,
        questionsAnswered,
        questionsCorrect,
        questionsSkipped,
        overallAccuracy: percent(questionsCorrect, questionsAnswered),
        decks: decks.length,
        cardsReviewed,
        ratings,
        conceptsPractised: list.length,
        materialsPractised: materialsPractised.size,
        materialsInLibrary: materials.length,
        lastActivityAt,
      },
      concepts: list,
      disclaimer:
        'Learning DNA summarises the quiz answers and flashcard ratings saved under this learner profile. It is a record of what you have practised, not a measure of ability, mastery, or learning gain.',
    };
  }

  return { profile };
}

export default createDnaService;
