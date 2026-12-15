/**
 * Verify the actual byte sizes accepted by the local upload pipeline.
 *
 * Runs an isolated JSON-backed server and removes its temporary data directory
 * on exit. This does not write objects to Supabase Storage.
 *
 * Run: node scripts/verify-upload-size-matrix.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.VERIFY_MATRIX_PORT || 8805);
const BASE = `http://127.0.0.1:${PORT}`;
const MB = 1024 * 1024;
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-size-matrix-'));

function makeSmallPdf() {
  const content = 'BT /F1 12 Tf 72 720 Td (Upload size verification) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let file = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(file, 'latin1'));
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(file, 'latin1');
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) file += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

async function waitForHealth(server, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (server.exitCode !== null) return false;
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return true;
    } catch { /* server is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function upload(bytes, size) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), `matrix-${size}mb.pdf`);
  const started = Date.now();
  const response = await fetch(`${BASE}/api/materials`, {
    method: 'POST',
    headers: { 'x-learner-id': 'size-matrix' },
    body: form,
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body, ms: Date.now() - started };
}

const server = spawn(process.execPath, ['server/src/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    LEARNSPHERE_DATA_DIR: dataDir,
    AUTH_MODE: 'local',
    MAX_UPLOAD_MB: '50',
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    LEARNSPHERE_AI_PROVIDER: 'none',
    LEARNSPHERE_AI_API_KEY: '',
    LEARNSPHERE_AI_FALLBACK1_PROVIDER: '',
    LEARNSPHERE_AI_FALLBACK2_PROVIDER: '',
    LEARNSPHERE_AI_FALLBACK3_PROVIDER: '',
    LIVE_WEB: 'off',
    ILLUSTRATIONS: 'off',
    OCR: 'off',
    FIGURES: 'off',
    VISION: 'off',
    LOG_LEVEL: 'warn',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLog = '';
server.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
server.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });

try {
  if (!(await waitForHealth(server))) throw new Error(`Isolated server did not start.\n${serverLog}`);
  const configResponse = await fetch(`${BASE}/api/config`);
  const publicConfig = await configResponse.json();
  const cap = publicConfig.limits?.maxUploadBytes;
  console.log(`isolated /api/config cap: ${cap} bytes`);
  if (cap !== 50 * MB) throw new Error(`Expected a 50 MiB cap, received ${cap}`);

  const basePdf = makeSmallPdf();
  for (const [label, sizeBytes] of [
    ['10 MB', 10 * MB],
    ['20 MB', 20 * MB],
    ['30 MB', 30 * MB],
    ['40 MB', 40 * MB],
    ['49 MB', 49 * MB],
    ['50 MB', 50 * MB],
    ['50 MB + 1 byte', 50 * MB + 1],
  ]) {
    const bytes = Buffer.concat([basePdf, Buffer.alloc(sizeBytes - basePdf.length, 0x20)]);
    const result = await upload(bytes, label);
    const expected = sizeBytes <= 50 * MB ? 201 : 413;
    const actualSize = bytes.length;
    if (result.status !== expected) {
      throw new Error(`${label}: expected HTTP ${expected}, got ${result.status} (${result.body?.error?.code ?? 'no error code'})`);
    }
    console.log(`${label.padEnd(14)} bytes=${actualSize} HTTP ${result.status} ${result.body?.error?.code ?? result.body?.material?.status ?? ''} ${result.ms} ms`);
    const materialId = result.body?.material?.id;
    if (materialId) {
      const deleted = await fetch(`${BASE}/api/materials/${materialId}`, {
        method: 'DELETE',
        headers: { 'x-learner-id': 'size-matrix' },
      });
      if (!deleted.ok) throw new Error(`Could not remove isolated material ${materialId}`);
    }
  }
  const health = await fetch(`${BASE}/api/health`);
  if (!health.ok) throw new Error(`Health check after matrix failed: ${health.status}`);
  console.log('health after matrix: 200; every successful test document was removed');
} finally {
  server.kill();
  await fs.rm(dataDir, { recursive: true, force: true });
}
