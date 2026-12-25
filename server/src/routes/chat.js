/**
 * AI Teacher chat routes.
 *
 * A "session" is just an ordered list of the student's own questions and the
 * answers they received, so history is inspectable and the provenance of every
 * answer survives a page reload.
 *
 * Two ways in, one pipeline:
 *   POST /            - wait for the whole answer, then return JSON.
 *   POST /stream      - the same answer as Server-Sent Events: status, then
 *                       the text as the model writes it, then the verified
 *                       answer. Both store the identical transcript.
 */
import express from 'express';
import { z } from 'zod';
import AppError from '../errors.js';
import { parseBody } from './validate.js';
import { assertSafeId } from '../storage/store.js';
import { ANSWER_MODES, ANSWER_LENGTHS, DEFAULT_MODE, DEFAULT_LENGTH } from '../ai/prompts.js';
import { presentProfile, describeEducation } from '../learning/service.js';
import { assertQuestionQuota, recordQuestionUsage } from '../entitlements/index.js';

// Invisible format characters (zero-width spaces, bidi marks, BOM, soft
// hyphen) make a blank question pass the length check.
const cleanQuestion = (value) =>
  typeof value === 'string' ? value.replace(/\p{Cf}/gu, '').trim() : value;

const askSchema = z.object({
  question: z.preprocess(cleanQuestion, z.string().min(2, 'Type a question first.').max(2000)),
  mode: z.enum(ANSWER_MODES.map((m) => m.id)).default(DEFAULT_MODE),
  length: z.enum(ANSWER_LENGTHS.map((l) => l.id)).default(DEFAULT_LENGTH),
  materialIds: z.array(z.string().trim()).max(50).nullable().optional(),
  sessionId: z.string().trim().max(64).nullable().optional(),
  // The source of the answer, chosen by the student:
  //   'selected'    - only the documents in materialIds,
  //   'all'         - every ready document in the library,
  //   'general'     - general knowledge, with no citation from the library,
  //   'material_ai' - search the material first, then explain outside it when
  //                   the material has no answer (the default for study),
  //   'material'    - the older name for the two document scopes; materialIds
  //                   still decides between them, so old clients keep working.
  // An omitted scope on a follow-up inherits the scope of the turn before it.
  scope: z.enum(['selected', 'all', 'general', 'material', 'material_ai']).optional(),
});

export function chatRouter({ store, teacher, config }) {
  const router = express.Router();

  /**
   * Everything an answer needs before the model is called: the validated
   * question, the session it belongs to, and the last turns for context.
   * Runs before any response headers are written, so a bad request is still a
   * normal JSON error on both the plain and the streaming route.
   */
  async function prepareTurn(req) {
    const body = parseBody(askSchema, req.body);

    if (body.question.length > config.limits.chatQuestionMaxChars) {
      throw AppError.badRequest(`Questions are limited to ${config.limits.chatQuestionMaxChars} characters.`);
    }

    // Server-side monthly plan quota, checked before any session is created.
    await assertQuestionQuota({ store, config, learnerId: req.learnerId });
    // Count the accepted question in the monthly ledger before generating, so
    // deleting a conversation later cannot reset the quota.
    await recordQuestionUsage({ store, learnerId: req.learnerId });

    // Resolve or create the session BEFORE answering, so a failed generation
    // still leaves the student's question in their history.
    let session = null;
    if (body.sessionId) {
      session = await store.getSession(body.sessionId, req.learnerId);
      if (!session) throw AppError.notFound('That study session no longer exists.');
    }
    if (!session) session = await store.createSession(req.learnerId);

    // A follow-up continues the source the student already chose. The browser
    // sends it, but the server does not depend on that: an older client that
    // sends only the question would otherwise silently search the whole library
    // after a question asked from one document.
    const previousUserTurn = [...(session.messages ?? [])]
      .reverse()
      .find((message) => message.role === 'user');
    const requestedScope = body.scope ?? previousUserTurn?.scope ?? 'material_ai';
    const requestedIds =
      body.materialIds !== undefined
        ? body.materialIds
        : requestedScope === 'general'
          ? null
          : previousUserTurn?.materialIds ?? null;
    const materialIds =
      requestedIds && requestedIds.length > 0
        ? requestedIds.map((id) => assertSafeId(id, 'material id'))
        : null;

    // 'material' is the legacy name: ids decide whether it meant one selection
    // or the whole library. The resolved name is what the UI and the stored
    // transcript show, so a follow-up can always state its source.
    const resolvedScope =
      requestedScope === 'general'
        ? 'general'
        : requestedScope === 'material_ai'
          ? 'material_ai'
          : materialIds
            ? 'selected'
            : 'all';

    // The last thing the student asked, so a follow-up instruction such as
    // "answer it in English" can re-answer it instead of being searched.
    const previousQuestion = previousUserTurn?.content ?? null;

    // The last few turns, so a follow-up ("aro bolo") continues the same topic
    // instead of being searched as a brand-new question.
    const history = (session.messages ?? [])
      .slice(-6)
      .map((message) => ({
        role: message.role === 'assistant' ? 'assistant' : 'user',
        content: String(message.content ?? '').slice(0, 1200),
      }))
      .filter((message) => message.content.trim().length > 0);

    return { body, materialIds, resolvedScope, session, previousQuestion, history };
  }

  /** Ask the teacher, then store the question and its answer as one turn. */
  async function answerTurn(req, turn, { onDelta = null, signal = null } = {}) {
    const { body, materialIds, resolvedScope, session, previousQuestion, history } = turn;
    const startedAt = Date.now();
    // The learner's saved education level adapts depth and examples. It is
    // optional: an empty profile adds no line to the prompt.
    const storedProfile =
      typeof store.getLearningProfile === 'function'
        ? await store.getLearningProfile(req.learnerId).catch(() => null)
        : null;
    const studentContext = describeEducation(presentProfile(req.learnerId, storedProfile));
    const result = await teacher.answer({
      learnerId: req.learnerId,
      question: body.question,
      mode: body.mode,
      length: body.length,
      // A general-knowledge answer ignores the selected documents by design.
      materialIds: resolvedScope === 'general' ? null : materialIds,
      scope:
        resolvedScope === 'general'
          ? 'general'
          : resolvedScope === 'material_ai'
            ? 'material_ai'
            : 'material',
      previousQuestion,
      history,
      studentContext,
      onDelta,
      signal,
    });

    const now = new Date().toISOString();
    await store.appendMessages(
      session.id,
      req.learnerId,
      [
        {
          role: 'user',
          content: body.question,
          mode: body.mode,
          scope: resolvedScope,
          materialIds,
          createdAt: now,
        },
        {
          role: 'assistant',
          content: result.answer,
          mode: body.mode,
          length: body.length,
          scope: resolvedScope,
          materialIds,
          generationMode: result.generationMode,
          kind: result.kind,
          answerBasis: result.answerBasis ?? null,
          verification: result.verification ?? null,
          // A generated practice set is stored with its answer so the review
          // page survives a reload. Quiz mode keeps that answer hidden in the UI.
          practice: result.practice ?? null,
          // A deck, summary or visual built from the chat is stored with its
          // link, so the card survives a reload and can be opened later.
          build: result.build ?? null,
          citations: result.citations,
          // What the technical-term correction decided. Stored so the note stays
          // visible after a reload, not only on the first response.
          spelling: result.spelling ?? result.retrieval?.spelling ?? null,
          warnings: result.warnings,
          provenance: result.provenance,
          // Live web sources survive a page reload, so the student can always
          // reopen the article an answer was based on.
          live: result.live ?? null,
          createdAt: new Date().toISOString(),
        },
      ],
      { maxMessages: config.limits.maxChatMessagesPerSession },
    );

    req.log.info('answer returned', {
      kind: result.kind,
      generationMode: result.generationMode,
      citations: result.citations.length,
      ms: Date.now() - startedAt,
    });

    return {
      sessionId: session.id,
      question: body.question,
      ...result,
      spelling: result.spelling ?? result.retrieval?.spelling ?? null,
      // The source the student chose, so the answer page can show it and repeat
      // it on a follow-up. `kind` still says whether general knowledge was
      // actually used for a material question.
      scope: resolvedScope,
      materialIds,
    };
  }

  router.post('/', async (req, res) => {
    const turn = await prepareTurn(req);
    const payload = await answerTurn(req, turn);
    res.json(payload);
  });

  /**
   * The same answer as a live stream.
   *
   * Events:
   *   status { label }  - a real stage of the server's work.
   *   delta  { text }   - the next piece of the answer as the model writes it.
   *   done   { ... }    - the verified, stored answer. It replaces the draft:
   *                       citations and language are only final here.
   *   error  { message } - nothing was stored beyond the student's question.
   */
  router.post('/stream', async (req, res) => {
    const turn = await prepareTurn(req);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // A reverse proxy must not buffer the stream, or the student sees one block
    // at the end - exactly the wait this route exists to remove.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event, data) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // A provider can think for several seconds before the first token. Comments
    // keep the connection (and any proxy) alive without inventing content.
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 15000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();

    // The browser tab closing aborts the upstream request instead of leaving a
    // model call running for nobody.
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      send('status', { label: 'Searching your material' });
      const payload = await answerTurn(req, turn, {
        onDelta: (text) => send('delta', { text }),
        signal: controller.signal,
      });
      send('done', payload);
    } catch (err) {
      req.log?.warn?.('streamed answer failed', { code: err?.code ?? null, message: err?.message ?? null });
      send('error', {
        message: err?.message ?? 'The AI Teacher could not answer that question.',
        code: err?.code ?? 'chat_failed',
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  });

  router.get('/sessions', async (req, res) => {
    const sessions = await store.listSessions(req.learnerId, { limit: 30 });
    res.json({ sessions });
  });

  router.get('/sessions/:id', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'session id');
    const session = await store.getSession(id, req.learnerId);
    if (!session) throw AppError.notFound('That study session was not found.');
    res.json({
      session: {
        id: session.id,
        title: session.title,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        messages: session.messages,
      },
    });
  });

  router.patch('/sessions/:id', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'session id');
    const title = String(req.body?.title ?? '').replace(/\s+/g, ' ').trim();
    if (title.length < 1 || title.length > 120) {
      throw AppError.badRequest('A chat title must be between 1 and 120 characters.', {
        code: 'invalid_title',
      });
    }
    const updated = await store.updateSessionTitle(id, req.learnerId, title);
    if (!updated) throw AppError.notFound('That study session was not found.');
    res.json({ session: { id: updated.id, title: updated.title, updatedAt: updated.updatedAt } });
  });

  router.delete('/sessions/:id', async (req, res) => {
    const id = assertSafeId(String(req.params.id), 'session id');
    const removed = await store.deleteSession(id, req.learnerId);
    if (!removed) throw AppError.notFound('That study session was not found.');
    res.json({ deleted: true, sessionId: id });
  });

  return router;
}

export default chatRouter;
