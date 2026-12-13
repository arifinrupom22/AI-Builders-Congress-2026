/**
 * AI Teacher retrieval for English, Bangla and Banglish.
 *
 * These are the questions reported in the audit. The material is an English
 * document about actuators; every wording of the question must find it, and a
 * question the document genuinely does not answer must still be refused.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const DOCUMENT = `An actuator is a component of a machine that converts energy into physical motion.

A pneumatic actuator uses compressed air to move a piston inside a cylinder.

A hydraulic actuator uses pressurised fluid to push a piston and create force.

An electric actuator converts electrical energy into torque through a motor and a gearbox.

A sensor measures a physical quantity and sends a signal to the controller.`;

const SUPPORTED_QUESTIONS = [
  'What is an actuator?',
  'Actuator কী?',
  'Actuator ki?',
  'How does an actuator work?',
  'অ্যাকচুয়েটর কীভাবে কাজ করে?',
];

test('actuator questions in English, Bangla and Banglish all find the material', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const upload = await h.api.upload('actuators.txt', Buffer.from(DOCUMENT, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));

  const outcomes = [];
  for (const question of SUPPORTED_QUESTIONS) {
    const res = await h.api.post('/api/chat', { question, scope: 'material' });
    outcomes.push({ question, status: res.status, kind: res.body.kind, citations: res.body.citations });
    assert.equal(res.status, 200, `${question}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.kind, 'grounded', `${question} must be answered from the material`);
    assert.ok(res.body.citations.length > 0, `${question} must cite the document`);
    assert.equal(res.body.citations[0].documentName, 'actuators.txt');
    assert.ok(res.body.citations[0].pageNumber >= 1);
  }
  assert.equal(outcomes.length, SUPPORTED_QUESTIONS.length);
});

test('a genuinely unsupported material question is still refused', async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  await h.api.upload('actuators.txt', Buffer.from(DOCUMENT, 'utf8'), { mimeType: 'text/plain' });

  const res = await h.api.post('/api/chat', {
    question: 'Explain the Krebs cycle and oxidative phosphorylation.',
    scope: 'material',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, 'insufficient_material');
  assert.deepEqual(res.body.citations, [], 'a refusal must not cite anything');
});
