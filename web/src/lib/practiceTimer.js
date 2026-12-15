/**
 * Practice timer rules, kept out of the page so they can be tested without a
 * browser clock.
 *
 * The learner picks the duration. Nothing is selected for them, so a session
 * always starts from an explicit choice. These functions decide the numbers and
 * the single-submit rule:
 *   - the countdown starts from the chosen limit,
 *   - it expires at exactly 0 remaining, never before,
 *   - an expired timer submits once, and a manual submit closes the same gate,
 *   - a failed request lets the learner press Submit again, but time running
 *     out never sends the answers a second time.
 */

/** The predefined durations offered as buttons, in minutes. */
export const PRACTICE_TIMER_MINUTES = [1, 2, 3, 4, 5, 10, 15];

/** The server accepts whole minutes from 1 to 180. Custom input uses the same range. */
export const PRACTICE_TIMER_MAX_MINUTES = 180;

/**
 * Read a custom duration typed by the learner.
 *
 * Whole positive minutes only. Empty, zero, negative, decimal, fractional and
 * non-numeric input return a message that says what to change.
 *
 * @returns {{ ok: true, minutes: number, message: '' } | { ok: false, minutes: null, message: string }}
 */
export function parseCustomMinutes(input) {
  const text = String(input ?? '').trim();
  if (!text) {
    return { ok: false, minutes: null, message: 'Enter a number of minutes, or choose another option.' };
  }
  if (!/^\d+$/.test(text)) {
    return {
      ok: false,
      minutes: null,
      message: 'Use whole minutes only. Decimals, minus signs, letters and spaces are not allowed.',
    };
  }
  const minutes = Number(text);
  if (!Number.isSafeInteger(minutes)) {
    return { ok: false, minutes: null, message: 'Enter a whole number of minutes.' };
  }
  if (minutes < 1) {
    return { ok: false, minutes: null, message: 'Enter at least 1 minute.' };
  }
  if (minutes > PRACTICE_TIMER_MAX_MINUTES) {
    return {
      ok: false,
      minutes: null,
      message: `Enter ${PRACTICE_TIMER_MAX_MINUTES} minutes or fewer.`,
    };
  }
  return { ok: true, minutes, message: '' };
}

/**
 * Turn the chosen option into a limit for the quiz request.
 *
 * `choice` is '' (nothing chosen), 'unlimited', 'custom', or a preset number as
 * a string. An empty choice is an error: the learner must pick a duration
 * before a practice session starts. Unlimited returns a null limit, which the
 * server stores as an untimed quiz.
 *
 * @returns {{ ok: boolean, minutes: number | null, message: string }}
 */
export function resolvePracticeDuration(choice, customMinutes = '') {
  if (!choice) {
    return { ok: false, minutes: null, message: 'Choose a practice duration before you start.' };
  }
  if (choice === 'unlimited') {
    return { ok: true, minutes: null, message: '' };
  }
  if (choice === 'custom') {
    const parsed = parseCustomMinutes(customMinutes);
    return parsed.ok
      ? { ok: true, minutes: parsed.minutes, message: '' }
      : { ok: false, minutes: null, message: parsed.message };
  }
  const minutes = Number(choice);
  if (!PRACTICE_TIMER_MINUTES.includes(minutes)) {
    return { ok: false, minutes: null, message: 'Choose a practice duration before you start.' };
  }
  return { ok: true, minutes, message: '' };
}

/** Seconds a stored minute limit represents, or null for untimed. */
export function practiceTimerSeconds(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 60);
}

/** What is left of the limit, never below zero. Null when untimed. */
export function remainingSeconds(limitSeconds, elapsedSeconds) {
  if (!Number.isFinite(limitSeconds) || limitSeconds <= 0) return null;
  const elapsed = Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0;
  return Math.max(0, limitSeconds - Math.max(0, elapsed));
}

/** True only when a timed quiz has reached its limit. */
export function isExpired(limitSeconds, elapsedSeconds) {
  const left = remainingSeconds(limitSeconds, elapsedSeconds);
  return left !== null && left === 0;
}

/** "m:ss", used for both the countdown and the limit. */
export function formatClock(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

/**
 * Whether the answers should be sent now.
 *
 * `alreadySent` is the caller's own latch. It is cleared after a failed request
 * so the learner can press Submit again, and left set after a successful one.
 * Time expiring twice, or a learner pressing Submit at the same moment, cannot
 * produce two submissions.
 */
export function shouldAutoSubmit({ limitSeconds, elapsedSeconds, alreadySent = false, submitting = false }) {
  if (alreadySent || submitting) return false;
  return isExpired(limitSeconds, elapsedSeconds);
}

/** The spoken reminder that belongs to this second, or null. */
export function timerAnnouncement(remaining) {
  if (remaining === 60) return 'one_minute';
  if (remaining === 10) return 'ten_seconds';
  if (remaining === 0) return 'time_up';
  return null;
}
