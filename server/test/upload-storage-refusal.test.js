/**
 * A storage bucket that refuses the bytes must not leave anything behind.
 *
 * The record is created before the raw file is written, so a refusal used to
 * leave a library entry that could never be opened. This checks the cleanup and
 * the answer the student sees, with a store that fails on purpose.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
// The harness pins the test environment before config is loaded.
import { createHarness } from './helpers/harness.js';

const { config } = await import('../src/config.js');
const { ingestMaterial } = await import('../src/documents/ingest.js');
const { uploadLimitMb } = await import('../src/uploadCapacity.js');

const MB = 1024 * 1024;

/** The smallest store ingestMaterial needs before it gives up. */
function failingStore(error) {
  const created = [];
  const deleted = [];
  return {
    created,
    deleted,
    store: {
      countMaterials: async () => 0,
      findMaterialByHash: async () => null,
      createMaterial: async (patch) => {
        const record = { id: 'mat-1', status: 'processing', ...patch };
        created.push(record);
        return record;
      },
      saveRaw: async () => {
        throw error;
      },
      deleteMaterial: async (id) => {
        const index = created.findIndex((row) => row.id === id);
        if (index !== -1) created.splice(index, 1);
        deleted.push(id);
        return true;
      },
    },
  };
}

const logger = { info() {}, warn() {}, debug() {}, error() {} };
const retrieval = { invalidate: async () => {} };

test('a bucket refusal answers 413 and removes the half-created record', async () => {
  const tooLarge = new Error('The storage bucket refused a 30.0 MB object: EntityTooLarge');
  tooLarge.code = 'storage_payload_too_large';
  const { store, created, deleted } = failingStore(tooLarge);

  await assert.rejects(
    ingestMaterial({
      store,
      retrieval,
      config,
      logger,
      learnerId: 'learner-1',
      buffer: Buffer.from('A short note that would never reach the bucket.'),
      filename: 'note.txt',
      mimeType: 'text/plain',
    }),
    (err) => {
      assert.equal(err.status, 413);
      assert.equal(err.code, 'storage_payload_too_large');
      assert.match(err.message, /storage refused/i);
      return true;
    },
  );

  assert.equal(created.length, 0, 'no material record may remain');
  assert.deepEqual(deleted, ['mat-1']);
});

test('any other storage failure answers 503 and also removes the record', async () => {
  const { store, created, deleted } = failingStore(new Error('connection reset'));
  await assert.rejects(
    ingestMaterial({
      store,
      retrieval,
      config,
      logger,
      learnerId: 'learner-1',
      buffer: Buffer.from('A short note that would never reach the bucket.'),
      filename: 'note.txt',
      mimeType: 'text/plain',
    }),
    (err) => {
      assert.equal(err.status, 503);
      assert.equal(err.code, 'storage_error');
      return true;
    },
  );
  assert.equal(created.length, 0);
  assert.deepEqual(deleted, ['mat-1']);
});

test('the limit quoted in a refusal is the same number everywhere', async () => {
  const h = await createHarness({ env: { upload: { maxBytes: 20 * MB } } });
  try {
    // /api/config is what the upload panel prints; multer is what refuses the
    // file. Both must be the same number, and the message must repeat it.
    const publicConfig = await h.api.get('/api/config');
    const advertised = publicConfig.body.limits.maxUploadBytes;
    assert.equal(advertised, 20 * MB);
    assert.equal(uploadLimitMb(advertised), 20);

    const big = await h.api.upload('big.txt', Buffer.from('a'.repeat(21 * MB)), { mimeType: 'text/plain' });
    assert.equal(big.status, 413);
    assert.match(big.body.error.message, /20 MB/);
    assert.equal(big.body.error.details.maxUploadBytes, advertised);

    const meta = await h.api.get('/api/materials/meta/options');
    assert.equal(meta.body.maxUploadBytes, advertised);
  } finally {
    await h.close();
  }
});
