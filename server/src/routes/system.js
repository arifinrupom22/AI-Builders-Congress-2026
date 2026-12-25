/**
 * Health and configuration routes.
 *
 * `/api/config` is the only endpoint that describes the AI setup to the client,
 * and it goes through `config.publicConfig()`, which whitelists fields. The API
 * key cannot leak through it because it is never copied into that object.
 */
import express from 'express';
import { ANSWER_MODES, ANSWER_LENGTHS, SUMMARY_LENGTHS } from '../ai/prompts.js';
import { entitlementSummary } from '../entitlements/index.js';

/**
 * `config` is injected (not imported) so the test harness can run the app
 * against a temporary data directory without touching process-wide state.
 */
export function systemRouter({ store, retrieval, teacher, config, startedAt = Date.now() }) {
  const router = express.Router();

  /**
   * The caller's plan, feature entitlements and monthly quota. Scoped to the
   * authenticated learner; never lists another learner's assignment.
   */
  router.get('/entitlements', async (req, res) => {
    const scoped = config.auth.mode === 'local' || req.auth?.authenticated === true;
    if (!scoped || !req.learnerId) return res.json({ authenticated: false, plan: null });
    res.json(await entitlementSummary({ store, config, learnerId: req.learnerId }));
  });

  router.get('/health', async (req, res) => {
    // Counts describe an account's library. They are read only for an identity
    // the server already verified, or in local demo mode where the profile
    // header is the documented (non-security) identity. Before this gate, a
    // signed-out caller could name any account id in `X-Learner-Id` and read
    // its material, passage and attempt counts from this public route.
    const verifiedAccount = req.auth?.authenticated === true;
    const localProfile = config.auth.mode === 'local' && !verifiedAccount;
    const scoped = config.auth.mode === 'local' || verifiedAccount;
    const [storeStats, retrievalStats] = scoped
      ? await Promise.all([
          store.stats(req.learnerId).catch(() => null),
          retrieval.stats(req.learnerId).catch(() => null),
        ])
      : [null, null];

    res.json({
      status: 'ok',
      version: config.version,
      environment: config.env,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
      ai: {
        providerId: config.ai.providerId,
        model: config.ai.model || null,
        configured: config.ai.configured,
        mode: config.ai.configured ? 'live' : 'demo',
        missingEnvVars: config.ai.missing,
        // Provider ids and model names only: never the keys. This is the
        // quickest way to confirm the backup chain a deployment actually runs.
        fallbacks: (config.ai.fallbacks ?? []).map((fallback) => ({
          slot: fallback.slot,
          providerId: fallback.providerId,
          model: fallback.model || null,
        })),
      },
      auth: {
        mode: config.auth.mode,
        // Never the email or any token: this endpoint is public.
        authenticated: Boolean(req.auth?.authenticated),
      },
      learner: {
        // A signed-out caller gets no profile id echoed back. Nothing here is
        // a credential; the point is to stop the id being treated as a handle
        // for another account's data on a public route.
        id: scoped ? req.learnerId : null,
        scopingNote: localProfile
          ? 'The study profile is asserted by the browser and only scopes data ownership. It is not authentication; use AUTH_MODE=required with an account before exposing this deployment.'
          : verifiedAccount && config.auth.mode === 'local'
            ? 'The study profile is the signed-in account id, verified on the server from a Firebase ID token.'
            : 'The study profile is the signed-in account id, verified on the server from an HttpOnly session cookie.',
      },
      store: storeStats,
      retrieval: retrievalStats,
      notes: localProfile
        ? [
            'Authentication is off (AUTH_MODE=local): data is scoped by a browser-asserted study profile, which is a demo mode, not access control.',
            'Storage is local disk, not multi-tenant cloud storage.',
          ]
        : verifiedAccount && config.auth.mode === 'local'
          ? [
              'Signed in with a verified Firebase account: data is scoped to that account on the server.',
              config.supabase?.configured
                ? 'Storage is Supabase PostgreSQL, with uploaded originals in a private object bucket.'
                : 'Storage is local disk, not multi-tenant cloud storage.',
            ]
          : [
              'Accounts are required (AUTH_MODE=required): every /api route except health, config and auth needs a verified identity.',
              config.supabase?.configured
                ? 'Storage is Supabase PostgreSQL, with uploaded originals in a private object bucket.'
                : 'Storage is local disk. A single instance with a persistent disk is supported; multiple instances need shared storage and a shared rate-limit store.',
            ],
    });
  });

  /**
   * Readiness probe.
   *
   * `/health` answers while the process is alive, which is what a liveness
   * check wants. Readiness is different: a process whose data store is
   * unreachable cannot answer a single learner request, and a probe should say
   * so with 503 instead of reporting a healthy app. No learner data is read: an
   * empty, non-existent profile is probed, so the check reveals only whether the
   * store and the retrieval index can be opened.
   */
  router.get('/ready', async (req, res) => {
    const checks = { store: false, retrieval: false };
    let failure = null;
    try {
      await store.listMaterials('__readiness_probe__');
      checks.store = true;
    } catch (err) {
      failure = err?.message ?? 'The data store did not answer.';
    }
    if (checks.store) {
      try {
        await retrieval.stats('__readiness_probe__');
        checks.retrieval = true;
      } catch (err) {
        failure = err?.message ?? 'The retrieval index did not answer.';
      }
    }

    const ready = checks.store && checks.retrieval;
    // The failure text is a short reason ("connection refused"), never a stack,
    // a key or a learner's data.
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks,
      ...(failure ? { reason: String(failure).slice(0, 200) } : {}),
      version: config.version,
      environment: config.env,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/config', (req, res) => {
    res.json({
      ...config.publicConfig(),
      provider: teacher.providerInfo,
      answerModes: ANSWER_MODES,
      answerLengths: ANSWER_LENGTHS,
      summaryLengths: SUMMARY_LENGTHS,
      topics: {
        competition: 'International AI Builders Congress 2026',
        challenge: 'AI Teacher',
        team: 'NITER_Parallax',
      },
    });
  });

  return router;
}

export default systemRouter;
