/**
 * Learner-scoped offline data.
 *
 * The service worker caches only the public app shell. Private study data is
 * kept here under a key that includes the active learner id, so two profiles on
 * one browser never read each other's cached material, decks or plans.
 *
 * Snapshots are read-only copies. Writes are never replayed automatically unless
 * they are small, idempotent plan-task status changes; those are checked against
 * the current server value before they are applied.
 */
const PREFIX = 'learnsphere.offline.v1';
const MAX_QUEUE = 50;

const snapshotKey = (learnerId, name) => `${PREFIX}:${learnerId}:snapshot:${name}`;
const queueKey = (learnerId) => `${PREFIX}:${learnerId}:plan-queue`;

function safeRead(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeWrite(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Quota or private mode: offline support is lost, the online app still works.
    return false;
  }
}

/** Store a learner's latest successful response for offline reading. */
export function saveSnapshot(learnerId, name, data) {
  if (!learnerId || !name || data === undefined) return false;
  return safeWrite(snapshotKey(learnerId, name), {
    savedAt: new Date().toISOString(),
    data,
  });
}

export function readSnapshot(learnerId, name) {
  if (!learnerId || !name) return null;
  const entry = safeRead(snapshotKey(learnerId, name));
  if (!entry?.data) return null;
  return entry;
}

export function clearSnapshots(learnerId) {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(`${PREFIX}:${learnerId}:`)) window.localStorage.removeItem(key);
    }
  } catch {
    /* storage is unavailable */
  }
}

/** Queue one plan-task status change made without a connection. */
export function queuePlanStatus({ learnerId, planId, taskId, status, previousStatus, queuedAt }) {
  if (!learnerId || !planId || !taskId || !status) return false;
  const list = safeRead(queueKey(learnerId)) ?? [];
  const entry = {
    planId,
    taskId,
    status,
    previousStatus: previousStatus ?? null,
    queuedAt: queuedAt ?? new Date().toISOString(),
  };
  // One pending action per task: a later tap replaces the earlier intention.
  const next = [...list.filter((item) => !(item.planId === planId && item.taskId === taskId)), entry].slice(
    -MAX_QUEUE,
  );
  return safeWrite(queueKey(learnerId), next);
}

export function readPlanQueue(learnerId) {
  const list = safeRead(queueKey(learnerId));
  return Array.isArray(list) ? list : [];
}

/** Replace the pending list, or remove the key when nothing is left. */
function writePlanQueue(learnerId, list) {
  if (list.length === 0) {
    clearPlanQueue(learnerId);
    return;
  }
  safeWrite(queueKey(learnerId), list);
}

/**
 * Replay the queued plan changes against the server.
 *
 * Only idempotent status changes are replayed, one per task. Each entry stores
 * the status it was based on, so a task that changed on another device is
 * reported as a conflict instead of overwritten. A failed request keeps the
 * remaining entries for the next attempt; an applied or conflicted entry is
 * removed immediately, so a repeated online event cannot apply it twice.
 *
 * @returns {{applied:number, conflicts:number, remaining:number, stopped:boolean}}
 */
export async function replayPlanQueue({
  learnerId,
  fetchPlan,
  setTaskStatus,
  // Node also defines `navigator`, but without `onLine`; only an explicit false
  // means the browser knows it is offline.
  isOnline = () => navigator?.onLine !== false,
}) {
  const queue = readPlanQueue(learnerId);
  const idle = { applied: 0, conflicts: 0, remaining: 0, stopped: false };
  if (queue.length === 0) return idle;
  // A queue is only useful once the browser says a connection is back.
  if (!isOnline()) return { applied: 0, conflicts: 0, remaining: queue.length, stopped: true };

  let applied = 0;
  let conflicts = 0;
  let pending = [...queue];

  while (pending.length > 0) {
    const action = pending[0];
    let current;
    try {
      current = await fetchPlan(action.planId);
    } catch {
      writePlanQueue(learnerId, pending);
      return { applied, conflicts, remaining: pending.length, stopped: true };
    }

    const task = (current?.plan?.days ?? [])
      .flatMap((day) => day.tasks ?? [])
      .find((entry) => entry.id === action.taskId);

    // A missing task or a changed status means the server moved on. Keep its
    // value and report the conflict; never write over newer data.
    if (!task || (action.previousStatus && task.status !== action.previousStatus)) {
      conflicts += 1;
      pending = pending.slice(1);
      writePlanQueue(learnerId, pending);
      continue;
    }

    try {
      await setTaskStatus(action.planId, action.taskId, action.status);
    } catch {
      writePlanQueue(learnerId, pending);
      return { applied, conflicts, remaining: pending.length, stopped: true };
    }
    applied += 1;
    pending = pending.slice(1);
    writePlanQueue(learnerId, pending);
  }

  clearPlanQueue(learnerId);
  return { applied, conflicts, remaining: 0, stopped: false };
}

export function clearPlanQueue(learnerId) {
  try {
    window.localStorage.removeItem(queueKey(learnerId));
  } catch {
    /* nothing to clear */
  }
}

export function isNetworkError(error) {
  return error?.status === 0 || error?.code === 'network_error';
}
