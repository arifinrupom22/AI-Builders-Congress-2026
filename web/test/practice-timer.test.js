/**
 * Practice timer, duration choice and single-submit rules.
 *
 * The page's countdown is driven by these functions, so every predefined
 * duration, the custom input and Unlimited are checked here with elapsed values
 * instead of waiting minutes in a browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRACTICE_TIMER_MAX_MINUTES,
  PRACTICE_TIMER_MINUTES,
  formatClock,
  isExpired,
  parseCustomMinutes,
  practiceTimerSeconds,
  remainingSeconds,
  resolvePracticeDuration,
  shouldAutoSubmit,
  timerAnnouncement,
} from '../src/lib/practiceTimer.js';

test('the predefined durations are exactly 1, 2, 3, 4, 5, 10 and 15 minutes', () => {
  assert.deepEqual(PRACTICE_TIMER_MINUTES, [1, 2, 3, 4, 5, 10, 15]);
  assert.deepEqual(PRACTICE_TIMER_MINUTES.map(practiceTimerSeconds), [60, 120, 180, 240, 300, 600, 900]);
});

test('nothing is selected by default: an empty choice is rejected', () => {
  for (const choice of ['', null, undefined]) {
    const result = resolvePracticeDuration(choice);
    assert.equal(result.ok, false);
    assert.equal(result.minutes, null);
    assert.match(result.message, /choose a practice duration/i);
  }
});

test('an unknown duration is rejected rather than sent to the server', () => {
  const result = resolvePracticeDuration('20');
  assert.equal(result.ok, false);
  assert.equal(result.minutes, null);
});

test('every predefined duration resolves to its own minute limit', () => {
  for (const minutes of PRACTICE_TIMER_MINUTES) {
    const result = resolvePracticeDuration(String(minutes));
    assert.equal(result.ok, true);
    assert.equal(result.minutes, minutes);
    assert.equal(practiceTimerSeconds(result.minutes), minutes * 60);
  }
});

test('Unlimited resolves to an untimed session', () => {
  const result = resolvePracticeDuration('unlimited');
  assert.equal(result.ok, true);
  assert.equal(result.minutes, null);
  assert.equal(practiceTimerSeconds(result.minutes), null);
  assert.equal(remainingSeconds(null, 500), null);
  assert.equal(isExpired(null, 500), false);
  assert.equal(shouldAutoSubmit({ limitSeconds: null, elapsedSeconds: 500 }), false);
});

test('custom duration accepts whole positive minutes up to the server limit', () => {
  for (const [typed, minutes] of [
    ['1', 1],
    ['25', 25],
    ['180', PRACTICE_TIMER_MAX_MINUTES],
    ['007', 7],
  ]) {
    const parsed = parseCustomMinutes(typed);
    assert.equal(parsed.ok, true, `${typed} should be accepted`);
    assert.equal(parsed.minutes, minutes);
    assert.equal(parseCustomMinutes(typed).message, '');

    const chosen = resolvePracticeDuration('custom', typed);
    assert.equal(chosen.ok, true);
    assert.equal(chosen.minutes, minutes);
  }
});

test('custom duration rejects empty, zero, negative, decimal and invalid input', () => {
  for (const typed of ['', '   ', '0', '00', '-5', '2.5', '2,5', 'abc', '10m', '1 0', '1e2', 'Infinity', '181', '999']) {
    const parsed = parseCustomMinutes(typed);
    assert.equal(parsed.ok, false, `"${typed}" should be rejected`);
    assert.equal(parsed.minutes, null);
    assert.ok(parsed.message.length > 0);

    const chosen = resolvePracticeDuration('custom', typed);
    assert.equal(chosen.ok, false);
    assert.equal(chosen.minutes, null);
  }
});

test('the custom validation message names the problem', () => {
  assert.match(parseCustomMinutes('').message, /enter a number of minutes/i);
  assert.match(parseCustomMinutes('0').message, /at least 1 minute/i);
  assert.match(parseCustomMinutes('-5').message, /whole minutes/i);
  assert.match(parseCustomMinutes('2.5').message, /whole minutes/i);
  assert.match(parseCustomMinutes('181').message, /180 minutes or fewer/i);
});

for (const [minutes, limit] of [
  [1, 60],
  [2, 120],
  [3, 180],
  [4, 240],
  [5, 300],
  [10, 600],
  [15, 900],
]) {
  test(`the ${minutes}-minute timer counts down and submits at exactly zero`, () => {
    assert.equal(remainingSeconds(limit, 0), limit);
    assert.equal(remainingSeconds(limit, 1), limit - 1);
    assert.equal(remainingSeconds(limit, limit - 1), 1);
    assert.equal(isExpired(limit, limit - 1), false);
    assert.equal(shouldAutoSubmit({ limitSeconds: limit, elapsedSeconds: limit - 1 }), false);

    assert.equal(remainingSeconds(limit, limit), 0);
    assert.equal(isExpired(limit, limit), true);
    assert.equal(shouldAutoSubmit({ limitSeconds: limit, elapsedSeconds: limit }), true);

    // Past the limit the display stops at zero rather than going negative.
    assert.equal(remainingSeconds(limit, limit + 30), 0);
  });
}

test('the timer submits once, and a manual submit closes the same gate', () => {
  const limit = 120;
  assert.equal(shouldAutoSubmit({ limitSeconds: limit, elapsedSeconds: limit }), true);
  assert.equal(
    shouldAutoSubmit({ limitSeconds: limit, elapsedSeconds: limit, alreadySent: true }),
    false,
    'an expired timer must not submit a second time',
  );
  assert.equal(
    shouldAutoSubmit({ limitSeconds: limit, elapsedSeconds: limit, submitting: true }),
    false,
    'a submit already in flight must not be repeated',
  );
});

test('a new practice session starts from its own limit, not an old elapsed time', () => {
  // The runner is remounted per quiz, so elapsed starts at 0 for the new paper.
  const oldLimit = 60;
  const oldElapsed = 60;
  assert.equal(isExpired(oldLimit, oldElapsed), true);

  const newLimit = 240;
  const newElapsed = 0;
  assert.equal(isExpired(newLimit, newElapsed), false);
  assert.equal(shouldAutoSubmit({ limitSeconds: newLimit, elapsedSeconds: newElapsed }), false);
});

test('the clock, one-minute reminder and time-up message match the remaining seconds', () => {
  assert.equal(formatClock(240), '4:00');
  assert.equal(formatClock(900), '15:00');
  assert.equal(formatClock(59), '0:59');
  assert.equal(formatClock(0), '0:00');
  assert.equal(timerAnnouncement(60), 'one_minute');
  assert.equal(timerAnnouncement(10), 'ten_seconds');
  assert.equal(timerAnnouncement(0), 'time_up');
  assert.equal(timerAnnouncement(61), null);
});
