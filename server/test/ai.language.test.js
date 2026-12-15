/**
 * The answer must be in the language of the message it answers.
 *
 * The rule used to be applied to the whole conversation: a short follow-up took
 * the language of the previous turn, so an English "why does it matter?" after a
 * Bangla answer came back in Bangla, and a Bangla follow-up after an English
 * answer came back in English. Voice dictation feeds the same text into the same
 * endpoint, so this is the one place the rule has to hold for both.
 *
 * The provider is stubbed: no network, no quota.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher, needsEnglishRetry } from '../src/ai/teacher.js';
import { buildAnswerMessages, buildGeneralMessages, normaliseAnswerFormat } from '../src/ai/prompts.js';

const banglaQuestion = 'সালোক সংশ্লেষণ কী?';
const banglaAnswer =
  'সালোক সংশ্লেষণ হলো উদ্ভিদ সূর্যের আলো ব্যবহার করে খাদ্য তৈরি করার প্রক্রিয়া। এটি পাতার ক্লোরোফিলে ঘটে এবং অক্সিজেন ছাড়ে।';

function makeTeacher() {
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return { content: 'A stub answer that is long enough to look real. [S1]', providerId: 'stub' };
    },
  };
  const retrieval = {
    async search() {
      return {
        results: [],
        queryTerms: ['stub'],
        unknownTerms: [],
        knownTerms: 1,
        vocabularyOk: false,
        reason: 'too_many_unknown_terms',
        candidates: [],
        documentsSearched: 0,
        hasMaterials: false,
        searchedMaterialIds: [],
        minScore: 0.35,
        topK: 6,
        supported: false,
      };
    },
    async allPassages() {
      return [];
    },
  };
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });
  return { teacher, calls };
}

/** The answer-language line the model was actually given. */
function requestedLanguage(messages) {
  const user = messages[messages.length - 1].content;
  if (/Answer language: English/.test(user)) return 'en';
  if (/Answer language: Bangla/.test(user)) return 'bn';
  return null;
}

test('an English question is answered in English', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({ learnerId: 'l1', question: 'What is photosynthesis?', scope: 'general' });
  assert.equal(requestedLanguage(calls[0]), 'en');
});

test('a Bangla question is answered in Bangla', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({ learnerId: 'l1', question: banglaQuestion, scope: 'general' });
  assert.equal(requestedLanguage(calls[0]), 'bn');
});

test('an English follow-up after a Bangla answer is answered in English', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({
    learnerId: 'l1',
    question: 'Why does it matter?',
    scope: 'general',
    history: [
      { role: 'user', content: banglaQuestion },
      { role: 'assistant', content: banglaAnswer },
    ],
  });
  assert.equal(requestedLanguage(calls[0]), 'en');
});

test('a Bangla follow-up after an English answer is answered in Bangla', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({
    learnerId: 'l1',
    question: 'আরো বলো',
    scope: 'general',
    history: [
      { role: 'user', content: 'What is an algorithm?' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
  });
  assert.equal(requestedLanguage(calls[0]), 'bn');
});

test('Banglish stays Bangla even in an English conversation', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({
    learnerId: 'l1',
    question: 'aro bolo',
    scope: 'general',
    history: [
      { role: 'user', content: 'What is an algorithm?' },
      { role: 'assistant', content: 'An algorithm is a finite sequence of steps.' },
    ],
  });
  assert.equal(requestedLanguage(calls[0]), 'bn');
});

test('a wordless follow-up keeps the language of the turn it continues', async () => {
  const { teacher, calls } = makeTeacher();
  await teacher.answer({
    learnerId: 'l1',
    question: 'more',
    scope: 'general',
    history: [
      { role: 'user', content: banglaQuestion },
      { role: 'assistant', content: banglaAnswer },
    ],
  });
  assert.equal(requestedLanguage(calls[0]), 'bn');
});

test('an English question stays English even when the answer and its retry come back in Bangla', async () => {
  // A Bangla chapter in CONTEXT can beat the language rule twice. The answer
  // must still reach the student in English, so a failed retry is rewritten.
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      const isRewrite = /You translate a tutor's answer/.test(messages[0].content);
      if (isRewrite) {
        return {
          content: 'Stomata are small pores on a leaf that let gases in and out. [S1]',
          providerId: 'stub',
        };
      }
      return {
        content: 'স্টোমাটা হলো পাতার ছোট ছিদ্র, যা গ্যাস বিনিময়ের পথ হিসেবে কাজ করে। [S1]',
        providerId: 'stub',
      };
    },
  };
  const retrieval = {
    async search() {
      return {
        results: [
          {
            passageId: 'p1',
            materialId: 'm1',
            documentName: 'bangla.txt',
            pageNumber: 1,
            score: 5,
            matchedTerms: ['stomata'],
            text: 'পাতার স্টোমাটা হলো ছোট ছিদ্র, যা গ্যাস বিনিময়ের পথ হিসেবে কাজ করে।',
          },
        ],
        queryTerms: ['stomata'],
        unknownTerms: [],
        knownTerms: 1,
        vocabularyOk: true,
        reason: 'matched',
        candidates: [],
        documentsSearched: 1,
        hasMaterials: true,
        searchedMaterialIds: ['m1'],
        minScore: 0.35,
        topK: 6,
        supported: true,
      };
    },
    async allPassages() {
      return [{ id: 'p1', text: 'পাতার স্টোমাটা হলো ছোট ছিদ্র, যা গ্যাস বিনিময়ের পথ হিসেবে কাজ করে।' }];
    },
    async listMaterials() {
      return [{ id: 'm1', name: 'bangla.txt', status: 'ready' }];
    },
    async vocabulary() {
      return [];
    },
  };
  const teacher = createTeacher({
    retrieval,
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({
    learnerId: 'l1',
    question: 'What is the role of stomata in a leaf?',
    scope: 'all',
  });

  assert.equal(calls.length, 3, 'first answer, one retry, then one rewrite');
  assert.equal(needsEnglishRetry('en', result.answer), false);
  assert.match(result.answer, /Stomata are small pores/);
});

test('a short Bangla answer to an English question is retried, not shipped', () => {
  // Mostly Bangla with almost no English is a wrong-language answer, whatever
  // its length. A count-only rule let short Bangla answers through.
  assert.equal(needsEnglishRetry('en', 'সালোক সংশ্লেষণ একটি প্রক্রিয়া।'), true);
  assert.equal(needsEnglishRetry('en', 'Photosynthesis is how plants make food.'), false);
  assert.equal(needsEnglishRetry('en', 'Photosynthesis (সালোক সংশ্লেষণ) makes glucose.'), false);
  assert.equal(needsEnglishRetry('bn', 'সালোক সংশ্লেষণ একটি প্রক্রিয়া।'), false);
});

test('requested answer length changes the explanation depth without forcing sections', () => {
  const brief = buildGeneralMessages({ question: 'What is X?', mode: 'simple', length: 'brief', language: 'en' });
  const briefText = brief[brief.length - 1].content;
  assert.match(briefText, /80-120 words/);
  assert.match(briefText, /direct answer/);
  assert.match(briefText, /No preamble.*mandatory headings/);

  const standard = buildGeneralMessages({ question: 'What is X?', mode: 'simple', length: 'standard', language: 'en' });
  const standardText = standard[standard.length - 1].content;
  assert.match(standardText, /200-300 words/);
  assert.match(standardText, /define unfamiliar terms/);
  assert.match(standardText, /concrete example/);
  assert.doesNotMatch(standardText, /Practice question/);

  const detailed = buildGeneralMessages({ question: 'What is X?', mode: 'simple', length: 'detailed', language: 'en' });
  const detailedText = detailed[detailed.length - 1].content;
  assert.match(detailedText, /400-600 words/);
  assert.match(detailedText, /logical sequence/);
  assert.match(detailedText, /one useful example or worked case/);
  assert.match(detailedText, /do not add a practice question unless the student asked for one/);
});

test('a grounded answer keeps clear claim-level citations without a forced boundary section', () => {
  const messages = buildAnswerMessages({
    question: 'What is an algorithm?',
    passages: [
      {
        id: 'S1',
        documentName: 'algorithm.pdf',
        pageNumber: 2,
        heading: 'Basics',
        text: 'An algorithm is a finite sequence of steps.',
      },
    ],
    mode: 'simple',
    length: 'standard',
    language: 'en',
  });
  const text = messages[messages.length - 1].content;
  assert.match(text, /exact \[S#\] marker/);
  assert.match(text, /Keep markers next to the claim/);
  assert.doesNotMatch(text, /Beyond your material/);
});

test('the new section headings are translated in a Bangla answer', () => {
  const out = normaliseAnswerFormat('**Key points**\n- এক\n\n**Common mistake**\nভুল\n\n**Practice question**\nপ্রশ্ন?', 'bn');
  assert.match(out, /মূল পয়েন্ট/);
  assert.match(out, /সাধারণ ভুল/);
  assert.match(out, /অনুশীলন প্রশ্ন/);
  assert.doesNotMatch(out, /Key points|Common mistake|Practice question/);
});
