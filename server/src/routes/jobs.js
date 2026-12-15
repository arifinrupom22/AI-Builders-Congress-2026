/**
 * Background job status routes. Jobs are scoped to the caller's learner id,
 * exactly like materials and chat sessions.
 */
import express from 'express';
import { z } from 'zod';
import AppError from '../errors.js';
import { assertSafeId } from '../storage/store.js';
import { parseQuery } from './validate.js';

const idParam = z.string().trim();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) });

export function jobsRouter({ store }) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const { limit } = parseQuery(listQuery, req.query);
    res.json({ jobs: await store.listJobs(req.learnerId, { limit }) });
  });

  router.get('/:id', async (req, res) => {
    const id = assertSafeId(idParam.parse(req.params.id), 'job id');
    const job = await store.getJob(id, req.learnerId);
    if (!job) throw AppError.notFound('That background job was not found.');
    res.json({ job });
  });

  return router;
}

export default jobsRouter;
