import test from 'node:test';
import assert from 'node:assert/strict';
// Harness first: it pins the process to offline demo mode before config.js loads.
import { createHarness } from './helpers/harness.js';
import {
  audioMimeType,
  languageHint,
  transcribeVoice,
  VoiceTranscriptionError,
} from '../src/ai/transcribe.js';

const geminiSlot = {
  providerId: 'gemini',
  configured: true,
  apiKey: 'g-key',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  model: 'gemini-3-flash-preview',
};
const groqSlot = {
  providerId: 'groq',
  configured: true,
  apiKey: 'q-key',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'gpt-oss-120b',
};

test('recorder MIME types map to accepted audio formats and unknown types are rejected', () => {
  assert.equal(audioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(audioMimeType('audio/ogg;codecs=opus'), 'audio/ogg');
  assert.equal(audioMimeType('audio/mp4'), 'audio/mp4');
  assert.equal(audioMimeType('video/webm'), 'audio/webm');
  assert.equal(audioMimeType('text/plain'), null);
  assert.equal(audioMimeType(''), null);
});

test('speech language tags become short provider hints', () => {
  assert.equal(languageHint('bn-BD'), 'bn');
  assert.equal(languageHint('en-US'), 'en');
  assert.equal(languageHint('auto'), '');
});

test('Gemini audio transcription is preferred and strips quotes', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '"সালোকসংশ্লেষণ কী?"' }] } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const result = await transcribeVoice({
    aiConfig: { ...groqSlot, fallbacks: [geminiSlot] },
    audio: { buffer: Buffer.from('abc'), mime: 'audio/webm' },
    language: 'bn',
    fetchImpl,
    timeoutMs: 5000,
  });
  assert.equal(result.provider, 'gemini');
  assert.equal(result.text, 'সালোকসংশ্লেষণ কী?');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /gemini-3-flash-preview:generateContent/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.contents[0].parts[1].inline_data.mime_type, 'audio/webm');
  assert.equal(body.contents[0].parts[1].inline_data.data, Buffer.from('abc').toString('base64'));
  assert.match(body.contents[0].parts[0].text, /Bangla/);
});

test('Groq Whisper answers when Gemini transcription fails', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('generativelanguage')) {
      return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ text: ' Why is the sky blue?' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const result = await transcribeVoice({
    aiConfig: { ...geminiSlot, fallbacks: [groqSlot] },
    audio: { buffer: Buffer.from('abc'), mime: 'audio/webm' },
    language: 'en',
    fetchImpl,
    timeoutMs: 5000,
  });
  assert.equal(result.provider, 'groq');
  assert.equal(result.text, 'Why is the sky blue?');
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /api\.groq\.com\/openai\/v1\/audio\/transcriptions$/);
  assert.equal(calls[1].init.headers.authorization, 'Bearer q-key');
  assert.ok(calls[1].init.body instanceof FormData);
  assert.equal(calls[1].init.body.get('model'), 'whisper-large-v3-turbo');
  assert.equal(calls[1].init.body.get('language'), 'en');
});

test('no configured speech provider reports voice_unavailable instead of calling the network', async () => {
  await assert.rejects(
    transcribeVoice({
      aiConfig: { providerId: 'none', configured: false, fallbacks: [] },
      audio: { buffer: Buffer.from('abc'), mime: 'audio/webm' },
      fetchImpl: async () => {
        throw new Error('network must not be called');
      },
    }),
    (error) =>
      error instanceof VoiceTranscriptionError &&
      error.code === 'voice_unavailable' &&
      error.status === 503,
  );
});

test('the voice route validates the recording and reports unconfigured transcription', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const post = (form) =>
    fetch(`${h.api.baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: { 'x-learner-id': 'test-learner' },
      body: form,
    });

  const valid = new FormData();
  valid.append('audio', new Blob([new Uint8Array(1024)], { type: 'audio/webm' }), 'question.webm');
  valid.append('language', 'bn-BD');
  const configuredOff = await post(valid);
  assert.equal(configuredOff.status, 503);
  const offBody = await configuredOff.json();
  assert.equal(offBody.error.code, 'voice_unavailable');

  const missing = new FormData();
  missing.append('language', 'en-US');
  assert.equal((await post(missing)).status, 400);

  const wrongType = new FormData();
  wrongType.append('audio', new Blob(['hello'], { type: 'text/plain' }), 'note.txt');
  assert.equal((await post(wrongType)).status, 415);
});
