/**
 * Static Supabase security checks.
 *
 * These do not connect to production. They verify the committed SQL migrations
 * declare the deny-only security shape the app relies on, and that the
 * production check file stays read-only. Live RLS/grant state must be checked
 * separately with supabase/checks/production_readonly_checks.sql.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => fs.readFile(path.join(root, relative), 'utf8');

test('supabase migrations: RLS enabled and client roles revoked on application tables', async () => {
  const sql = (await read('supabase/migrations/0001_init.sql')).toLowerCase();
  assert.match(sql, /alter table public\.records\s+enable row level security;/);
  assert.match(sql, /alter table public\.material_passages\s+enable row level security;/);
  assert.match(sql, /revoke all on public\.records\s+from anon, authenticated;/);
  assert.match(sql, /revoke all on public\.material_passages\s+from anon, authenticated;/);
  assert.match(sql, /revoke all on public\.profiles\s+from anon, authenticated;/);
});

test('supabase migrations: no permissive policy grants client access', async () => {
  const sql = (await read('supabase/migrations/0001_init.sql')).toLowerCase();
  // Every create policy on public tables must be deny-only (using false).
  const policies = sql.match(/create policy[\s\S]*?;/g) ?? [];
  assert.ok(policies.length >= 2, 'expected at least the passages and storage deny policies');
  for (const policy of policies) {
    assert.match(policy, /false/, `policy is not deny-only: ${policy.slice(0, 120)}`);
    assert.doesNotMatch(policy, /for select\s+to\s+(anon|authenticated|public)/, 'select policy must not exist');
    assert.doesNotMatch(policy, /using \(true\)|with check \(true\)/, 'policy must not allow access');
  }
});

test('supabase migrations: private storage bucket and deny-only object policy', async () => {
  const sql = (await read('supabase/migrations/0001_init.sql')).toLowerCase();
  assert.match(sql, /insert into storage\.buckets \(id, name, public, file_size_limit\)\s*values \('materials', 'materials', false,/);
  assert.match(sql, /on conflict \(id\) do update\s+set public\s*=\s*false/);
  assert.match(sql, /create policy materials_client_deny on storage\.objects/);
  assert.match(sql, /using \(bucket_id = 'materials' and false\)/);
});

test('supabase migrations: profiles view uses security_invoker and service_role has least privilege', async () => {
  const sql = (await read('supabase/migrations/0001_init.sql')).toLowerCase();
  assert.match(sql, /view public\.profiles\s+with \(security_invoker = true\)/);
  assert.match(sql, /grant select, insert, update, delete on public\.records\s+to service_role;/);
  assert.match(sql, /grant select, insert, update, delete on public\.material_passages\s+to service_role;/);
  assert.match(sql, /grant select on public\.profiles\s+to service_role;/);
  assert.doesNotMatch(sql, /grant [^;]*(all|truncate)[^;]* to service_role/i);
});

test('supabase migrations: performance migration is additive only', async () => {
  const sql = (await read('supabase/migrations/0002_performance.sql')).toLowerCase();
  assert.match(sql, /create index if not exists records_collection_owner_updated_idx/);
  const body = sql.replace(/--.*$/gm, '');
  assert.doesNotMatch(body, /\b(drop|delete|update|alter|truncate|insert)\b/);
});

test('supabase migrations: shared job claim is additive and service-role-only', async () => {
  const sql = (await read('supabase/migrations/0004_shared_jobs.sql')).toLowerCase();
  assert.match(sql, /create or replace function public\.claim_next_job/);
  assert.match(sql, /security definer/);
  assert.match(sql, /for update skip locked/);
  assert.match(sql, /revoke all on function public\.claim_next_job\(text, integer\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.claim_next_job\(text, integer\) to service_role/);
  const body = sql.replace(/--.*$/gm, '');
  assert.doesNotMatch(body, /\b(drop|truncate|alter table|grant [^;]* to (anon|authenticated))\b/);
});

test('supabase production check file is read-only', async () => {
  const raw = await read('supabase/checks/production_readonly_checks.sql');
  const body = raw.replace(/--.*$/gm, '').toLowerCase();
  assert.match(body, /select /);
  // No writes or privilege changes. DML inside string literals is absent here,
  // so a plain keyword scan is safe for this file.
  assert.doesNotMatch(body, /\b(insert|update|delete|drop|alter|grant|revoke|truncate|create|merge|copy)\b/);
});
