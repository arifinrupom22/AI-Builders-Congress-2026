import test from 'node:test';
import assert from 'node:assert/strict';
import { pauseSpeaking, resumeSpeaking, stopSpeaking } from '../src/lib/voice.js';

const calls = [];
const synth = {
  speaking: true,
  paused: false,
  pause() {
    calls.push('pause');
    this.paused = true;
  },
  resume() {
    calls.push('resume');
    this.paused = false;
  },
  cancel() {
    calls.push('cancel');
    this.speaking = false;
    this.paused = false;
  },
};

function SpeechSynthesisUtterance() {}

global.window = { speechSynthesis: synth, SpeechSynthesisUtterance };
global.SpeechSynthesisUtterance = SpeechSynthesisUtterance;

test('read-aloud can be paused, resumed and stopped', () => {
  calls.length = 0;
  synth.speaking = true;
  assert.equal(pauseSpeaking(), true);
  assert.equal(resumeSpeaking(), true);
  stopSpeaking();
  assert.deepEqual(calls, ['pause', 'resume', 'cancel']);
});

test('pause and resume report when there is nothing playing', () => {
  synth.speaking = false;
  synth.paused = false;
  assert.equal(pauseSpeaking(), false);
  assert.equal(resumeSpeaking(), false);
});
