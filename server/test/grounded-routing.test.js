/**
 * Regressions for questions that judges actually ask about uploaded notes:
 *   - task words ("formula", "introduced", "four real-life applications") must
 *     not block retrieval when the concept itself is in the notes,
 *   - two question sentences split on the sentence boundary, not on an "and"
 *     inside the second question,
 *   - "Summarise the main concepts of the document" in Material + AI mode
 *     quotes the uploaded notes instead of returning a generic explanation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createHarness } from './helpers/harness.js';
import { createTeacher } from '../src/ai/teacher.js';
import { splitMultiPartQuestion } from '../src/ai/multiPart.js';

const DOC = `Mechatronics is the synergistic integration of mechanical engineering, electronics, control engineering, computer science and information technology.
The term mechatronics was coined by Tetsuro Mori in 1969 in Japan.
Basic elements of a mechatronic system
1. Mechanical system
2. Sensor
3. Actuator
4. Controller
5. Microprocessor
An open-loop control system is a system in which the control action is independent of the output. A washing machine is an example of an open-loop control system.
A closed-loop control system is a system in which the control action depends on the output through feedback. A room air conditioner is an example of a closed-loop control system.
The error signal is the difference between the reference value and the measured value: Error Signal = Reference Value - Measured Value.
A sensor measures a physical quantity such as temperature or pressure and converts it into an electrical signal.
An actuator converts an electrical signal into physical motion. A servo motor is an example of an actuator.
Real-life applications of mechatronics
1. Industrial automation
2. Medical devices
3. Automotive systems
4. Home appliances
5. Robotics
`;

async function upload(h) {
  const res = await h.api.upload('mechatronics-notes.txt', Buffer.from(DOC, 'utf8'), { mimeType: 'text/plain' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.material;
}

test('a formula question is answered from the notes, not refused for the word "formula"', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  const res = await h.api.post('/api/chat', {
    question: 'What is the formula for the error signal?',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.match(res.body.answer, /Reference Value/i);
});

test('a compound question split by "?" keeps its two question parts intact', () => {
  const split = splitMultiPartQuestion('What is mechatronics? Who introduced the term and in which year?');
  assert.equal(split.isMultiPart, true);
  assert.deepEqual(split.parts, ['What is mechatronics?', 'Who introduced the term and in which year?']);
});

test('a two-part question with task words is grounded with citations', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  const res = await h.api.post('/api/chat', {
    question: 'What is mechatronics? Who introduced the term and in which year?',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.match(res.body.answer, /Tetsuro Mori/i);
  assert.match(res.body.answer, /1969/);
});

test('"four real-life applications" is grounded in the notes', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  const res = await h.api.post('/api/chat', {
    question: 'Give four real-life applications of mechatronics from the notes.',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded');
  assert.ok(res.body.citations.length > 0);
  assert.match(res.body.answer, /Industrial automation/i);
  assert.match(res.body.answer, /Medical devices/i);
});

test('a why/need question and a "simple words" question are grounded in the notes', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  const why = await h.api.post('/api/chat', {
    question: 'Why does a closed-loop system need feedback?',
    scope: 'material',
  });
  assert.equal(why.status, 200);
  assert.equal(why.body.kind, 'grounded', JSON.stringify(why.body));
  assert.ok(why.body.citations.length > 0);
  assert.match(why.body.answer, /feedback/i);

  const simple = await h.api.post('/api/chat', {
    question: 'Explain the error signal in simple words.',
    scope: 'material',
  });
  assert.equal(simple.status, 200);
  assert.equal(simple.body.kind, 'grounded', JSON.stringify(simple.body));
  assert.ok(simple.body.citations.length > 0);
  assert.match(simple.body.answer, /reference value/i);

  const ownWords = await h.api.post('/api/chat', {
    question: 'Explain mechatronics in your own words.',
    scope: 'material',
  });
  assert.equal(ownWords.body.kind, 'grounded', JSON.stringify(ownWords.body));
  assert.match(ownWords.body.answer, /synergistic integration/i);

  const roles = await h.api.post('/api/chat', {
    question: 'What are the functions of a sensor and an actuator?',
    scope: 'material',
  });
  assert.equal(roles.body.kind, 'grounded', JSON.stringify(roles.body));
  assert.ok(roles.body.citations.length > 0);

  const importance = await h.api.post('/api/chat', {
    question: 'Why is feedback important in a closed-loop system?',
    scope: 'material',
  });
  assert.equal(importance.body.kind, 'grounded', JSON.stringify(importance.body));
  assert.match(importance.body.answer, /feedback/i);
});

test('a "basic elements" question lists the numbered elements from the notes', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  const res = await h.api.post('/api/chat', {
    question: 'What are the basic elements of a mechatronic system?',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'grounded', JSON.stringify(res.body));
  assert.ok(res.body.citations.length > 0);
  for (const element of ['Mechanical system', 'Sensor', 'Actuator', 'Controller', 'Microprocessor']) {
    assert.match(res.body.answer, new RegExp(element, 'i'));
  }

  const applications = await h.api.post('/api/chat', {
    question: 'What are the applications of mechatronics?',
    scope: 'material',
  });
  assert.equal(applications.body.kind, 'grounded', JSON.stringify(applications.body));
  for (const app of ['Industrial automation', 'Medical devices', 'Robotics']) {
    assert.match(applications.body.answer, new RegExp(app, 'i'));
  }
});

test('Material + AI summary quotes the uploaded document and does not call the model', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  await upload(h);

  let calls = 0;
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      calls += 1;
      return { content: 'A generic essay that ignores the uploaded file.', providerId: 'stub' };
    },
  };
  const teacher = createTeacher({
    retrieval: h.retrieval,
    provider,
    config: h.config,
    logger: { info() {}, warn() {}, debug() {} },
  });

  const result = await teacher.answer({
    learnerId: 'test-learner',
    question: 'Summarise the main concepts of the document.',
    scope: 'material_ai',
    mode: 'simple',
    length: 'standard',
  });
  assert.equal(result.kind, 'grounded');
  assert.ok(result.citations.length > 0);
  assert.match(result.answer, /mechatronics/i);
  assert.match(result.answer, /\[S\d+\]/);
  assert.equal(calls, 0, 'the uploaded document must be quoted, not replaced by a generic model essay');
});
