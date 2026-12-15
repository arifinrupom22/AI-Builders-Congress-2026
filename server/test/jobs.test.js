/**
 * Background job queue: ownership, async reprocess through the API, retries,
 * and export/deletion of job rows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';
import { createCore } from './helpers/harness.js';
import { createJobQueue } from '../src/jobs/queue.js';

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
