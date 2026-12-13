import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clearPlanQueue,
  queuePlanStatus,
  readPlanQueue,
  readSnapshot,
  saveSnapshot,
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

test('offline snapshots are learner-scoped', () => {
  saveSnapshot('learner-a', 'plans', { plans: [{ id: 'a' }] });
  saveSnapshot('learner-b', 'plans', { plans: [{ id: 'b' }] });
  assert.deepEqual(readSnapshot('learner-a', 'plans').data, { plans: [{ id: 'a' }] });
  assert.deepEqual(readSnapshot('learner-b', 'plans').data, { plans: [{ id: 'b' }] });
  assert.equal(readSnapshot('learner-c', 'plans'), null);
});

test('a pending task status keeps only the latest intention', () => {
  clearPlanQueue('learner-a');
  queuePlanStatus({
    learnerId: 'learner-a',
    planId: 'p1',
    taskId: 't1',
    status: 'done',
    previousStatus: 'planned',
  });
  queuePlanStatus({
    learnerId: 'learner-a',
    planId: 'p1',
    taskId: 't1',
    status: 'paused',
    previousStatus: 'planned',
  });
  const queue = readPlanQueue('learner-a');
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, 'paused');
  assert.equal(queue[0].previousStatus, 'planned');
  assert.equal(readPlanQueue('learner-b').length, 0);
});

test('the service worker never caches API responses', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  assert.doesNotMatch(sw, /cache\.addAll\(\[\s*'\/api/);
});

test('the web app manifest is valid and has install icons', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url);
  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(sizes.includes('192x192'));
  assert.ok(sizes.includes('512x512'));
});
