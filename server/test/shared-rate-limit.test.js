/**
 * Shared PostgreSQL rate limiter: RPC success, graceful fallback to the
 * in-memory limiter, and migration safety.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSupabaseRateLimitStore } from '../src/middleware/sharedRateLimit.js';
import { rateLimit } from '../src/middleware/context.js';

function fakeRes() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = String(value);
    },
  };
}

function runLimiter(shared, req = { ip: '1.2.3.4', learnerId: 'learner-a' }) {
  const middleware = rateLimit({ windowMs: 60_000, max: 2, scope: 'learner', shared });
  const res = fakeRes();
  let error = null;
  let passed = false;
  middleware(req, res, (err) => {
    if (err) error = err;
    else passed = true;
  });
  return { res, getError: () => error, passed: () => passed };
}

test('shared limiter uses the PostgreSQL RPC count and rejects over the limit', async () => {
  let calls = 0;
  const shared = createSupabaseRateLimitStore({
    url: 'https://example.supabase.co',
    serviceRoleKey: 'secret',
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.match(url, /\/rest\/v1\/rpc\/consume_rate_limit$/);
      const body = JSON.parse(init.body);
      assert.equal(body.p_bucket, 'learner:learner-a');
      assert.equal(body.p_max, 2);
      return new Response(JSON.stringify([{ count: calls, reset_at: Date.now() + 30_000, allowed: calls <= 2 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const r1 = runLimiter(shared);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(r1.passed(), true);
  assert.equal(r1.res.headers['x-ratelimit-api-remaining'], '1');

  const r2 = runLimiter(shared);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(r2.passed(), true);
  assert.equal(r2.res.headers['x-ratelimit-api-remaining'], '0');

  const r3 = runLimiter(shared);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(r3.getError()?.status, 429);
  assert.equal(r3.getError()?.code, 'rate_limited');
  assert.equal(calls, 3);
});

test('missing or failing RPC falls back to the in-memory limiter', async () => {
  let warnings = 0;
  const shared = createSupabaseRateLimitStore({
    url: 'https://example.supabase.co',
    serviceRoleKey: 'secret',
    logger: { warn: () => { warnings += 1; } },
    fetchImpl: async () => new Response('function not found', { status: 404 }),
  });
  const shared2 = createSupabaseRateLimitStore({
    url: 'https://example.supabase.co',
    serviceRoleKey: 'secret',
    logger: { warn: () => { warnings += 1; } },
    fetchImpl: async () => new Response('function not found', { status: 404 }),
  });
  const middleware = rateLimit({ windowMs: 60_000, max: 1, scope: 'learner', shared });
  let lastError = null;
  for (let i = 0; i < 2; i += 1) {
    const res = fakeRes();
    await new Promise((resolve) => {
      middleware({ learnerId: 'u', ip: '1.1.1.1' }, res, (err) => {
        if (err) lastError = err;
        resolve();
      });
    });
  }
  assert.equal(lastError?.status, 429, 'in-memory fallback must still enforce the limit');
  assert.equal(warnings, 1, 'fallback warning is logged once, not per request');
  const missing = createSupabaseRateLimitStore({ url: '', serviceRoleKey: '' });
  assert.equal(missing, null);
  assert.equal(shared2 !== null, true);
});

test('shared rate-limit migration is additive and service-role-only', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/0002_shared_rate_limit.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.rate_limit_windows/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.rate_limit_windows from public, anon, authenticated/);
  assert.match(sql, /grant select, insert, update, delete on table public\.rate_limit_windows to service_role/);
  assert.match(sql, /create or replace function public\.consume_rate_limit/);
  assert.match(sql, /revoke all on function public\.consume_rate_limit\(text, integer, integer\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.consume_rate_limit\(text, integer, integer\) to service_role/);
  assert.doesNotMatch(sql, /\b(drop|truncate|alter table public\.records)\b/i);
});
