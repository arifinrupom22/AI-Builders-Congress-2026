/**
 * Background job queue: ownership, async reprocess through the API, retries,
 * and export/deletion of job rows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { createCore } from './helpers/harness.js';
import { createJobQueue } from '../src/jobs/queue.js';
import { createStore } from '../src/storage/store.js';
import { JsonCollection } from '../src/storage/jsonCollection.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const TEXT = 'Photosynthesis converts light energy into chemical energy stored in glucose in green plants.';

async function upload(h, learnerId = 'test-learner') {
  const res = await h.api.upload('notes.txt', Buffer.from(TEXT, 'utf8'), { mimeType: 'text/plain', learnerId });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

test('async reprocess queues a job, completes it, and stays learner-scoped', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const material = await upload(h);

  const queued = await h.api.post(`/api/materials/${material.id}/reprocess`, { async: true });
  assert.equal(queued.status, 202, JSON.stringify(queued.body));
  assert.ok(queued.body.job?.id);
  assert.equal(queued.body.job.learnerId, 'test-learner');

  let job = null;
  for (let i = 0; i < 80; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    const status = await h.api.get(`/api/jobs/${queued.body.job.id}`);
    assert.equal(status.status, 200);
    job = status.body.job;
    if (job.status === 'done' || job.status === 'failed') break;
  }
  assert.equal(job.status, 'done', JSON.stringify(job));
  assert.equal(job.attempts, 1);
  assert.equal(job.result.ok, true);
  assert.ok(job.result.passageCount >= 1);

  const listed = await h.api.get('/api/jobs');
  assert.equal(listed.status, 200);
  assert.ok(listed.body.jobs.some((entry) => entry.id === job.id));

  // Another learner cannot see or use the job.
  const foreign = await h.api.get(`/api/jobs/${job.id}`, 'other-learner');
  assert.equal(foreign.status, 404);

  // Job rows are exported and deleted with the learner's account.
  const exported = await h.store.collectLearnerData('test-learner');
  assert.equal(exported.jobs.length, 1);
  const removed = await h.store.deleteLearnerData('test-learner');
  assert.equal(removed.jobs, 1);
});

test('a failed job is retried and ends failed after maxAttempts', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  let runs = 0;
  const queue = createJobQueue({
    store: core.store,
    logger: core.logger,
    handlers: {
      flaky: async () => {
        runs += 1;
        throw new Error(`boom-${runs}`);
      },
    },
  });
  const job = await queue.enqueue({ learnerId: 'learner-j', type: 'flaky', payload: {}, maxAttempts: 2 });
  // First run happens via kick(); wait for both attempts to drain.
  for (let i = 0; i < 60; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const current = await core.store.getJob(job.id, 'learner-j');
    if (current.status === 'failed') break;
  }
  const final = await core.store.getJob(job.id, 'learner-j');
  assert.equal(final.status, 'failed');
  assert.equal(final.attempts, 2);
  assert.match(final.error, /boom-/);
  assert.equal(runs, 2);
  queue.stop();
});

test('claimNextJob uses the atomic Supabase RPC when available, with a collection fallback', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-jobs-rpc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let rpcCalls = 0;
  let rpcMode = 'job';
  let warnings = 0;
  const rpcCallsSeen = [];
  const adapters = {
    client: {
      async rpc(fn, args) {
        rpcCalls += 1;
        rpcCallsSeen.push({ fn, args });
        if (rpcMode === 'throw') throw new Error('function not found');
        if (rpcMode === 'empty') return null;
        return {
          id: '11111111-1111-4111-8111-111111111111',
          learnerId: 'learner-rpc',
          type: 'reprocess_material',
          payload: { materialId: '22222222-2222-4222-8222-222222222222' },
          status: 'running',
          attempts: 1,
          workerId: args.p_worker_id,
        };
      },
    },
    collections: (name) => new JsonCollection(path.join(dir, `${name}.json`), []),
  };
  const logger = { warn: () => { warnings += 1; }, debug: () => {}, info: () => {}, error: () => {} };
  const store = await createStore({ dataDir: dir, logger, adapters });

  const claimed = await store.claimNextJob('worker-A');
  assert.equal(claimed.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(claimed.workerId, 'worker-A');
  assert.equal(rpcCallsSeen[0].fn, 'claim_next_job');
  assert.equal(rpcCallsSeen[0].args.p_worker_id, 'worker-A');
  assert.ok(rpcCallsSeen[0].args.p_stale_ms >= 1000);

  rpcMode = 'empty';
  assert.equal(await store.claimNextJob('worker-B'), null, 'an empty queue is not a reason to fall back');
  assert.equal(rpcCalls, 2);

  // Missing migration: log once, then claim through the collection.
  const queued = await store.createJob({ learnerId: 'learner-fallback', type: 'reprocess_material', payload: {} });
  rpcMode = 'throw';
  const fallback = await store.claimNextJob('worker-C');
  assert.equal(fallback.id, queued.id);
  assert.equal(fallback.status, 'running');
  await store.claimNextJob('worker-D');
  assert.equal(warnings, 1, 'fallback warning is logged once');
});

test('an unknown job type fails without crashing the worker', async (t) => {
  const core = await createCore();
  t.after(() => core.close());
  const queue = createJobQueue({ store: core.store, logger: core.logger, handlers: {} });
  const job = await queue.enqueue({ learnerId: 'learner-k', type: 'mystery', payload: {} });
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const current = await core.store.getJob(job.id, 'learner-k');
    if (current.status === 'failed') break;
  }
  const final = await core.store.getJob(job.id, 'learner-k');
  assert.equal(final.status, 'failed');
  assert.match(final.error, /No handler/);
  queue.stop();
});
