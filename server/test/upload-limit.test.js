/**
 * The upload ceiling: this deployment runs on a 512 MB instance, so 50 MB is
 * the hard maximum. The app must never advertise more than it can take.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
// The harness pins AUTH_MODE=local before it loads config, so it must be the
// first import; a static config import here would read the deployment .env.
import { createHarness } from './helpers/harness.js';

const { config } = await import('../src/config.js');
const { HARD_MAX_UPLOAD_BYTES, clampToHardMax } = await import('../src/uploadCapacity.js');

const MB = 1024 * 1024;

test('the advertised upload limit never exceeds the 50 MB ceiling', () => {
  assert.equal(HARD_MAX_UPLOAD_BYTES, 50 * MB);
  assert.equal(config.upload.hardMaxBytes, 50 * MB);
  assert.ok(config.upload.maxBytes <= 50 * MB);
  assert.ok(config.upload.configuredMaxBytes <= 50 * MB);
  const publicLimits = config.publicConfig().limits;
  assert.equal(publicLimits.maxUploadBytes, config.upload.maxBytes);
  assert.equal(publicLimits.hardMaxUploadBytes, 50 * MB);
});

test('a larger MAX_UPLOAD_MB is clamped instead of advertised', () => {
  assert.equal(clampToHardMax(1024 * MB), 50 * MB);
  assert.equal(clampToHardMax(200 * MB), 50 * MB);
  assert.equal(clampToHardMax(20 * MB), 20 * MB);
});

test('a file above the limit is refused with the real limit in the message', async (t) => {
  const h = await createHarness({ env: { upload: { maxBytes: 2 * MB } } });
  t.after(() => h.close());

  const big = await h.api.upload('big.txt', Buffer.from('a'.repeat(3 * MB)), { mimeType: 'text/plain' });
  assert.equal(big.status, 413);
  assert.equal(big.body.error.code, 'payload_too_large');
  assert.match(big.body.error.message, /2 MB/);

  // Nothing was created, so the failed upload leaves no half record behind.
  const list = await h.api.get('/api/materials');
  assert.equal(list.body.materials.length, 0);
});
