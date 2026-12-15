/**
 * Personalised learning routes: profile, revision topics, analytics.
 *
 * All reads and writes are scoped to `req.learnerId`. There is no endpoint that
 * accepts another learner's id.
 */
import express from 'express';
import { z } from 'zod';
import AppError from '../errors.js';
import { parseBody } from './validate.js';

const examDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.')
  .nullable()
  .optional();

const educationBody = z.object({
  level: z.enum(['school', 'college', 'university', 'other']).nullable().optional(),
  // Stable curriculum ids; checked against the catalogue when the profile is
  // normalised, so an unknown id is dropped instead of stored.
  levelId: z.string().trim().max(20).nullable().optional(),
  subjectId: z.string().trim().max(40).nullable().optional(),
  syllabusId: z.string().trim().max(40).nullable().optional(),
  subjectCustom: z.string().trim().max(80).optional(),
  chapter: z.string().trim().max(120).optional(),
  classLevel: z.string().trim().max(20).nullable().optional(),
  board: z.string().trim().max(80).optional(),
  curriculum: z.string().trim().max(80).optional(),
  group: z.string().trim().max(60).optional(),
  institution: z.string().trim().max(120).optional(),
  universityName: z.string().trim().max(120).optional(),
  department: z.string().trim().max(120).optional(),
  degree: z.string().trim().max(80).optional(),
  academicYear: z.string().trim().max(40).optional(),
  semester: z.string().trim().max(40).optional(),
  custom: z.string().trim().max(240).optional(),
});

// No defaults here: a missing key means "keep the saved value". A default would
// let a request that only changes the class erase the other preferences.
const profileBody = z.object({
  subjects: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  goals: z.string().trim().max(600).optional(),
  examDate,
  minutesPerDay: z.coerce.number().int().min(10).max(240).optional(),
  daysPerWeek: z.coerce.number().int().min(1).max(7).optional(),
  language: z.enum(['auto', 'en', 'bn']).optional(),
  education: educationBody.optional(),
});

const focusBody = z.object({
  topic: z.string().trim().min(2).max(120),
  action: z.enum(['add', 'remove']),
});

function assertDate(value) {
  if (!value) return;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw AppError.badRequest('Use a real calendar date in YYYY-MM-DD form.');
  }
  const today = new Date().toISOString().slice(0, 10);
  const days = Math.round((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) throw AppError.badRequest('The exam date cannot be in the past.');
  if (days > 365) throw AppError.badRequest('Set an exam date within the next year.');
}

export function learningRouter({ learningService }) {
  const router = express.Router();

  router.get('/profile', async (req, res) => {
    res.json({ profile: await learningService.profile(req.learnerId) });
  });

  router.put('/profile', async (req, res) => {
    const body = parseBody(profileBody, req.body);
    assertDate(body.examDate);
    const profile = await learningService.saveProfile({ learnerId: req.learnerId, input: body });
    res.json({
      profile,
      note: 'These preferences prefill your plan and practice defaults. They do not change recorded quiz or flashcard evidence.',
    });
  });

  router.get('/revision', async (req, res) => {
    res.json(await learningService.revision(req.learnerId));
  });

  router.post('/revision/focus', async (req, res) => {
    const body = parseBody(focusBody, req.body);
    const result = await learningService.setFocus({
      learnerId: req.learnerId,
      topic: body.topic,
      add: body.action === 'add',
    });
    if (!result.ok) {
      throw AppError.badRequest(result.message, { code: result.code });
    }
    res.json({
      ...(await learningService.revision(req.learnerId)),
      focus: { topic: result.topic, action: result.action },
    });
  });

  router.get('/analytics', async (req, res) => {
    res.json(await learningService.analytics(req.learnerId));
  });

  return router;
}

export default learningRouter;
