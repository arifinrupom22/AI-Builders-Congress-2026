/**
 * Upload capacity: the advertised limit must fit the machine that parses the
 * file. A 512 MB container cannot hold a 200 MB PDF in memory and then run
 * pdfjs and OCR on top of it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveUploadCapacity, containerMemoryLimitBytes, MIN_UPLOAD_BYTES } from '../src/uploadCapacity.js';

const MB = 1024 * 1024;

test('a 512 MB container advertises 50 MB, not the configured 200 MB', () => {
  const result = resolveUploadCapacity({ configuredBytes: 200 * MB, memoryLimitBytes: 512 * MB });
  assert.equal(result.maxBytes, 50 * MB);
  assert.equal(result.memoryLimited, true);
  assert.equal(result.configuredBytes, 200 * MB);
});

test('a large machine keeps the configured limit', () => {
  const result = resolveUploadCapacity({ configuredBytes: 200 * MB, memoryLimitBytes: 16 * 1024 * MB });
  assert.equal(result.maxBytes, 200 * MB);
  assert.equal(result.memoryLimited, false);
});

test('the limit never drops below the 10 MB minimum', () => {
  const result = resolveUploadCapacity({ configuredBytes: 200 * MB, memoryLimitBytes: 64 * MB });
  assert.equal(result.maxBytes, MIN_UPLOAD_BYTES);
});

test('without a memory reading the configured limit is used', () => {
  const result = resolveUploadCapacity({ configuredBytes: 200 * MB, memoryLimitBytes: null });
  assert.equal(result.maxBytes, 200 * MB);
  assert.equal(result.memoryLimited, false);
});

test('this process reports a positive memory limit', () => {
  const value = containerMemoryLimitBytes();
  assert.ok(Number.isFinite(value) && value > 0);
});
