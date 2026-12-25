/**
 * Server speech-to-text fallback.
 *
 * When browser recognition is missing, its speech service fails, or it ends
 * without a result, the page records a clip and sends it through `transcribe`.
 * These tests use fake recognizer and recorder objects to check that switch and
 * the transcript hand-off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { audioRecordingSupported, dictationSupported, startDictation } from '../src/lib/voice.js';

class FakeRecognition {
  constructor() {
    FakeRecognition.last = this;
    this.started = false;
    this.stopped = false;
    this.aborted = false;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
    this.onend?.();
  }
  abort() {
    this.aborted = true;
    this.onend?.();
  }
}

class FakeMediaRecorder {
  static isTypeSupported(type) {
    return /webm|ogg|mp4/.test(type);
  }
  constructor(stream, options = {}) {
    this.stream = stream;
    this.mimeType = options.mimeType ?? 'audio/webm';
    this.state = 'inactive';
    FakeMediaRecorder.last = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice-data-'.repeat(200)], { type: this.mimeType.split(';')[0] }) });
    this.onstop?.();
  }
}

function installWindow(t, { recognition = true } = {}) {
  const previous = globalThis.window;
  const track = {
    stopped: false,
    stop() {
      this.stopped = true;
    },
  };
  const fake = {
    SpeechRecognition: recognition ? FakeRecognition : undefined,
    MediaRecorder: FakeMediaRecorder,
    isSecureContext: true,
    navigator: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [track] }),
      },
    },
  };
  Object.defineProperty(fake, 'setTimeout', { get: () => globalThis.setTimeout });
  Object.defineProperty(fake, 'clearTimeout', { get: () => globalThis.clearTimeout });
  globalThis.window = fake;
  t.after(() => {
    globalThis.window = previous;
  });
  FakeRecognition.last = null;
  FakeMediaRecorder.last = null;
  return { fake, track };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

test('voice input is supported through MediaRecorder when browser recognition is missing', (t) => {
  installWindow(t, { recognition: false });
  assert.equal(audioRecordingSupported(), true);
  assert.equal(dictationSupported(), true);
});

test('a failed browser speech service falls back to recording and server transcription', async (t) => {
  const { track } = installWindow(t);
  const finals = [];
  const ends = [];
  const errors = [];
  let transcribing = 0;
  let sent = null;

  const controller = startDictation({
    language: 'bn-BD',
    onFinal: (text) => finals.push(text),
    onEnd: (text) => ends.push(text),
    onError: (message) => errors.push(message),
    onTranscribing: () => {
      transcribing += 1;
    },
    transcribe: async (blob, language) => {
      sent = { blob, language };
      return { text: 'সালোকসংশ্লেষণ কী?' };
    },
  });
  assert.ok(controller);
  FakeRecognition.last.onerror({ error: 'network' });
  await flush();

  const recorder = FakeMediaRecorder.last;
  assert.ok(recorder, 'recording started');
  assert.equal(recorder.state, 'recording');
  assert.deepEqual(errors, [], 'the browser speech error is not shown when fallback works');

  controller.stop();
  await flush();

  assert.ok(sent, 'the recording was sent for transcription');
  assert.equal(sent.language, 'bn-BD');
  assert.ok(sent.blob.size >= 512);
  assert.equal(transcribing, 1);
  assert.deepEqual(finals, ['সালোকসংশ্লেষণ কী?']);
  assert.deepEqual(ends, ['সালোকসংশ্লেষণ কী?']);
  assert.deepEqual(errors, []);
  assert.equal(track.stopped, true, 'the microphone is released');
});

test('a browser with no speech recognition records directly for the server', async (t) => {
  installWindow(t, { recognition: false });
  let sentLanguage = null;
  const finals = [];
  const ends = [];

  const controller = startDictation({
    language: 'en-US',
    transcribe: async (_blob, language) => {
      sentLanguage = language;
      return { text: 'Why is the sky blue?' };
    },
    onFinal: (text) => finals.push(text),
    onEnd: (text) => ends.push(text),
  });
  assert.ok(controller);
  await flush();
  assert.equal(FakeMediaRecorder.last.state, 'recording');

  controller.stop();
  await flush();

  assert.equal(sentLanguage, 'en-US');
  assert.deepEqual(finals, ['Why is the sky blue?']);
  assert.deepEqual(ends, ['Why is the sky blue?']);
});

test('a recognizer that ends with no result and no error falls back to recording', async (t) => {
  installWindow(t);
  const ends = [];
  const controller = startDictation({
    language: 'bn-BD',
    transcribe: async () => ({ text: 'সালোকসংশ্লেষণ কী?' }),
    onFinal() {},
    onEnd: (text) => ends.push(text),
  });
  assert.ok(controller);

  FakeRecognition.last.onend();
  await flush();
  assert.ok(FakeMediaRecorder.last, 'fallback recording started');
  assert.equal(FakeMediaRecorder.last.state, 'recording');

  controller.abort();
  await flush();
  assert.deepEqual(ends, ['']);
});

test('a failed server transcription reports its message and no transcript', async (t) => {
  installWindow(t, { recognition: false });
  const errors = [];
  const ends = [];
  const message = 'The speech-to-text service did not answer. Try again, or type the question instead.';

  const controller = startDictation({
    language: 'en-US',
    transcribe: async () => {
      throw new Error(message);
    },
    onError: (error) => errors.push(error),
    onEnd: (text) => ends.push(text),
  });
  assert.ok(controller);
  await flush();
  controller.stop();
  await flush();

  assert.deepEqual(errors, [message]);
  assert.deepEqual(ends, ['']);
});
