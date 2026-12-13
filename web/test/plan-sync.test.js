import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPlanQueue,
  queuePlanStatus,
  readPlanQueue,
  replayPlanQueue,
} from '../src/lib/offline.js';

class Storage {
  constructor() {
    this.map = new Map();
  }
  get length() {
    return this.map.size;
  }
  key(index) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}

global.window = { localStorage: new Storage() };

function queue(learnerId, status, previousStatus = 'planned') {
  queuePlanStatus({ learnerId, planId: 'plan-1', taskId: 'task-1', status, previousStatus });
}

function planWith(status) {
  return { plan: { id: 'plan-1', days: [{ date: '2026-12-14', tasks: [{ id: 'task-1', status }] }] } };
}

function recorder() {
  const calls = [];
  return {
    calls,
    fetchPlan: async (planId) => {
      calls.push(['fetch', planId]);
      return planWith('planned');
    },
    setTaskStatus: async (planId, taskId, status) => {
      calls.push(['set', planId, taskId, status]);
      return {};
    },
  };
}

test('a change made offline stays queued while the browser is offline', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  const fake = recorder();
  const result = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
    isOnline: () => false,
  });
  assert.equal(result.stopped, true);
  assert.equal(result.remaining, 1);
  assert.equal(fake.calls.length, 0);
  assert.equal(readPlanQueue('learner-a').length, 1);
});

test('reconnecting applies the queued change once and clears it', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  const fake = recorder();
  const result = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
    isOnline: () => true,
  });
  assert.equal(result.applied, 1);
  assert.equal(result.conflicts, 0);
  assert.equal(result.remaining, 0);
  assert.equal(readPlanQueue('learner-a').length, 0);
  assert.deepEqual(
    fake.calls.filter((call) => call[0] === 'set'),
    [['set', 'plan-1', 'task-1', 'done']],
  );
});

test('newer server data is preserved and reported as a conflict', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done', 'planned');
  const writes = [];
  const result = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: async () => planWith('paused'),
    setTaskStatus: async (...args) => writes.push(args),
    isOnline: () => true,
  });
  assert.equal(result.applied, 0);
  assert.equal(result.conflicts, 1);
  assert.equal(writes.length, 0);
  assert.equal(readPlanQueue('learner-a').length, 0);
});

test('a task deleted on the server is a conflict, not a write', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  const writes = [];
  const result = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: async () => ({ plan: { id: 'plan-1', days: [{ tasks: [] }] } }),
    setTaskStatus: async (...args) => writes.push(args),
    isOnline: () => true,
  });
  assert.equal(result.conflicts, 1);
  assert.equal(writes.length, 0);
});

test('repeated online events cannot apply the same change twice', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  const fake = recorder();
  const first = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
  });
  const second = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
  });
  assert.equal(first.applied, 1);
  assert.equal(second.applied, 0);
  assert.equal(second.remaining, 0);
  assert.equal(fake.calls.filter((call) => call[0] === 'set').length, 1);
});

test('one pending action per task keeps the latest intention', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  queue('learner-a', 'paused');
  const fake = recorder();
  await replayPlanQueue({ learnerId: 'learner-a', fetchPlan: fake.fetchPlan, setTaskStatus: fake.setTaskStatus });
  const writes = fake.calls.filter((call) => call[0] === 'set');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][3], 'paused');
});

test('a failed sync keeps the queue and a later retry applies it', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  let online = false;
  const fake = recorder();
  const failed = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: async () => {
      throw new Error('offline');
    },
    setTaskStatus: fake.setTaskStatus,
    isOnline: () => online,
  });
  assert.equal(failed.stopped, true);
  assert.equal(readPlanQueue('learner-a').length, 1);

  online = true;
  const retried = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
    isOnline: () => online,
  });
  assert.equal(retried.applied, 1);
  assert.equal(readPlanQueue('learner-a').length, 0);
});

test('a failed status write keeps that entry for retry', async () => {
  clearPlanQueue('learner-a');
  queue('learner-a', 'done');
  const failed = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: async () => planWith('planned'),
    setTaskStatus: async () => {
      throw new Error('network');
    },
  });
  assert.equal(failed.stopped, true);
  assert.equal(failed.remaining, 1);
  assert.equal(readPlanQueue('learner-a').length, 1);

  const retried = await replayPlanQueue({
    learnerId: 'learner-a',
    fetchPlan: async () => planWith('planned'),
    setTaskStatus: async () => ({}),
  });
  assert.equal(retried.applied, 1);
});

test('one learner queue never syncs another learner data', async () => {
  clearPlanQueue('learner-a');
  clearPlanQueue('learner-b');
  queue('learner-a', 'done');
  const fake = recorder();
  const result = await replayPlanQueue({
    learnerId: 'learner-b',
    fetchPlan: fake.fetchPlan,
    setTaskStatus: fake.setTaskStatus,
  });
  assert.equal(result.applied, 0);
  assert.equal(fake.calls.length, 0);
  assert.equal(readPlanQueue('learner-a').length, 1);
  assert.equal(readPlanQueue('learner-b').length, 0);
});
