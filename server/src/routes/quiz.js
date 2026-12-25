/**
 * Practice quiz routes.
 *
 * Security note that matters for fairness: the quiz payload sent to the browser
 * NEVER contains `answerIndex` or `explanation`. Those are released only by the
 * submit endpoint, once answers have been recorded. `toPublicQuiz` is the single
 * place that decides what is safe to send.
 */
import express from 'express';
import { presentProfile } from '../learning/service.js';
import { defaultQuizDifficulty } from '../curriculum/catalogue.js';
import { z } from 'zod';
import AppError from '../errors.js';
import { parseBody } from './validate.js';
import { assertSafeId } from '../storage/store.js';
import { toPublicQuiz, toQuizSummary, scoreAttempt, topicBreakdown } from '../quiz/scorer.js';
import { quizHasLegacySourceQuestions } from '../quiz/generator.js';

const generateSchema = z.object({
  topic: z.string().trim().max(300).optional().default(''),
  questionCount: z.coerce.number().int().min(1).max(50).default(5),
  materialIds: z.array(z.string().trim()).max(50).nullable().optional(),
  language: z.enum(['en', 'bn']).nullable().optional(),
  // A recall drill is definitions only; mixed adds statement recognition.
  style: z.enum(['recall', 'mixed']).nullable().optional(),
  // auto reads recorded practice; the explicit levels let a learner override it.
  difficulty: z.enum(['auto', 'foundation', 'standard', 'challenge']).nullable().optional(),
  // Optional study timer. Null/absent means untimed practice.
  timeLimitMinutes: z.coerce.number().int().min(1).max(180).nullable().optional(),
});

const submitSchema = z.object({
  // An option index, a short-answer string, or null for skipped.
  answers: z
    .array(z.union([z.number().int().min(0).max(3), z.string().trim().max(300)]) .nullable())
    .min(1)
    .max(50),
  // Client-reported time on the timer. Recorded as context only: it is never
  // used to adjust the score, and a submission after the limit is accepted.
  elapsedSeconds: z.coerce.number().int().min(0).max(86_400).nullable().optional(),
});

const gapSchema = z.object({
  questionId: z.string().trim().min(1).max(16),
  // Optional self-report: context only, never a diagnosis input.
  confidence: z.enum(['guessed', 'unsure', 'confident']).nullable().optional(),
});

export function quizRouter({ store, quizService, config }) {
  const router = express.Router();

  router.post('/generate', async (req, res) => {
    const body = parseBody(generateSchema, req.body);
    const materialIds = body.materialIds && body.materialIds.length > 0
      ? body.materialIds.map((id) => assertSafeId(id, 'material id'))
      : null;

    // The student's class picks a starting difficulty (Class 1–8 foundation,
    // Class 9–10 standard, HSC and University challenge). A choice made in the
    // form always wins, and with no class saved the old adaptive "auto" stays.
    const storedProfile =
      typeof store.getLearningProfile === 'function'
        ? await store.getLearningProfile(req.learnerId).catch(() => null)
        : null;
    const levelId = presentProfile(req.learnerId, storedProfile).education.levelId;
    const levelDifficulty = defaultQuizDifficulty(levelId);
    const requested = body.difficulty ?? null;
    const difficulty =
      requested && requested !== 'auto'
        ? requested
        : levelDifficulty
          ? levelDifficulty
          : requested ?? 'auto';

    const result = await quizService.generate({
      learnerId: req.learnerId,
      materialIds,
      topic: body.topic,
      questionCount: Math.min(body.questionCount, config.limits.maxQuizQuestions),
      language: body.language ?? null,
      style: body.style ?? 'mixed',
      difficulty,
      timeLimitSeconds: body.timeLimitMinutes ? body.timeLimitMinutes * 60 : null,
    });

    if (!result.ok) {
      return res.status(422).json({
        error: { code: result.code, message: result.message, requestId: req.id },
      });
    }

    req.log.info('quiz generated', {
      quizId: result.quiz.id,
      mode: result.generationMode,
      questions: result.quiz.questions.length,
    });

          return res.status(201).json({
      quiz: toPublicQuiz(result.quiz),
      style: result.quiz.style ?? 'mixed',
      difficulty: result.quiz.difficulty ?? 'standard',
      difficultyReason: result.quiz.difficultyReason ?? null,
      timeLimitSeconds: result.quiz.timeLimitSeconds ?? null,
      generationMode: result.generationMode,
      fallback: result.fallback,
      warnings: result.warnings,
      provenance: result.provenance,
    });
  });

  router.get('/', async (req, res) => {
    const [quizzes, attempts] = await Promise.all([
      store.listQuizzes(req.learnerId, { limit: 50 }),
      store.listAttempts(req.learnerId, { limit: 200 }),
    ]);
    const attemptsByQuiz = new Map();
    for (const attempt of attempts) {
      const list = attemptsByQuiz.get(attempt.quizId) ?? [];
      list.push({ percent: attempt.percent, correctCount: attempt.correctCount, total: attempt.total, createdAt: attempt.createdAt });
      attemptsByQuiz.set(attempt.quizId, list);
    }
    res.json({
      // Old source-lookup quizzes ("which sentence is in this PDF?") are kept
      // in storage for past attempts but are not offered again as practice.
      quizzes: quizzes
        .filter((q) => !quizHasLegacySourceQuestions(q))
        .map((q) => ({
          ...toQuizSummary(q),
          attempts: attemptsByQuiz.get(q.id) ?? [],
          bestPercent: (attemptsByQuiz.get(q.id) ?? []).reduce((max, a) => Math.max(max, a.percent), null),
        })),
    });
  });

  /**
   * Concept-level feedback for one wrong answer. Read-only in effect: it reads
   * the stored quiz and attempt, quotes the learner's own material, and never
   * writes anything or alters the recorded attempt.
   */
  router.post('/:id/gap', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'quiz id');
    const body = parseBody(gapSchema, req.body);

    const result = await quizService.diagnose({
      learnerId: req.learnerId,
      quizId: id,
      questionId: body.questionId,
      confidence: body.confidence ?? null,
    });

    if (!result.ok) {
      if (result.code === 'not_found') throw AppError.notFound(result.message);
      throw AppError.badRequest(result.message, {
        code: result.code,
        ...(result.review ? { review: result.review } : {}),
      });
    }

    req.log.info('quiz gap feedback', {
      quizId: id,
      questionId: body.questionId,
      status: result.gap.status,
      confidence: body.confidence ?? null,
    });

    return res.json({ gap: result.gap });
  });

  router.get('/:id', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'quiz id');
    const quiz = await store.getQuiz(id, req.learnerId);
    if (!quiz) throw AppError.notFound('That quiz was not found.');
    if (quizHasLegacySourceQuestions(quiz)) {
      throw new AppError(
        'This older quiz asks about file names and pages instead of concepts. Generate a new quiz on the same topic to practise.',
        { status: 409, code: 'legacy_quiz', expose: true },
      );
    }
    res.json({ quiz: toPublicQuiz(quiz) });
  });

  router.post('/:id/submit', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'quiz id');
    const body = parseBody(submitSchema, req.body);

    const quiz = await store.getQuiz(id, req.learnerId);
    if (!quiz) throw AppError.notFound('That quiz was not found.');
    if (quizHasLegacySourceQuestions(quiz)) {
      throw new AppError(
        'This older quiz asks about file names and pages instead of concepts. Generate a new quiz on the same topic to practise.',
        { status: 409, code: 'legacy_quiz', expose: true },
      );
    }

    if (body.answers.length !== quiz.questions.length) {
      throw AppError.badRequest(
        `This quiz has ${quiz.questions.length} question(s) but ${body.answers.length} answer(s) were submitted.`,
        { expected: quiz.questions.length, received: body.answers.length },
      );
    }

    const scored = scoreAttempt(quiz, body.answers);
    const topics = topicBreakdown(scored.results);

    const attempt = {
      id: `${quiz.id}-${Date.now()}`,
      learnerId: req.learnerId,
      quizId: quiz.id,
      title: quiz.title,
      topic: quiz.topic,
      generationMode: quiz.generationMode,
      createdAt: new Date().toISOString(),
      // Timing is context the student can see, never part of the score.
      timeLimitSeconds: quiz.timeLimitSeconds ?? null,
      elapsedSeconds: body.elapsedSeconds ?? null,
      ...scored,
      topics,
    };
    await store.saveAttempt(attempt);

    req.log.info('quiz submitted', {
      quizId: quiz.id,
      correct: scored.correctCount,
      total: scored.total,
      percent: scored.percent,
    });

    res.json({
      attemptId: attempt.id,
      quizId: quiz.id,
      title: quiz.title,
      generationMode: quiz.generationMode,
      score: {
        correctCount: scored.correctCount,
        answeredCount: scored.answeredCount,
        total: scored.total,
        percent: scored.percent,
      },
      results: scored.results,
      topics,
      timing: {
        timeLimitSeconds: quiz.timeLimitSeconds ?? null,
        elapsedSeconds: body.elapsedSeconds ?? null,
        // A study timer is not invigilation: this only reports whether the
        // learner's own clock ran past the limit they chose.
        overLimit:
          quiz.timeLimitSeconds && Number.isFinite(body.elapsedSeconds)
            ? body.elapsedSeconds > quiz.timeLimitSeconds
            : false,
      },
      scoringNote: 'Skipped questions are counted as incorrect, which is the usual exam convention.',
      retryAdvice:
        scored.percent < 100
          ? 'You can generate a fresh quiz on the same topic, or revisit the cited pages for the questions you missed.'
          : 'Full marks. Generate a new quiz on a different topic to keep widening your coverage.',
    });
  });

  return router;
}

export default quizRouter;
