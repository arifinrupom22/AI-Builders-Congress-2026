/**
 * Two-instance verification against a local fake Supabase REST server.
 *
 * Usage: npm run verify:two-instance
 *
 * Starts one in-memory PostgREST-like server (records, material_passages,
 * storage objects, consume_rate_limit and claim_next_job RPCs) and two real
 * app processes pointed at it. Proves locally:
 *   - the rate limit is shared across two instances (alternating requests hit
 *     one count, then 429);
 *   - an upload on instance A is visible on instance B (shared storage);
 *   - an async reprocess job is claimed once through claim_next_job, finishes
 *     done on the shared store, and both instances can read its status;
 *   - neither instance logs the shared-limiter or shared-job fallback warning.
 *
 * This is a local integration test with a fake Supabase server. It does NOT
 * prove production state, real PostgreSQL concurrency or real Supabase RLS.
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = path.join(repoRoot, 'server');
const SERVICE_KEY = 'fake-service-role-key';

// ---- fake Supabase ---------------------------------------------------------
const records = [];
const passages = new Map();
const objects = new Map();
const rateWindows = new Map();
const stats = { rateLimitRpcCalls: 0, claimRpcCalls: 0 };
const claimWorkers = new Set();
const claimLog = [];

const json = (res, status, body) => {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(text);
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function matches(row, searchParams) {
  for (const [key, raw] of searchParams) {
    if (['select', 'order', 'on_conflict', 'limit', 'offset'].includes(key)) continue;
    if (raw.startsWith('eq.')) {
      if (String(row[key] ?? '') !== raw.slice(3)) return false;
    } else if (raw === 'is.null') {
      if (row[key] !== null && row[key] !== undefined) return false;
    } else if (raw.startsWith('in.(') && raw.endsWith(')')) {
      const values = raw.slice(4, -1).split(',').map((value) => value.replace(/^"|"$/g, ''));
      if (!values.includes(String(row[key] ?? ''))) return false;
    }
  }
  return true;
}

function sortRows(rows, order) {
  if (!order) return rows;
  const [column, direction] = order.split('.');
  const factor = direction === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[column] ?? '';
    const bv = b[column] ?? '';
    return av < bv ? -factor : av > bv ? factor : 0;
  });
}

function pickColumns(row, select) {
  if (!select || select === '*') return row;
  const columns = select.split(',').map((column) => column.trim()).filter(Boolean);
  return Object.fromEntries(columns.map((column) => [column, row[column]]));
}

const initialisedAt = Date.now();
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = req.method;

    if (pathname === '/storage/v1/bucket/materials' && method === 'GET') {
      return json(res, 200, { id: 'materials', name: 'materials', public: false, file_size_limit: 52428800 });
    }
    const objectPrefix = '/storage/v1/object/materials/';
    if (pathname.startsWith(objectPrefix)) {
      const objectPath = decodeURIComponent(pathname.slice(objectPrefix.length));
      if (method === 'POST') {
        objects.set(objectPath, await readBody(req));
        return json(res, 200, { Key: `materials/${objectPath}` });
      }
      if (method === 'GET') {
        const buffer = objects.get(objectPath);
        if (!buffer) return json(res, 404, { message: 'not found' });
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(buffer);
      }
      if (method === 'DELETE') {
        objects.delete(objectPath);
        return json(res, 200, {});
      }
    }
    if (pathname === '/storage/v1/object/list/materials' && method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const prefix = String(body.prefix ?? '');
      const names = [...objects.keys()]
        .filter((key) => key.startsWith(prefix + '/'))
        .map((key) => key.slice(prefix.length + 1).split('/')[0]);
      return json(res, 200, [...new Set(names)].map((name) => ({ name })));
    }

    if (pathname.startsWith('/rest/v1/rpc/')) {
      const fn = pathname.slice('/rest/v1/rpc/'.length);
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (fn === 'consume_rate_limit') {
        stats.rateLimitRpcCalls += 1;
        if (!body.p_bucket || !(body.p_window_ms >= 1)) return json(res, 400, { message: 'invalid rate-limit arguments' });
        const windowMs = Math.max(1, Math.floor(body.p_window_ms));
        const max = Math.max(1, Math.floor(body.p_max ?? 1));
        const start = Math.floor(Date.now() / windowMs) * windowMs;
        const key = `${body.p_bucket}:${start}`;
        const count = (rateWindows.get(key) ?? 0) + 1;
        rateWindows.set(key, count);
        return json(res, 200, [{ count, reset_at: start + windowMs, allowed: count <= max }]);
      }
      if (fn === 'claim_next_job') {
        stats.claimRpcCalls += 1;
        if (!body.p_worker_id) return json(res, 400, { message: 'invalid worker id' });
        const now = Date.now();
        const staleMs = Math.max(0, Number(body.p_stale_ms) || 600000);
        const stamp = new Date(now).toISOString();
        const jobs = records.filter((row) => row.collection === 'jobs');
        for (const row of jobs) {
          if (row.data?.status !== 'running') continue;
          const last = Date.parse(row.data.updatedAt || row.data.startedAt || row.data.createdAt || 0);
          if (Number.isFinite(last) && now - last >= staleMs) {
            row.data = { ...row.data, status: 'queued', error: 'worker_timeout', updatedAt: stamp };
            row.updated_at = stamp;
          }
        }
        const queued = jobs
          .filter((row) => row.data?.status === 'queued')
          .sort((a, b) => {
            const av = a.data?.createdAt ?? '';
            const bv = b.data?.createdAt ?? '';
            return av < bv ? -1 : av > bv ? 1 : String(a.id).localeCompare(String(b.id));
          })[0];
        if (!queued) return json(res, 200, null);
        const claimed = {
          ...queued.data,
          status: 'running',
          attempts: (Number(queued.data.attempts) || 0) + 1,
          workerId: body.p_worker_id,
          startedAt: stamp,
          updatedAt: stamp,
        };
        queued.data = claimed;
        queued.updated_at = stamp;
        claimWorkers.add(body.p_worker_id);
        claimLog.push({ id: claimed.id, workerId: body.p_worker_id });
        return json(res, 200, claimed);
      }
      return json(res, 404, { message: `function ${fn} not found` });
    }

    if (pathname === '/rest/v1/records' || pathname === '/rest/v1/material_passages') {
      const table = pathname.split('/').pop();
      const searchParams = url.searchParams;
      if (method === 'GET') {
        const rows = table === 'records' ? records : [...passages.values()];
        const filtered = rows.filter((row) => matches(row, searchParams));
        const ordered = table === 'records' ? sortRows(filtered, searchParams.get('order')) : filtered;
        const selected = ordered.map((row) => pickColumns(row, searchParams.get('select')));
        return json(res, 200, selected);
      }
      if (method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '[]');
        const rows = Array.isArray(body) ? body : [body];
        const stamp = new Date().toISOString();
        for (const row of rows) {
          if (table === 'records') {
            const index = records.findIndex((entry) => entry.collection === row.collection && entry.id === row.id);
            if (index >= 0) {
              records[index] = {
                ...records[index],
                ...row,
                created_at: row.created_at ?? records[index].created_at ?? stamp,
                updated_at: row.updated_at ?? stamp,
              };
            } else {
              records.push({ ...row, created_at: row.created_at ?? stamp, updated_at: row.updated_at ?? stamp });
            }
          } else {
            const key = `${row.material_id}:${row.position}`;
            const next = { created_at: stamp, ...(passages.get(key) ?? {}), ...row, updated_at: stamp };
            passages.set(key, next);
          }
        }
        res.writeHead(201);
        return res.end();
      }
      if (method === 'DELETE') {
        if (table === 'records') {
          for (let i = records.length - 1; i >= 0; i -= 1) if (matches(records[i], searchParams)) records.splice(i, 1);
        } else {
          for (const [key, row] of [...passages.entries()]) if (matches(row, searchParams)) passages.delete(key);
        }
        res.writeHead(204);
        return res.end();
      }
      if (method === 'PATCH') {
        const patch = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const rows = table === 'records' ? records : [...passages.values()];
        for (const row of rows) if (matches(row, searchParams)) Object.assign(row, patch);
        res.writeHead(204);
        return res.end();
      }
    }

    return json(res, 404, { message: `fake supabase: no route for ${method} ${pathname}` });
  } catch (err) {
    return json(res, 500, { message: err?.message ?? 'fake server error' });
  }
});

function canBind(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}
async function freePort(start) {
  for (let port = start; port < start + 200; port += 1) {
    if (await canBind(port)) return port;
  }
  throw new Error('No free port found.');
}

function startInstance(port, dataDir, name) {
  const logs = [];
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: serverDir,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'development',
      AUTH_MODE: 'local',
      LOG_LEVEL: 'warn',
      LEARNSPHERE_DATA_DIR: dataDir,
      SUPABASE_URL: fakeSupabaseUrl,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      SUPABASE_STORAGE_BUCKET: 'materials',
      LEARNSPHERE_AI_PROVIDER: 'none',
      LEARNSPHERE_AI_API_KEY: '',
      LEARNSPHERE_AI_MODEL: '',
      FIREBASE_PROJECT_ID: '',
      FIREBASE_CLIENT_EMAIL: '',
      FIREBASE_PRIVATE_KEY: '',
      LIVE_WEB: 'off',
      ILLUSTRATIONS: 'off',
      FIGURES: 'off',
      OCR: 'off',
      RATE_LIMIT_PER_MINUTE: '10',
      CORS_ALLOWED_ORIGINS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exited = null;
  child.stdout.on('data', (chunk) => logs.push(String(chunk)));
  child.stderr.on('data', (chunk) => logs.push(String(chunk)));
  child.once('exit', (code, signal) => {
    exited = { code, signal };
  });
  return { name, port, child, logs, getExited: () => exited, text: () => logs.join('') };
}

async function waitHealthy(instance, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const exit = instance.getExited();
    if (exit) throw new Error(`${instance.name} exited early (${JSON.stringify(exit)}):\n${instance.text().slice(-2000)}`);
    try {
      const res = await fetch(`http://127.0.0.1:${instance.port}/api/health`);
      if (res.status === 200) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${instance.name} did not become healthy:\n${instance.text().slice(-2000)}`);
}

async function stopInstance(instance) {
  if (!instance || instance.getExited()) return;
  instance.child.kill('SIGTERM');
  for (let i = 0; i < 30; i += 1) {
    if (instance.getExited()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  instance.child.kill('SIGKILL');
}

// ---- run the test ----------------------------------------------------------
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const fakePort = server.address().port;
const fakeSupabaseUrl = `http://127.0.0.1:${fakePort}`;
const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-two-instance-'));
const portA = await freePort(19501);
const portB = await freePort(portA + 1);
const instanceA = startInstance(portA, path.join(baseDir, 'a'), 'instance-A');
const instanceB = startInstance(portB, path.join(baseDir, 'b'), 'instance-B');
const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) throw new Error(`${name}: ${detail}`);
};

try {
  await Promise.all([waitHealthy(instanceA), waitHealthy(instanceB)]);
  check('both instances start on shared Supabase storage', true, `A=${portA}, B=${portB}`);

  // 1. Shared rate limit: 10 allowed across both, 11th rejected.
  const rateLearner = 'two-instance-rate';
  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    const port = i % 2 === 0 ? portA : portB;
    const res = await fetch(`http://127.0.0.1:${port}/api/config`, {
      headers: { 'x-learner-id': rateLearner },
    });
    await res.text();
    statuses.push(res.status);
  }
  const allowed = statuses.filter((status) => status === 200).length;
  const rejected = statuses.filter((status) => status === 429).length;
  check(
    'shared rate limit is enforced across two instances',
    allowed === 10 && rejected === 1,
    `10/min limit; statuses=${statuses.join(',')}; RPC calls=${stats.rateLimitRpcCalls}`,
  );
  check('rate-limit RPC was used by both instances', stats.rateLimitRpcCalls >= 11, `calls=${stats.rateLimitRpcCalls}`);

  // 2. Upload on A, visible on B.
  const jobLearner = 'two-instance-job';
  const text = `Shared queue test material ${Date.now()}. Photosynthesis converts light energy into glucose in green plants.`;
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/plain' }), 'two-instance.txt');
  const upload = await fetch(`http://127.0.0.1:${portA}/api/materials`, {
    method: 'POST',
    headers: { 'x-learner-id': jobLearner },
    body: form,
  });
  const uploaded = await upload.json();
  check('upload on instance A succeeds', upload.status === 201 && uploaded?.material?.id, `status=${upload.status}`);
  const listOnB = await fetch(`http://127.0.0.1:${portB}/api/materials`, { headers: { 'x-learner-id': jobLearner } });
  const listed = await listOnB.json();
  check(
    'instance B reads the upload from shared storage',
    listOnB.status === 200 && listed.materials?.some((material) => material.id === uploaded.material.id),
    `materials=${listed.materials?.length ?? 0}`,
  );

  // 3. Async reprocess job: enqueued on A, claimed once, done, readable from B.
  const queuedRes = await fetch(`http://127.0.0.1:${portA}/api/materials/${uploaded.material.id}/reprocess`, {
    method: 'POST',
    headers: { 'x-learner-id': jobLearner, 'content-type': 'application/json' },
    body: JSON.stringify({ async: true }),
  });
  const queued = await queuedRes.json();
  check('async reprocess enqueue returns 202 with a job', queuedRes.status === 202 && queued?.job?.id, `status=${queuedRes.status}`);
  let finalJob = null;
  for (let i = 0; i < 80; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const statusRes = await fetch(`http://127.0.0.1:${portB}/api/jobs/${queued.job.id}`, {
      headers: { 'x-learner-id': jobLearner },
    });
    const statusBody = await statusRes.json();
    finalJob = statusBody.job;
    if (finalJob?.status === 'done' || finalJob?.status === 'failed') break;
  }
  check(
    'job completes done and is readable from instance B',
    finalJob?.status === 'done' && finalJob?.result?.ok === true && finalJob?.attempts === 1,
    `status=${finalJob?.status} attempts=${finalJob?.attempts} result=${JSON.stringify(finalJob?.result)}`,
  );
  const jobRows = records.filter((row) => row.collection === 'jobs');
  check(
    'shared job is claimed exactly once through claim_next_job',
    jobRows.length === 1 && claimLog.filter((entry) => entry.id === queued.job.id).length === 1 && stats.claimRpcCalls >= 1,
    `claim RPC calls=${stats.claimRpcCalls}, workers=${[...claimWorkers].join(',')}`,
  );

  // 4. No silent in-memory fallback on either instance.
  const logs = instanceA.text() + instanceB.text();
  check(
    'no shared limiter or job-claim fallback warning logged',
    !/Shared rate limiter unavailable/i.test(logs) && !/Shared job claim RPC unavailable/i.test(logs),
    'checked both instance logs',
  );

  console.log('Two-instance verification (local fake Supabase, real app processes)');
  for (const entry of checks) console.log(`PASS  ${entry.name} — ${entry.detail}`);
  console.log('\nScope: local integration only. Production migration/RLS and PostgreSQL row-locking still need the deployed verification steps.');
  process.exitCode = 0;
} catch (err) {
  console.error('Two-instance verification FAILED');
  for (const entry of checks) console.error(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name} — ${entry.detail}`);
  console.error(String(err?.message ?? err));
  console.error('--- instance A log ---\n' + instanceA.text().slice(-2000));
  console.error('--- instance B log ---\n' + instanceB.text().slice(-2000));
  process.exitCode = 1;
} finally {
  await Promise.all([stopInstance(instanceA), stopInstance(instanceB)]);
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {});
}
void initialisedAt;
