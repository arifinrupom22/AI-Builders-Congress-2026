/**
 * Pictures for answers.
 *
 * `POST /api/illustrations` picks one picture for a finished answer: a real
 * Wikimedia Commons image when one exists, otherwise a generated diagram. It is
 * a separate call because a picture can take a few seconds and must never delay
 * the answer text.
 *
 * `GET /api/illustrations/:file` serves the stored copy from this server, so
 * the page does not depend on a third-party host when it is read later.
 */
import express from 'express';
import { z } from 'zod';
import { parseBody } from './validate.js';

const bodySchema = z.object({
  question: z.string().trim().min(2).max(2000),
  answer: z.string().trim().max(8000).optional().default(''),
});

export function illustrationsRouter({ illustrationService }) {
  const router = express.Router();

  router.post('/', async (req, res) => {
    const body = parseBody(bodySchema, req.body);
    const result = await illustrationService.illustrate(body);
    req.log.info('answer picture', {
      kind: result.illustration?.kind ?? 'none',
      source: result.illustration?.source ?? null,
    });
    res.json({ illustration: result.illustration, note: result.note });
  });

  router.get('/:file', (req, res, next) => {
    const file = illustrationService.resolveFile(req.params.file);
    if (!file) return next();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.sendFile(file, (err) => {
      if (err && !res.headersSent) next();
    });
  });

  return router;
}

export default illustrationsRouter;
