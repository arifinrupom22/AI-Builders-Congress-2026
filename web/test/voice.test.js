import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeBanglish, preferredSpeechLanguage, transcriptSpeechLanguage } from '../src/lib/voice.js';

test('Auto recognises a romanised Bangla draft as Bangla speech', () => {
  assert.equal(looksLikeBanglish('photosynthesis ki vabe hoy'), true);
  assert.equal(preferredSpeechLanguage({ draft: 'photosynthesis ki vabe hoy', appLanguage: 'en' }), 'bn-BD');
  assert.equal(transcriptSpeechLanguage('photosynthesis ki vabe hoy'), 'bn-BD');
});

test('English draft stays English in the Bangla interface', () => {
  assert.equal(looksLikeBanglish('Explain photosynthesis in simple words'), false);
  assert.equal(preferredSpeechLanguage({ draft: 'Explain photosynthesis in simple words', appLanguage: 'bn' }), 'en-US');
  assert.equal(transcriptSpeechLanguage('Explain photosynthesis in simple words'), 'en-US');
});

test('Bangla script and short mixed-script questions choose Bengali speech', () => {
  assert.equal(transcriptSpeechLanguage('সালোকসংশ্লেষণ কী?'), 'bn-BD');
  assert.equal(transcriptSpeechLanguage('photosynthesis কীভাবে হয়?'), 'bn-BD');
});

test('ordinary English words that overlap with Banglish do not trigger Bangla recognition', () => {
  assert.equal(looksLikeBanglish('The material contains a diagram'), false);
});
