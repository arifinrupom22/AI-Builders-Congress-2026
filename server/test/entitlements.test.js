/**
 * Subscription entitlement architecture: plan resolution, monthly quota,
 * server-side enforcement and honest billing status.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import {
  PLAN_IDS,
  assertQuestionQuota,
  entitlementSummary,
  monthBounds,
  parsePlanAssignments,
  resolvePlan,
} from '../src/entitlements/index.js';

function configWith(overrides = {}) {
  return {
    upload: { maxDocuments: 50, maxBytes: 50 * 1024 * 1024 },
    entitlements: {
      defaultPlan: 'free',
      assignments: '',
      freeMonthlyQuestions: 500,
      plusMonthlyQuestions: 3000,
      institutionMonthlyQuestions: 20000,
      freeMaxDocuments: 0,
      plusMaxDocuments: 200,
      institutionMaxDocuments: 1000,
      ...overrides,
    },
  };
}

test('free plan keeps every feature and the current document limit', () => {
  const plan = resolvePlan(configWith(), 'learner-a');
  assert.equal(plan.id, 'free');
  assert.equal(plan.limits.maxDocuments, 50);
  assert.equal(plan.limits.monthlyQuestions, 500);
  assert.ok(Object.values(plan.features).every((enabled) => enabled === true));
  assert.equal(plan.billingEnabled, false);
  assert.equal(plan.upgrade.available, false, 'billing is not implemented, so no upgrade can be offered');
});

test('admin assignments can grant a pilot plan without changing the default', () => {
  const config = configWith({ assignments: 'learner-a:student_plus, bad:unknown, learner-b:institution' });
  assert.deepEqual(parsePlanAssignments(config.entitlements.assignments), {
    'learner-a': 'student_plus',
    'learner-b': 'institution',
  });
  const plus = resolvePlan(config, 'learner-a');
  assert.equal(plus.id, 'student_plus');
  assert.equal(plus.assignedBy, 'admin_assignment');
  assert.ok(plus.limits.monthlyQuestions > resolvePlan(configWith(), 'learner-a').limits.monthlyQuestions);
  assert.equal(resolvePlan(config, 'learner-c').id, 'free');
  assert.ok(PLAN_IDS.includes(plus.id));
});

test('quota check rejects with a typed 429 before the limit is exceeded and keeps month bounds', async () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  const bounds = monthBounds(now);
  assert.equal(bounds.key, '2026-12');
  assert.equal(bounds.resetAt, '2027-01-01T00:00:00.000Z');

  const store = {
    countMonthlyQuestions: async () => 500,
    countMaterials: async () => 3,
  };
  await assert.rejects(
    () => assertQuestionQuota({ store, config: configWith(), learnerId: 'learner-a', now }),
    (err) => err.status === 429 && err.code === 'plan_quota_exceeded' && err.expose === true,
  );

  const summary = await entitlementSummary({ store, config: configWith(), learnerId: 'learner-a', now });
  assert.equal(summary.quota.used, 500);
  assert.equal(summary.quota.remaining, 0);
  assert.equal(summary.quota.enforced, true);
  assert.equal(summary.quota.warning, true);
  assert.equal(summary.billingImplemented, false);
});

test('chat route enforces the monthly quota server-side and reports entitlements', async (t) => {
  const h = await createHarness({ env: { entitlements: { defaultPlan: 'free', freeMonthlyQuestions: 1, assignments: '' } } });
  t.after(() => h.close());
  const upload = await h.api.upload('biology.txt', Buffer.from('Photosynthesis converts light energy into glucose in plants.', 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const first = await h.api.post('/api/chat', { question: 'What does photosynthesis do?', mode: 'simple' });
  assert.equal(first.status, 200, JSON.stringify(first.body));

  // Deleting the conversation must not reset the monthly quota.
  const sessions = await h.store.listSessions('test-learner', { limit: 10 });
  assert.equal(sessions.length, 1);
  const deleted = await h.api.del(`/api/chat/sessions/${sessions[0].id}`);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));

  const second = await h.api.post('/api/chat', { question: 'What does photosynthesis do?', mode: 'simple' });
  assert.equal(second.status, 429, JSON.stringify(second.body));
  assert.equal(second.body.error.code, 'plan_quota_exceeded');
  assert.equal(second.body.error.details.limit, 1);
  assert.equal(second.body.error.details.used, 1);

  const entitlements = await h.api.get('/api/entitlements');
  assert.equal(entitlements.status, 200);
  assert.equal(entitlements.body.plan.id, 'free');
  assert.equal(entitlements.body.quota.used, 1);
  assert.equal(entitlements.body.quota.limit, 1);
  assert.equal(entitlements.body.billingImplemented, false);

  // Usage rows belong to the learner: exported with the account, removed on deletion.
  const exported = await h.store.collectLearnerData('test-learner');
  assert.equal(exported.usage.length, 1);
  assert.equal(exported.usage[0].aiQuestions, 1);
  const removed = await h.store.deleteLearnerData('test-learner');
  assert.equal(removed.usage, 1);
  assert.equal(await h.store.getMonthlyUsage('test-learner', new Date().toISOString().slice(0, 7)), null);
});
