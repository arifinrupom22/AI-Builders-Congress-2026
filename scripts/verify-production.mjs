/**
 * Read-only production verification (Supabase REST checks).
 *
 * Usage: node scripts/verify-production.mjs [--url https://your-app.example]
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment or
 * repo-root .env. This script does NOT write rows, apply migrations, or change
 * grants/RLS. It checks:
 *   - the 0002 rate-limit table is reachable;
 *   - the consume_rate_limit and claim_next_job functions exist (calls them
 *     with invalid arguments, which raise before any write);
 *   - optionally, the deployed app's /api/health and /api/config say auth is
 *     required and no live AI key is exposed.
 *
 * Full RLS/grant/function-attribute verification still requires running
 * supabase/checks/production_readonly_checks.sql in the Supabase SQL editor.
 */
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const appUrl = argValue('--url');

const supabaseUrl = String(process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

if (!supabaseUrl || !key) {
  console.error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then rerun.');
  console.error('No production checks were run.');
  process.exit(2);
}

const checks = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    checks.push({ name, ok: true, detail });
  } catch (err) {
    checks.push({ name, ok: false, detail: err?.message ?? String(err) });
  }
}

async function request(pathname, init = {}) {
  const response = await fetch(`${supabaseUrl}${pathname}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, text };
}

await check('0002 migration: rate_limit_windows table is reachable', async () => {
  const res = await request('/rest/v1/rate_limit_windows?select=bucket&limit=1');
  if (res.status !== 200) throw new Error(`GET rate_limit_windows returned ${res.status}: ${res.text.slice(0, 160)}`);
  return 'table exists (row contents are not shown)';
});

await check('0002 migration: consume_rate_limit function exists', async () => {
  // Invalid empty bucket raises before any insert; a missing function is 404.
  const res = await request('/rest/v1/rpc/consume_rate_limit', {
    method: 'POST',
    body: JSON.stringify({ p_bucket: '', p_window_ms: 60000, p_max: 1 }),
  });
  if (res.status === 404) throw new Error('function not found — apply 0002_shared_rate_limit.sql');
  if (res.status === 400 || res.status === 200) return `function exists (invalid-argument probe returned ${res.status}; no write)`;
  throw new Error(`unexpected status ${res.status}: ${res.text.slice(0, 160)}`);
});

await check('0003 migration: claim_next_job function exists', async () => {
  // Invalid/empty worker id raises before touching any row; missing is 404.
  const res = await request('/rest/v1/rpc/claim_next_job', {
    method: 'POST',
    body: JSON.stringify({ p_worker_id: '', p_stale_ms: 600000 }),
  });
  if (res.status === 404) throw new Error('function not found — apply 0003_shared_jobs.sql');
  if (res.status === 400 || res.status === 200) return `function exists (invalid-argument probe returned ${res.status}; no write)`;
  throw new Error(`unexpected status ${res.status}: ${res.text.slice(0, 160)}`);
});

if (appUrl) {
  const base = String(appUrl).replace(/\/+$/, '');
  await check('app /api/health is 200', async () => {
    const res = await fetch(`${base}/api/health`);
    const body = await res.json().catch(() => null);
    if (res.status !== 200) throw new Error(`health returned ${res.status}`);
    return `version=${body?.version ?? '?'} environment=${body?.environment ?? '?'}`;
  });
  await check('app /api/config requires accounts and exposes no service key', async () => {
    const res = await fetch(`${base}/api/config`);
    const body = await res.json().catch(() => null);
    if (res.status !== 200) throw new Error(`config returned ${res.status}`);
    const text = JSON.stringify(body ?? {});
    if (body?.auth?.mode !== 'required') throw new Error(`auth.mode=${body?.auth?.mode} (expected required)`);
    if (key && text.includes(key)) throw new Error('service-role key appears in /api/config response');
    if (/service_role|SUPABASE_SERVICE_ROLE_KEY/i.test(text)) throw new Error('server-only key name appears in /api/config');
    return `auth.mode=required provider=${body?.ai?.providerId ?? '?'} store=${body?.auth?.store ?? '?'}`;
  });
}

for (const entry of checks) {
  console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name} — ${entry.detail}`);
}
console.log('\nRead-only checks only. Now run supabase/checks/production_readonly_checks.sql in the Supabase SQL editor for RLS, grants and function attributes.');
process.exit(checks.every((entry) => entry.ok) ? 0 : 1);
