/**
 * Upload capacity derived from the machine that has to parse the file.
 *
 * The upload is held in memory and then parsed by pdfjs. A packed PDF can need
 * two to three times its byte size while it is open, and OCR adds a worker on
 * top. Advertising the configured `MAX_UPLOAD_MB` on a small container would
 * invite a file that kills the process, so the served limit is the smaller of:
 *
 *   - the configured maximum, and
 *   - a share of the memory this process is actually allowed to use.
 *
 * The share is deliberately small (10%). It is a ceiling, not a promise that
 * every file at that size will parse on every plan.
 */
import fs from 'node:fs';
import os from 'node:os';

export const MIN_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MEMORY_SHARE = 0.1;
export const ROUND_BYTES = 5 * 1024 * 1024;
/**
 * The product ceiling. This deployment runs on a 512 MB Render instance, where
 * a PDF much above 50 MB cannot be held in memory and parsed reliably. The
 * limit is therefore a hard maximum, not a default: a larger MAX_UPLOAD_MB is
 * clamped and reported, never advertised.
 */
export const HARD_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * One way to print an upload limit, used by multer, the validator and any
 * message that quotes the number. Rounding in two places gave a file refused at
 * 20.5 MB a message that said 21 MB in one route and 20 MB in another.
 */
export function uploadLimitMb(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value / (1024 * 1024));
}

/** The largest upload this product may ever advertise or accept. */
export function clampToHardMax(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return HARD_MAX_UPLOAD_BYTES;
  return Math.min(value, HARD_MAX_UPLOAD_BYTES);
}


const CGROUP_V2 = '/sys/fs/cgroup/memory.max';
const CGROUP_V1 = '/sys/fs/cgroup/memory/memory.limit_in_bytes';

function readLimitFile(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    if (!raw || raw === 'max') return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * The memory ceiling of this process.
 *
 * A container often reports the host's total memory through `os.totalmem()`,
 * which is why the cgroup limit is checked first. `process.constrainedMemory()`
 * covers Node versions that expose the same fact directly.
 */
export function containerMemoryLimitBytes() {
  try {
    if (typeof process.constrainedMemory === 'function') {
      const constrained = process.constrainedMemory();
      if (Number.isFinite(constrained) && constrained > 0) return constrained;
    }
  } catch {
    /* fall through to the cgroup files */
  }
  const v2 = readLimitFile(CGROUP_V2);
  if (v2) return v2;
  const v1 = readLimitFile(CGROUP_V1);
  // cgroup v1 reports a huge sentinel when no limit is set.
  if (v1 && v1 < 1024 ** 4) return v1;
  try {
    return os.totalmem();
  } catch {
    return null;
  }
}

/**
 * The largest upload this process should accept.
 *
 * @param {{configuredBytes:number, memoryLimitBytes?:number|null, share?:number, minimumBytes?:number}} input
 * @returns {{maxBytes:number, configuredBytes:number, memoryLimitBytes:number|null, memoryLimited:boolean}}
 */
export function resolveUploadCapacity({
  configuredBytes,
  memoryLimitBytes = null,
  share = MEMORY_SHARE,
  minimumBytes = MIN_UPLOAD_BYTES,
}) {
  const configured = Number.isFinite(configuredBytes) && configuredBytes > 0 ? configuredBytes : minimumBytes;
  if (!Number.isFinite(memoryLimitBytes) || memoryLimitBytes <= 0) {
    return { maxBytes: configured, configuredBytes: configured, memoryLimitBytes: null, memoryLimited: false };
  }

  const budget = memoryLimitBytes * share;
  const rounded = Math.floor(budget / ROUND_BYTES) * ROUND_BYTES;
  const safe = Math.max(minimumBytes, rounded);
  const maxBytes = Math.min(configured, safe);
  return {
    maxBytes,
    configuredBytes: configured,
    memoryLimitBytes,
    memoryLimited: maxBytes < configured,
  };
}
