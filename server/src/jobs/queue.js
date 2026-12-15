/**
 * Lightweight background job queue stored in the same collection driver as the
 * rest of the app (JSON locally, PostgreSQL `records` when Supabase is set).
 *
 * A job carries its learner id, so ownership checks apply when it is created
 * and when it is read through the API. `claimNextJob` increments attempts and
 * moves one queued row to running; `failJob` retries until maxAttempts. The
 * in-process worker is enough for one instance; multiple instances poll the
 * same shared collection because each claim is a write to shared storage.
 */
export function createJobQueue({
  store,
  logger = null,
  handlers = {},
  workerId = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  pollMs = 1000,
  handlerTimeoutMs = 180000,
} = {}) {
  let timer = null;
  let busy = false;

  async function processNext() {
    if (busy) return false;
    busy = true;
    try {
      const job = await store.claimNextJob(workerId);
      if (!job) return false;
      const handler = handlers[job.type];
      if (typeof handler !== 'function') {
        await store.finishJob(job.id, { status: 'failed', error: `No handler for job type: ${job.type}` });
        return true;
      }
      let timerId = null;
      try {
        const result = await Promise.race([
          Promise.resolve(handler(job)),
          new Promise((_, reject) => {
            timerId = setTimeout(() => reject(new Error(`Job timed out after ${handlerTimeoutMs} ms`)), handlerTimeoutMs);
            timerId.unref?.();
          }),
        ]);
        await store.finishJob(job.id, { status: 'done', result: result ?? null });
      } catch (err) {
        logger?.warn?.('background job failed', { jobId: job.id, type: job.type, message: err?.message ?? null });
        const updated = await store.failJob(job.id, { error: err?.message ?? 'job failed' });
        if (updated?.status === 'queued') kick();
      } finally {
        if (timerId) clearTimeout(timerId);
      }
      return true;
    } finally {
      busy = false;
    }
  }

  function kick() {
    setImmediate(async () => {
      try {
        while (await processNext()) {
          /* drain queued work */
        }
      } catch (err) {
        logger?.error?.('job worker error', { message: err?.message ?? null });
      }
    });
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => kick(), pollMs);
    timer.unref?.();
    kick();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function enqueue({ learnerId, type, payload = {}, maxAttempts = 2 }) {
    const job = await store.createJob({ learnerId, type, payload, maxAttempts });
    kick();
    return job;
  }

  return { enqueue, processNext, kick, start, stop };
}

export default createJobQueue;
