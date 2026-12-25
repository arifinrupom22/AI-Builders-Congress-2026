/**
 * User feedback endpoint.
 *
 * One small structured response per user, stored against the caller's
 * learner id and included in account export/deletion. The browser sends the
 * email copy to the owner's inbox through Web3Forms after this request
 * succeeds. The server never stores file contents or question transcripts
 * here; the student types a short complaint or note only if they choose to.
 */
import express from 'express';
import { z } from 'zod';
import { parseBody } from './validate.js';

const YES_NO_TESTED = ['yes', 'no', 'not_tested'];
const YES_PARTLY_NO_TESTED = ['yes', 'partly', 'no', 'not_tested'];
const TESTED_FIELDS = [
  'uploadWorked',
  'groundedAnswer',
  'citationOpened',
  'banglaWorked',
  'refusalHonest',
  'quizPersisted',
  'mobileUsable',
];
const hasVisibleText = (value) => String(value ?? '').replace(/\p{Cf}/gu, '').trim() !== '';

const feedbackBody = z.object({
  role: z.string().trim().max(120).optional().default(''),
  device: z.string().trim().max(120).optional().default(''),
  uploadWorked: z.enum(YES_NO_TESTED).optional().default('not_tested'),
  groundedAnswer: z.enum(YES_PARTLY_NO_TESTED).optional().default('not_tested'),
  citationOpened: z.enum(YES_NO_TESTED).optional().default('not_tested'),
  banglaWorked: z.enum(YES_PARTLY_NO_TESTED).optional().default('not_tested'),
  refusalHonest: z.enum(YES_NO_TESTED).optional().default('not_tested'),
  quizPersisted: z.enum(YES_NO_TESTED).optional().default('not_tested'),
  mobileUsable: z.enum(YES_NO_TESTED).optional().default('not_tested'),
  timeToFirstAnswerSec: z.coerce.number().int().min(0).max(3600).nullable().optional().default(null),
  wouldUseAgain: z.enum(['yes', 'maybe', 'no', 'not_answered']).optional().default('not_answered'),
  topComplaint: z.string().trim().max(1000).optional().default(''),
  note: z.string().trim().max(1000).optional().default(''),
}).refine(
  (value) =>
    hasVisibleText(value.topComplaint) ||
    hasVisibleText(value.note) ||
    value.timeToFirstAnswerSec !== null ||
    value.wouldUseAgain !== 'not_answered' ||
    TESTED_FIELDS.some((field) => value[field] !== 'not_tested'),
  { message: 'Add at least one answer or comment before sending feedback.' },
);

export function feedbackRouter({ store }) {
  const router = express.Router();

  router.post('/', async (req, res) => {
    if (typeof store.createFeedback !== 'function') {
      throw new Error('The feedback store is not available.');
    }
    const body = parseBody(feedbackBody, req.body);
    const row = await store.createFeedback({ learnerId: req.learnerId, ...body });

    req.log.info('user feedback saved', { feedbackId: row.id });
    res.status(201).json({
      feedback: {
        id: row.id,
        createdAt: row.createdAt,
      },
      note: 'Feedback saved. Do not include private document text or passwords in the note.',
    });
  });

  return router;
}

export default feedbackRouter;
