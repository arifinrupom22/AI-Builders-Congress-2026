/**
 * Dictation watchdog.
 *
 * A recognizer that fires neither `result` nor `end` leaves the microphone open
 * and the Speak button stuck. These tests use a fake recognizer and fake timers
 * to check that the attempt ends with a readable message instead.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startDictation } from '../src/lib/voice.js';

class FakeRecognition {
  constructor() {
    FakeRecognition.last = this;
    this.aborted = false;
    this.started = false;
  }
  start() {
    this.started = true;
  }
  abort() {
    this.aborted = true;
    this.onend?.();
  }
}

function installWindow(t) {
  const previous = globalThis.window;
  const fake = {
    SpeechRecognition: FakeRecognition,
    isSecureContext: true,
    navigator: {},
  };
  // Timers are read from the global each call, so the test's mock timers apply.
  Object.defineProperty(fake, 'setTimeout', { get: () => globalThis.setTimeout });
  Object.defineProperty(fake, 'clearTimeout', { get: () => globalThis.clearTimeout });
  globalThis.window = fake;
  t.after(() => {
    globalThis.window = previous;
  });
  return fake;
}

test('a recognizer that never answers ends with a timeout message', (t) => {
  installWindow(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const errors = [];
  const ends = [];
  const recognition = startDictation({
    language: 'bn-BD',
    onError: (message) => errors.push(message),
    onEnd: (text) => ends.push(text),
  });
  assert.ok(recognition, 'the recognizer started');
  assert.equal(recognition.started, true);
  assert.equal(errors.length, 0, 'nothing is reported before the timeout');

  t.mock.timers.tick(15000);

  assert.deepEqual(errors, ['No speech was heard in time. Tap Speak and try again, or type the question.']);
  assert.deepEqual(ends, ['']);
  assert.equal(FakeRecognition.last.aborted, true, 'the microphone is released');
});

test('a finished transcript reaches the caller and is not auto-sent', (t) => {
  installWindow(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const finals = [];
  const ends = [];
  startDictation({
    language: 'bn-BD',
    onFinal: (text) => finals.push(text),
    onEnd: (text) => ends.push(text),
  });

  const recognition = FakeRecognition.last;
  recognition.onresult({
    resultIndex: 0,
    results: [Object.assign([{ transcript: 'সালোকসংশ্লেষণ কী?' }], { isFinal: true })],
  });
  recognition.onend();

  assert.deepEqual(finals, ['সালোকসংশ্লেষণ কী?']);
  assert.deepEqual(ends, ['সালোকসংশ্লেষণ কী?']);

  // The watchdog was cleared with the result, so nothing fires later.
  t.mock.timers.tick(20000);
  assert.deepEqual(ends, ['সালোকসংশ্লেষণ কী?']);
});

test('the recognizer keeps the most confident alternative', (t) => {
  installWindow(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const finals = [];
  startDictation({
    language: 'bn-BD',
    onFinal: (text) => finals.push(text),
    onEnd() {},
  });

  const recognition = FakeRecognition.last;
  recognition.onresult({
    resultIndex: 0,
    results: [
      Object.assign(
        [
          { transcript: 'সালোকসংশ্লেষণ কী', confidence: 0.42 },
          { transcript: 'সালোকসংশ্লেষণ কী?', confidence: 0.91 },
        ],
        { isFinal: true },
      ),
    ],
  });
  recognition.onend();

  assert.deepEqual(finals, ['সালোকসংশ্লেষণ কী?']);
});
