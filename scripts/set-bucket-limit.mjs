/**
 * Read or set the Supabase Storage bucket's per-object size limit.
 *
 * The app's own upload cap is the smaller of MAX_UPLOAD_MB and the bucket's
 * `file_size_limit`, so a 20 MB bucket makes the app advertise 20 MB no matter
 * what the environment says. This script reads or raises that bucket setting.
 *
 * Usage:
 *   node scripts/set-bucket-limit.mjs              # print the current limit
 *   node scripts/set-bucket-limit.mjs 50           # set it to 50 MB
 *
 * Credentials come from the repo-root .env (SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY) and are never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) dotenv.config({ path: envFile, quiet: true });

const baseUrl = String(process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
const bucket = String(process.env.SUPABASE_STORAGE_BUCKET ?? 'materials').trim() || 'materials';

if (!baseUrl || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env');
  process.exit(1);
}

const headers = { apikey: key, Authorization: `Bearer ${key}` };
const url = `${baseUrl}/storage/v1/bucket/${encodeURIComponent(bucket)}`;

async function read() {
  const response = await fetch(url, { headers });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`GET bucket failed (${response.status}): ${JSON.stringify(body)}`);
  return body;
}

const current = await read();
console.log(
  JSON.stringify(
    {
      bucket,
      fileSizeLimitBytes: current?.file_size_limit ?? null,
      fileSizeLimitMb: current?.file_size_limit ? Math.round(current.file_size_limit / 1024 / 1024) : null,
      public: current?.public ?? null,
      allowedMimeTypes: current?.allowed_mime_types ?? null,
    },
    null,
    1,
  ),
);

const wantedMb = Number.parseInt(process.argv[2] ?? '', 10);
if (!Number.isFinite(wantedMb) || wantedMb <= 0) process.exit(0);
if (wantedMb > 500) {
  console.error('A bucket limit above 500 MB is not supported by this plan.');
  process.exit(1);
}

const wantedBytes = wantedMb * 1024 * 1024;
const response = await fetch(url, {
  method: 'PUT',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    id: bucket,
    name: bucket,
    public: Boolean(current?.public),
    file_size_limit: wantedBytes,
    allowed_mime_types: current?.allowed_mime_types ?? null,
  }),
});
const text = await response.text();
if (!response.ok) {
  console.error(`PUT bucket failed (${response.status}): ${text.slice(0, 300)}`);
  process.exit(1);
}

const after = await read();
console.log(`set file_size_limit to ${after?.file_size_limit} bytes (${wantedMb} MB)`);
if (after?.file_size_limit !== wantedBytes) {
  console.error('The bucket did not keep the new limit.');
  process.exit(1);
}
