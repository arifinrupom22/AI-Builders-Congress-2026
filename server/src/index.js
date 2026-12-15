/**
 * LearnSphere AI server entry point.
 *
 * Startup is explicit and reports the truth about the AI configuration rather
 * than implying a model is connected when it is not.
 */
import config, { noteStorageLimit } from './config.js';
import { createSupabaseClient } from './storage/supabase.js';
import { createLogger } from './logger.js';
import { createDataStore } from './storage/index.js';
import { createRetrievalService } from './retrieval/service.js';
import { createProvider } from './ai/provider.js';
import { createTeacher } from './ai/teacher.js';
import { createLiveWeb } from './ai/live.js';
import { createEmbedder } from './ai/embeddings.js';
import { createOcr } from './documents/ocr.js';
import { createVision } from './documents/vision.js';
import { createQuizService } from './quiz/generator.js';
import { createFlashcardService } from './flashcards/service.js';
import { createSummaryService } from './summary/service.js';
import { createVisualsService } from './visuals/service.js';
import { createLearningPathService } from './learningpath/service.js';
import { createProgressService } from './progress/service.js';
import { createDnaService } from './dna/service.js';
import { createCoachService } from './coach/service.js';
import { createPlannerService } from './planner/service.js';
import { createLearningService } from './learning/service.js';
import { createTeachbackService } from './teachback/service.js';
import { createIllustrationService } from './illustrations/service.js';
import { createApp } from './app.js';

const logger = createLogger({ level: process.env.LOG_LEVEL ?? (config.env === 'production' ? 'info' : 'debug') });

// Supabase Storage has its own per-object limit, and it can be lower than the
// app's 50 MB. Reading it once at startup makes the advertised limit the size
// the storage will really accept, instead of a promise that fails at upload.
if (config.supabase.configured) {
  try {
    const limit = await createSupabaseClient({
      url: config.supabase.url,
      serviceRoleKey: config.supabase.serviceRoleKey,
      storageBucket: config.supabase.storageBucket,
    }).bucketFileSizeLimit();
    if (limit) {
      noteStorageLimit(limit);
      logger.info('storage bucket object limit read', { limitBytes: limit });
    } else {
      logger.warn(
        'the storage bucket object limit could not be read; the upload limit stays at the app ceiling and a refused object is reported as an error',
      );
    }
  } catch (err) {
    logger.warn('the storage bucket object limit could not be read', { reason: err?.message });
  }
}

const store = await createDataStore({ config, logger });
// An upload that was interrupted by a restart must not stay "Processing" for
// ever. Records older than the processing timeout are marked failed with a
// retry message; a file being read right now is younger and is left alone.
const recoveredUploads = await store
  .failStaleProcessing({ olderThanMs: config.upload.processingTimeoutMs })
  .catch(() => 0);
if (recoveredUploads > 0) {
  logger.warn('unfinished uploads were marked failed so they can be retried', { count: recoveredUploads });
}
const embedder = createEmbedder({ config, logger });
const ocr = createOcr({ config, logger });
const vision = createVision({ config, logger });
const retrieval = createRetrievalService({ store, config, logger, embedder });
const provider = createProvider(config.ai, logger);
const liveWeb = createLiveWeb({ config, logger });
const flashcardService = createFlashcardService({ retrieval, provider, config, logger, store });
const summaryService = createSummaryService({ store, retrieval, provider, config, logger });
const visualsService = createVisualsService({ retrieval, provider, config, logger, store });
// The teacher builds flashcards, summaries and visuals through the same
// services the pages use, so a chat result and a page result are one object.
const teacher = createTeacher({
  retrieval,
  provider,
  config,
  logger,
  liveWeb,
  builders: { flashcards: flashcardService, summary: summaryService, visuals: visualsService },
});
const learningPathService = createLearningPathService({
  retrieval,
  provider,
  config,
  logger,
  store,
  visualsService,
});
const progressService = createProgressService({ store });
const dnaService = createDnaService({ store });
const quizService = createQuizService({ retrieval, provider, config, logger, store, dnaService });
const plannerService = createPlannerService({ store, retrieval, dnaService, flashcardService, config });
const learningService = createLearningService({ store, dnaService, flashcardService });
const teachbackService = createTeachbackService({ retrieval, config });
const illustrationService = createIllustrationService({ config, logger, provider });
const coachService = createCoachService({ store, dnaService, flashcardService, plannerService });

// Say the served upload limit out loud, with the rule that set it. This is the
// number multer, the validator, /api/config and the upload panel all use.
logger.info('effective upload limit', {
  maxUploadBytes: config.upload.maxBytes,
  limitedBy: config.upload.storageLimited
    ? 'storage bucket'
    : config.upload.memoryLimited
      ? 'memory'
      : 'configured maximum',
  configuredMaxUploadBytes: config.upload.configuredMaxBytes,
  hardMaxUploadBytes: config.upload.hardMaxBytes,
});

const app = createApp({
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
  embedder,
  ocr,
  vision,
  illustrationService,
  startedAt: Date.now(),
});

const server = app.listen(config.port, () => {
  // A large upload on a slow connection used to hit Node's 5-minute request
  // timeout and fail with no useful message. Fifteen minutes covers a 50 MB
  // file on a slow link and still bounds a stuck request.
  server.requestTimeout = 15 * 60 * 1000;
  logger.info('LearnSphere AI server listening', {
    url: `http://localhost:${config.port}`,
    env: config.env,
    dataDir: config.dataDir,
    store: store.driver ?? 'json',
    identity: config.firebase.configured ? 'firebase' : 'password',
  });

  // Say out loud which environment values were ignored, so "why is it on a
  // different port than I set?" has an answer in the log.
  for (const warning of config.warnings ?? []) {
    logger.warn('environment value ignored', { detail: warning });
  }

  if (config.auth.mode === 'local') {
    logger.warn('authentication is off (AUTH_MODE=local)', {
      effect:
        'Requests are scoped by a browser-asserted study profile; anyone who can reach this API can use any profile id. Set AUTH_MODE=required before exposing this server.',
    });
  } else {
    logger.info('accounts required', {
      effect: 'Every API route except health, config and auth needs a signed-in account.',
    });
  }

  if (config.ai.configured) {
    logger.info('AI answers enabled', {
      provider: config.ai.providerId,
      model: config.ai.model,
      privacy: config.ai.privacy,
    });
  } else {
    logger.info('Running in offline demo mode - no AI API key configured', {
      missing: config.ai.missing,
      effect: 'Answers use local extractive grounding over your own material. Quizzes are generated locally.',
      fix: 'Set LEARNSPHERE_AI_PROVIDER and LEARNSPHERE_AI_API_KEY in .env to enable a free-tier model.',
    });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logger.error('port already in use', {
      port: config.port,
      fix: `Stop the other process or run with a different port, e.g. PORT=8788 npm start`,
    });
    process.exit(1);
  }
  logger.error('server error', { message: err.message });
  process.exit(1);
});

function shutdown(signal) {
  logger.info('shutting down', { signal });
  server.close(() => process.exit(0));
  // Do not hang forever on a stuck keep-alive connection.
  setTimeout(() => process.exit(0), 5000).unref();
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(signal));

export { app, server };
