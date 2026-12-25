/**
 * Express application factory.
 *
 * `createApp` takes every collaborator as a parameter instead of importing
 * singletons. That is what lets the tests build a fully wired app against a
 * temporary data directory and an ephemeral port, with no module mocking.
 */
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';

import { errorHandler, notFoundHandler } from './errors.js';
import { requestContext, rateLimit } from './middleware/context.js';
import { createSupabaseRateLimitStore } from './middleware/sharedRateLimit.js';
import { createJobQueue } from './jobs/queue.js';
import { reprocessStoredMaterial } from './documents/ingest.js';
import { jobsRouter } from './routes/jobs.js';
import { corsGuard, securityHeaders, buildAllowedOrigins } from './middleware/security.js';
import { createUploadMiddleware } from './middleware/uploads.js';
import { attachSession, csrfGuard, requireAuthentication, requirePasswordChange } from './middleware/auth.js';
import { createAuthService } from './auth/service.js';
import { createFirebaseVerifier } from './auth/firebase.js';
import { authRouter } from './routes/auth.js';

import { materialsRouter } from './routes/materials.js';
import { chatRouter } from './routes/chat.js';
import { quizRouter } from './routes/quiz.js';
import { flashcardsRouter } from './routes/flashcards.js';
import { summaryRouter } from './routes/summary.js';
import { visualsRouter } from './routes/visuals.js';
import { learningPathRouter } from './routes/learningpath.js';
import { progressRouter } from './routes/progress.js';
import { dnaRouter } from './routes/dna.js';
import { coachRouter } from './routes/coach.js';
import { plannerRouter } from './routes/planner.js';
import { learningRouter } from './routes/learning.js';
import { curriculumCatalogue } from './curriculum/catalogue.js';
import { accountRouter } from './routes/account.js';
import { teachbackRouter } from './routes/teachback.js';
import { illustrationsRouter } from './routes/illustrations.js';
import { systemRouter } from './routes/system.js';
import { feedbackRouter } from './routes/feedback.js';
import { voiceRouter } from './routes/voice.js';

const SPA_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React sets the style attribute, which requires 'unsafe-inline' for styles.
  // The two font hosts are the faces named in web/index.html; without them the
  // stylesheet is parsed but every font request is refused.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Protected pictures and document pages are fetched with the session header
  // and shown from a blob: object URL, which this policy must allow.
  "img-src 'self' data: blob:",
  "font-src 'self' https://fonts.gstatic.com",
  // The citation viewer shows the stored original (a PDF) from a blob: URL.
  "frame-src 'self' blob:",
  // Firebase Authentication, Supabase and Web3Forms (Settings feedback email)
  // are the only cross-origin calls the app itself makes. Anything else (a
  // provider key, an arbitrary host) stays blocked.
  "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://*.firebaseapp.com https://*.supabase.co https://*.supabase.in https://api.web3forms.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function createApp({
  config,
  logger,
  store,
  retrieval,
  teacher,
  quizService,
  flashcardService,
  summaryService,
  visualsService,
  learningPathService,
  progressService,
  dnaService,
  coachService,
  plannerService,
  learningService,
  teachbackService,
  embedder = null,
  ocr = null,
  vision = null,
  illustrationService = null,
  startedAt = Date.now(),
}) {
  const app = express();

  app.disable('x-powered-by');
  // Only an explicitly configured hop count is trusted; the default never
  // believes a client-supplied X-Forwarded-For. See config.js/TRUST_PROXY.
  app.set('trust proxy', config.trustProxy ?? 0);

  app.use(securityHeaders);
  app.use(corsGuard(buildAllowedOrigins(config)));
  app.use(requestContext(logger));
  app.use(express.json({ limit: config.limits.jsonBodyLimit }));

  const authService = createAuthService({ store, config });
  // Verifies Firebase ID tokens with Google's published certificates. When no
  // project id is configured this is inert and the password routes are used.
  const firebase = createFirebaseVerifier({ projectId: config.firebase?.projectId ?? '' });
  // Resolves an account from its session cookie before anything is limited or
  // read, so both rate limiting and storage use a server-verified identity.
  app.use(attachSession({ config, authService, store, firebase }));

  // Authentication is the one API group that must be reachable while signed out.
  app.use('/api/auth', authRouter({ config, authService }));

  // Unknown API paths answer 404 before the auth gate, so signed-out callers
  // cannot tell real endpoints apart from missing ones by a 401 vs 404 reply.
  // Only sections that really have routes reach authentication and the routers.
  const API_RESOURCES = new Set([
    'chat',
    'quiz',
    'flashcards',
    'summary',
    'visuals',
    'learning-path',
    'jobs',
    'materials',
    'progress',
    'dna',
    'coach',
    'plan',
    'learning',
    'curriculum',
    'account',
    'feedback',
    'teachback',
    'illustrations',
    'voice',
  ]);
  const API_SYSTEM_PATHS = new Set(['/health', '/ready', '/config', '/entitlements']);
  app.use('/api', (req, res, next) => {
    if (API_SYSTEM_PATHS.has(req.path)) return next();
    const section = req.path.split('/')[1];
    if (section && API_RESOURCES.has(section)) return next();
    return notFoundHandler(req, res);
  });

  // In account mode this rejects every other /api route without a session.
  app.use('/api', requireAuthentication({ config }));
  // Cookie-authenticated writes must echo the session-bound CSRF token.
  app.use('/api', csrfGuard({ authService }));
  // A first-login bootstrap password may only be used to replace itself.
  app.use('/api', requirePasswordChange());

  // With Supabase configured the windows live in PostgreSQL, so every instance
  // shares one count. If the RPC is missing the limiter falls back to memory.
  const sharedLimiter =
    config.supabase?.configured && config.rateLimitStore !== 'memory'
      ? createSupabaseRateLimitStore({
          url: config.supabase.url,
          serviceRoleKey: config.supabase.serviceRoleKey,
          logger,
        })
      : null;
  // Two dimensions: a per-IP ceiling that a changed header cannot reset, and a
  // fair per-profile/account counter on top of it.
  const generalLimit = rateLimit({ windowMs: 60_000, max: config.limits.rateLimitPerMinute, scope: 'learner', shared: sharedLimiter });
  const generalIpLimit = rateLimit({
    windowMs: 60_000,
    max: config.limits.rateLimitPerMinute * 4,
    scope: 'ip',
    name: 'ip',
    shared: sharedLimiter,
  });
  const expensiveMax = Math.max(5, Math.floor(config.limits.rateLimitPerMinute / 4));
  const expensiveLimit = rateLimit({ windowMs: 60_000, max: expensiveMax, scope: 'learner', shared: sharedLimiter });
  const expensiveIpLimit = rateLimit({ windowMs: 60_000, max: expensiveMax * 4, scope: 'ip', name: 'ip', shared: sharedLimiter });
  // Uploads are the most expensive request in the app (multipart + extraction)
  // and were previously covered only by the coarse API ceiling.
  const uploadMax = Math.max(4, Math.floor(config.limits.rateLimitPerMinute / 6));
  const uploadLimit = rateLimit({ windowMs: 60_000, max: uploadMax, scope: 'learner', name: 'upload', shared: sharedLimiter });
  const uploadIpLimit = rateLimit({ windowMs: 60_000, max: uploadMax * 4, scope: 'ip', name: 'upload-ip', shared: sharedLimiter });

  const uploadMiddleware = createUploadMiddleware(config);

  app.use('/api', generalIpLimit, generalLimit);
  app.post('/api/materials', uploadIpLimit, uploadLimit);
  app.post('/api/materials/:id/reprocess', expensiveIpLimit, expensiveLimit);
  app.use('/api/chat', expensiveIpLimit, expensiveLimit, chatRouter({ store, teacher, config }));
  app.use('/api/voice', uploadIpLimit, uploadLimit, voiceRouter({ config }));
  app.use('/api/quiz/generate', expensiveIpLimit, expensiveLimit);
  app.use('/api/quiz', quizRouter({ store, quizService, config }));
  app.use('/api/flashcards/generate', expensiveIpLimit, expensiveLimit);
  app.use('/api/flashcards', flashcardsRouter({ store, flashcardService, config }));
  app.use('/api/summary', expensiveIpLimit, expensiveLimit, summaryRouter({ summaryService, store }));
  app.use('/api/visuals/generate', expensiveIpLimit, expensiveLimit);
  app.use('/api/visuals', visualsRouter({ store, visualsService }));
  app.use('/api/learning-path/generate', expensiveIpLimit, expensiveLimit);
  app.use('/api/learning-path', learningPathRouter({ store, learningPathService }));
  const jobQueue = createJobQueue({
    store,
    logger,
    handlers: {
      reprocess_material: async (job) => {
        const result = await reprocessStoredMaterial({
          store,
          retrieval,
          config,
          logger,
          learnerId: job.learnerId,
          materialId: job.payload?.materialId,
          embedder,
          ocr,
          vision,
        });
        return {
          ok: result.ok,
          passageCount: result.material?.passageCount ?? 0,
          pageCount: result.material?.pageCount ?? 0,
          error: result.ok ? null : (result.error?.message ?? 'No reliable text could be indexed.'),
        };
      },
    },
  });
  // Poll for queued work in every non-test process; tests call `kick()` through
  // the API enqueue path so they do not leave timers behind.
  if (config.env !== 'test') jobQueue.start();
  app.locals.jobQueue = jobQueue;
  app.use('/api/jobs', jobsRouter({ store }));
  app.use('/api/materials', materialsRouter({ store, retrieval, config, logger, uploadMiddleware, embedder, ocr, vision, jobQueue }));
  app.use('/api/progress', progressRouter({ progressService }));
  app.use('/api/dna', dnaRouter({ dnaService }));
  app.use('/api/coach', coachRouter({ coachService }));
  app.use('/api/plan', plannerRouter({ plannerService }));
  app.use('/api/learning', learningRouter({ learningService }));
  // The class, subject and syllabus names the profile form offers. Static, so
  // it needs no service and never touches a learner's data.
  app.get('/api/curriculum', (req, res) => {
    res.json(curriculumCatalogue());
  });
  app.use('/api/account', accountRouter({ store, authService, config }));
  app.use('/api/feedback', feedbackRouter({ store }));
  app.use('/api/teachback', expensiveIpLimit, expensiveLimit, teachbackRouter({ teachbackService }));
  if (illustrationService) {
    // A picture costs an outbound download or a generation, so the creating
    // request is limited like the other expensive calls. Reading the stored
    // file is cheap and stays outside the limit.
    const illustrations = illustrationsRouter({ illustrationService });
    app.post('/api/illustrations', expensiveIpLimit, expensiveLimit, illustrations);
    app.use('/api/illustrations', illustrations);
  }
  app.use('/api', systemRouter({ store, retrieval, teacher, authService, config, startedAt }));

  // --- static SPA (production build) ---------------------------------------
  const webDist = path.join(config.projectRoot, 'web', 'dist');
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(
      express.static(webDist, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Content-Security-Policy', SPA_CSP);
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    // Express 5 removed the bare '*' route, so the SPA fallback is middleware.
    // The whole `/api` namespace stays JSON-only (the bare `/api` path included,
    // so it cannot be answered with HTML), and only a request that actually wants
    // a document gets index.html - a missing asset must 404, not return HTML
    // with a 200 that the browser then tries to parse as JavaScript or CSS.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path === '/api' || req.path.startsWith('/api/')) return next();
      if (!req.accepts('html')) return next();
      // A path carrying a file extension is an asset request. A missing hashed
      // bundle must answer 404, not index.html that the browser then tries to
      // execute as JavaScript or parse as CSS.
      if (path.extname(req.path)) return next();
      res.setHeader('Content-Security-Policy', SPA_CSP);
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use('/api', notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}

export default createApp;
