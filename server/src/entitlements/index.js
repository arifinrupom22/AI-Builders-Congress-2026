/**
 * Subscription entitlements and monthly usage limits.
 *
 * Billing is NOT implemented. These definitions make plan limits explicit,
 * server-enforced and configurable by an administrator (environment variables
 * only) so a pilot can assign a higher plan without changing code. The default
 * Free plan keeps every feature and the current global limits, so existing
 * users lose nothing.
 *
 * Monthly AI usage is kept in a server-side monthly ledger row per learner, so
 * deleting a conversation no longer resets the quota. On the first question of
 * a month where no ledger row exists, the stored chat sessions are counted to
 * seed the ledger, keeping questions asked before the ledger was introduced.
 */
import AppError from '../errors.js';

export const PLAN_IDS = ['free', 'student_plus', 'institution'];
export const PLAN_LABELS = {
  free: 'Free',
  student_plus: 'Student Plus (pilot)',
  institution: 'Institution (pilot)',
};

/**
 * Every feature shipped today stays available on every plan. Paid-only
 * features are not invented here because they do not exist yet.
 */
export const FEATURE_KEYS = [
  'ai_teacher',
  'summaries',
  'quizzes',
  'flashcards',
  'visual_studio',
  'learning_paths',
  'exam_coach',
  'study_plans',
  'ocr',
  'vision',
];

const BILLING_NOTE =
  'Paid plans and billing are not implemented in this build. Plans can only be assigned server-side by the administrator through LEARNSPHERE_PLAN_ASSIGNMENTS.';

function positiveInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Parse "learnerA:student_plus,learnerB:institution" into a lookup. */
export function parsePlanAssignments(raw) {
  const assignments = {};
  if (typeof raw !== 'string' || raw.trim() === '') return assignments;
  for (const entry of raw.split(',')) {
    const [learnerId, planId] = entry.split(':').map((part) => part.trim());
    if (!learnerId || !PLAN_IDS.includes(planId)) continue;
    assignments[learnerId] = planId;
  }
  return assignments;
}

export function monthBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return {
    key: start.toISOString().slice(0, 7),
    start: start.toISOString(),
    end: end.toISOString(),
    resetAt: end.toISOString(),
  };
}

export function resolvePlan(config, learnerId) {
  const settings = config?.entitlements ?? {};
  const assignments = parsePlanAssignments(settings.assignments);
  const assigned = assignments[learnerId];
  const planId = assigned || (PLAN_IDS.includes(settings.defaultPlan) ? settings.defaultPlan : 'free');

  const freeDocs = positiveInt(settings.freeMaxDocuments) || positiveInt(config?.upload?.maxDocuments) || 50;
  const plusDocs = Math.max(freeDocs, positiveInt(settings.plusMaxDocuments) || 200);
  const institutionDocs = Math.max(plusDocs, positiveInt(settings.institutionMaxDocuments) || 1000);

  const monthlyQuestions =
    planId === 'institution'
      ? positiveInt(settings.institutionMonthlyQuestions) || 20000
      : planId === 'student_plus'
        ? positiveInt(settings.plusMonthlyQuestions) || 3000
        : positiveInt(settings.freeMonthlyQuestions) || 500;

  const maxDocuments = planId === 'institution' ? institutionDocs : planId === 'student_plus' ? plusDocs : freeDocs;
  const maxUploadMb = positiveInt(settings.maxUploadMb) || positiveInt(Math.round((config?.upload?.maxBytes ?? 0) / 1048576)) || null;

  return {
    id: planId,
    name: PLAN_LABELS[planId],
    assignedBy: assigned ? 'admin_assignment' : 'default',
    billingEnabled: false,
    features: Object.fromEntries(FEATURE_KEYS.map((key) => [key, true])),
    limits: {
      monthlyQuestions,
      maxDocuments,
      maxUploadMb,
    },
    upgrade: {
      available: false,
      planned: true,
      nextPlan: planId === 'free' ? 'student_plus' : planId === 'student_plus' ? 'institution' : null,
      billingNote: BILLING_NOTE,
    },
  };
}

export async function readUsage(store, learnerId, now = new Date()) {
  const bounds = monthBounds(now);
  const ledger = typeof store.getMonthlyUsage === 'function' ? await store.getMonthlyUsage(learnerId, bounds.key) : null;
  const [aiQuestions, documents] = await Promise.all([
    ledger
      ? Promise.resolve(Number(ledger.aiQuestions) || 0)
      : typeof store.countMonthlyQuestions === 'function'
        ? store.countMonthlyQuestions(learnerId, bounds.start, bounds.end)
        : Promise.resolve(0),
    typeof store.countMaterials === 'function' ? store.countMaterials(learnerId) : Promise.resolve(0),
  ]);
  return {
    month: bounds.key,
    aiQuestions,
    documents,
    resetAt: bounds.resetAt,
    source: ledger ? 'ledger' : 'sessions',
  };
}

/**
 * Record one accepted AI Teacher question in the monthly ledger. The first
 * increment of a month seeds the ledger from existing stored sessions.
 */
export async function recordQuestionUsage({ store, learnerId, now = new Date() }) {
  if (typeof store.incrementMonthlyUsage !== 'function') return null;
  const bounds = monthBounds(now);
  let seed = 0;
  if (typeof store.getMonthlyUsage === 'function') {
    const existing = await store.getMonthlyUsage(learnerId, bounds.key);
    if (!existing && typeof store.countMonthlyQuestions === 'function') {
      seed = await store.countMonthlyQuestions(learnerId, bounds.start, bounds.end);
    }
  }
  return store.incrementMonthlyUsage(learnerId, bounds.key, { field: 'aiQuestions', seed });
}

export async function entitlementSummary({ store, config, learnerId, now = new Date() }) {
  const plan = resolvePlan(config, learnerId);
  const usage = await readUsage(store, learnerId, now);
  const limit = plan.limits.monthlyQuestions;
  const remaining = Math.max(0, limit - usage.aiQuestions);
  return {
    plan,
    usage,
    quota: {
      period: 'calendar_month_utc',
      limit,
      used: usage.aiQuestions,
      remaining,
      resetAt: usage.resetAt,
      enforced: true,
      warning: usage.aiQuestions >= Math.ceil(limit * 0.8),
    },
    billingImplemented: false,
  };
}

/**
 * Reject a new AI Teacher question once the current month's plan limit is used.
 * Called before the session is created, so a blocked request writes nothing.
 */
export async function assertQuestionQuota({ store, config, learnerId, now = new Date() }) {
  const plan = resolvePlan(config, learnerId);
  const usage = await readUsage(store, learnerId, now);
  const limit = plan.limits.monthlyQuestions;
  if (usage.aiQuestions >= limit) {
    const resetAt = usage.resetAt;
    throw new AppError(
      `Monthly AI question limit reached for the ${plan.name} plan (${usage.aiQuestions} of ${limit} used). Your quota resets on ${resetAt.slice(0, 10)}. ${BILLING_NOTE}`,
      {
        status: 429,
        code: 'plan_quota_exceeded',
        expose: true,
        details: {
          plan: plan.id,
          period: 'calendar_month_utc',
          limit,
          used: usage.aiQuestions,
          resetAt,
          upgrade: plan.upgrade,
        },
      },
    );
  }
  return { plan, usage, remaining: limit - usage.aiQuestions };
}
