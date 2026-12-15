/**
 * Upload-limit check at real sizes.
 *
 * Boots the real server on a temporary data directory and uploads:
 *   - a small real PDF,
 *   - a near-limit PDF (about 45 MB),
 *   - a file above the 50 MB ceiling,
 *   - a corrupted PDF,
 *   - a password-protected PDF.
 *
 * The near-limit fixture carries real pages plus one large unreferenced stream,
 * so the byte ceiling, multer, the timeout and the pipeline are exercised at
 * the real size. It is not a 45 MB scan of dense pictures: that needs a real
 * scanned file and a 512 MB Render instance to be meaningful.
 *
 * Run: node scripts/verify-upload-limits.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.VERIFY_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const MB = 1024 * 1024;

const TEXT = [
  'Photosynthesis converts light energy into chemical energy stored in glucose inside chloroplasts.',
  'The Calvin cycle fixes carbon dioxide using ATP and NADPH produced by the light reactions.',
  'Cellular respiration releases energy from glucose and produces ATP, carbon dioxide and water.',
  'Chlorophyll is the green pigment that absorbs light most strongly in blue and red light.',
];

function makePdf({ pages, padBytes = 0, encrypted = false, corrupt = false }) {
  if (corrupt) return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\n', 'latin1');

  const objs = [];
  const push = (body) => {
    objs.push(body);
    return objs.length; // object number
  };

  let catalogNum = 0;
  let pagesNum = 0;
  // Reserve 1 and 2 for catalog and page tree.
  objs.push('');
  objs.push('');

  const fontNum = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const pageNums = [];
  for (const text of pages) {
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT\n/F1 11 Tf\n15 TL\n72 720 Td\n(${escaped}) Tj\nET`;
    const contentNum = push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    const pageNum = push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${contentNum} 0 R >>`,
    );
    pageNums.push(pageNum);
  }
  catalogNum = 1;
  pagesNum = 2;
  objs[0] = `<< /Type /Catalog /Pages ${pagesNum} 0 R >>`;
  objs[1] = `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNums.length} >>`;

  if (padBytes > 0) {
    // One large unreferenced stream. It adds real bytes to the file without
    // making pdfjs decode a giant image.
    const line = 'A'.repeat(999);
    const filler = `${line}\n`.repeat(Math.max(1, Math.floor(padBytes / (line.length + 1))));
    push(`<< /Length ${filler.length} >>\nstream\n${filler}\nendstream`);
  }

  let encryptNum = 0;
  if (encrypted) {
    encryptNum = push(
      '<< /Filter /Standard /V 1 /R 2 /O <000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f> ' +
        '/U <000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f> /P -4 >>',
    );
  }

  let file = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((body, index) => {
    offsets[index + 1] = Buffer.byteLength(file, 'latin1');
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(file, 'latin1');
  file += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= objs.length; n += 1) {
    file += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  }
  file += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogNum} 0 R`;
  if (encryptNum) file += ` /Encrypt ${encryptNum} 0 R /ID [<00112233445566778899aabbccddeeff><00112233445566778899aabbccddeeff>]`;
  file += ` >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

async function waitForHealth(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function upload(name, buffer, mimeType = 'application/pdf') {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), name);
  const startedAt = Date.now();
  const res = await fetch(`${BASE}/api/materials`, {
    method: 'POST',
    headers: { 'x-learner-id': 'limit-check' },
    body: form,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return {
    status: res.status,
    code: body?.error?.code ?? null,
    message: body?.error?.message ?? null,
    material: body?.material ?? null,
    pages: body?.material?.pageCount ?? null,
    passages: body?.material?.passageCount ?? null,
    ms: Date.now() - startedAt,
    mb: +(buffer.length / MB).toFixed(1),
  };
}

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-limit-'));
const server = spawn(process.execPath, ['server/src/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    LEARNSPHERE_DATA_DIR: dataDir,
    AUTH_MODE: 'local',
    MAX_UPLOAD_MB: '50',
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
server.stdout.on('data', (chunk) => {
  serverLog += chunk.toString();
});
server.stderr.on('data', (chunk) => {
  serverLog += chunk.toString();
});

const results = [];
try {
  if (!(await waitForHealth())) {
    throw new Error(`The server did not become healthy. Log:\n${serverLog}`);
  }

  const configRes = await fetch(`${BASE}/api/config`);
  const publicConfig = await configRes.json();
  results.push({ name: 'advertised limit', status: configRes.status, mb: null, message: JSON.stringify(publicConfig.limits ?? {}) });
  console.log('advertised upload limit:', publicConfig.limits?.maxUploadBytes, 'bytes');

  const small = await upload('small-real.pdf', makePdf({ pages: [TEXT[0], TEXT[1]] }));
  results.push({ name: 'small real PDF', ...small });

  // Just under whatever the server advertises: this is the size the pipeline
  // must actually complete, not merely accept.
  const capMb = Math.floor((publicConfig.limits?.maxUploadBytes ?? 0) / MB);
  if (capMb > 1) {
    const within = await upload(
      'within-limit.pdf',
      makePdf({ pages: TEXT, padBytes: Math.max(0, (capMb - 1) * MB) }),
    );
    results.push({ name: `within limit (${capMb - 1} MB)`, ...within });
  }

  const near = await upload('near-limit.pdf', makePdf({ pages: TEXT, padBytes: 45 * MB }));
  results.push({ name: 'near-limit PDF (45 MB)', ...near });

  const over = await upload('over-limit.pdf', makePdf({ pages: [TEXT[0]], padBytes: 51 * MB }));
  results.push({ name: 'above 50 MB', ...over });

  const corrupt = await upload('corrupt.pdf', makePdf({ corrupt: true }));
  results.push({ name: 'corrupted PDF', ...corrupt });

  const locked = await upload('locked.pdf', makePdf({ pages: [TEXT[0]], encrypted: true }));
  results.push({ name: 'password-protected PDF', ...locked });

  const fake = await upload('notes.pdf', Buffer.from('This is a plain text file, not a PDF.', 'utf8'));
  results.push({ name: 'text renamed .pdf', ...fake });

  // The server must still answer after every one of those.
  const health = await fetch(`${BASE}/api/health`);
  results.push({ name: 'health after all uploads', status: health.status, message: '' });

  // Remove everything this run created, including rows a restart left behind.
  const listRes = await fetch(`${BASE}/api/materials`, { headers: { 'x-learner-id': 'limit-check' } });
  const list = await listRes.json().catch(() => ({ materials: [] }));
  for (const material of list.materials ?? []) {
    await fetch(`${BASE}/api/materials/${material.id}`, {
      method: 'DELETE',
      headers: { 'x-learner-id': 'limit-check' },
    });
  }
} catch (err) {
  results.push({ name: 'run', status: 'error', message: err.message });
} finally {
  server.kill();
  await fs.rm(dataDir, { recursive: true, force: true });
}

for (const result of results) {
  const size = result.mb !== undefined && result.mb !== null ? `${result.mb} MB` : '';
  console.log(
    `${String(result.name).padEnd(28)} status=${result.status} ${size}`.trimEnd() +
      (result.pages !== undefined && result.pages !== null ? ` pages=${result.pages} passages=${result.passages}` : '') +
      (result.ms ? ` ${result.ms} ms` : '') +
      (result.code ? ` code=${result.code}` : '') +
      (result.message ? ` :: ${result.message}` : ''),
  );
}
if (serverLog.trim()) console.log('--- server log ---\n' + serverLog.trim());
