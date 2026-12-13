/**
 * Citation support across English, Bangla and cross-language answers.
 *
 * A citation id proves only that a passage was retrieved. These tests pin the
 * extra checks: document identity, passage identity and page number, uncited
 * factual sentences, short sentences that used to be skipped, and the honest
 * "cannot judge" result when the answer and the passage are in different
 * scripts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  preparePassages,
  validateCitations,
  findUnsupportedClaims,
  findUncitedClaims,
  supportCoverage,
  isCrossLanguage,
  verifyClaimSupport,
  SUPPORT_MIN_TOKENS,
} from '../src/ai/grounding.js';

const englishPassage = {
  passageId: 'm1-p2-0',
  materialId: 'm1',
  documentName: 'robotics.pdf',
  pageNumber: 2,
  heading: 'Actuators',
  text: 'An actuator converts energy into physical motion. A pneumatic actuator uses compressed air to move a piston.',
  score: 0.9,
};

const banglaPassage = {
  passageId: 'm2-p1-0',
  materialId: 'm2',
  documentName: 'bangla-robotics.pdf',
  pageNumber: 1,
  heading: 'অ্যাকচুয়েটর',
  text: 'অ্যাকচুয়েটর হলো একটি যান্ত্রিক উপাদান যা শক্তিকে ভৌত গতিতে রূপান্তর করে।',
  score: 0.88,
};

test('short factual sentences are checked now, not skipped', () => {
  assert.ok(SUPPORT_MIN_TOKENS <= 4, 'a four-word claim must not bypass verification');
  const prepared = preparePassages([englishPassage]).passages;
  const problems = findUnsupportedClaims('It needs 99 volts [S1].', prepared);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].reason, 'unsupported_number');
});

test('a citation carries the document and page of the passage it names', () => {
  const prepared = preparePassages([englishPassage, banglaPassage]).passages;
  const { citations, invalidIds } = validateCitations('Motion [S1]. গতি [S2]।', prepared);

  assert.deepEqual(invalidIds, []);
  assert.equal(citations[0].documentName, 'robotics.pdf');
  assert.equal(citations[0].pageNumber, 2);
  assert.equal(citations[1].documentName, 'bangla-robotics.pdf');
  assert.equal(citations[1].pageNumber, 1);
});

test('a fabricated citation id is rejected even when other ids are valid', () => {
  const prepared = preparePassages([englishPassage]).passages;
  const { citations, invalidIds } = validateCitations('An actuator moves [S1]. A made-up fact [S9].', prepared);
  assert.deepEqual(citations.map((c) => c.id), ['S1']);
  assert.deepEqual(invalidIds, ['S9']);
});

test('a Bangla claim citing a Bangla passage is supported', () => {
  const prepared = preparePassages([banglaPassage]).passages;
  const problems = findUnsupportedClaims('অ্যাকচুয়েটর শক্তিকে ভৌত গতিতে রূপান্তর করে [S1]।', prepared);
  assert.deepEqual(problems, []);
});

test('a cross-language claim is not falsely rejected for having no shared words', () => {
  const prepared = preparePassages([banglaPassage]).passages;
  const sentence = 'An actuator converts energy into physical motion [S1].';
  // The two texts share no surface words by design, so wording overlap cannot
  // decide the claim. It must not be reported as unsupported.
  assert.equal(isCrossLanguage(sentence, banglaPassage.text), true);
  assert.equal(supportCoverage(sentence, banglaPassage.text), null);
  assert.deepEqual(findUnsupportedClaims(sentence, prepared), []);
});

test('an English claim citing a different English passage is still rejected', () => {
  const other = {
    ...englishPassage,
    passageId: 'm1-p9-0',
    pageNumber: 9,
    text: 'Chlorophyll absorbs light in the blue and red parts of the visible spectrum. Mitochondria release energy from glucose.',
  };
  const prepared = preparePassages([englishPassage, other]).passages;
  const problems = findUnsupportedClaims('Mitochondria release energy from glucose [S2].', prepared);
  assert.deepEqual(problems, [], 'the correct passage is accepted');
  const wrong = findUnsupportedClaims('A gearbox multiplies the torque of the motor shaft [S1].', prepared);
  assert.equal(wrong.length, 1);
  assert.equal(wrong[0].reason, 'unsupported_wording');
});

test('every factual sentence is judged independently for a citation', () => {
  const prepared = preparePassages([englishPassage]).passages;
  const answer =
    'An actuator converts energy into physical motion [S1]. It uses compressed air to move a piston.';
  const uncited = findUncitedClaims(answer, prepared);
  assert.equal(uncited.length, 1);
  assert.match(uncited[0].text, /compressed air/);
});

test('a fully cited answer has no uncited factual sentences', () => {
  const prepared = preparePassages([englishPassage]).passages;
  const answer =
    'An actuator converts energy into physical motion [S1]. A pneumatic actuator uses compressed air to move a piston [S1].';
  assert.deepEqual(findUncitedClaims(answer, prepared), []);
});

test('evidence verdicts distinguish verified, unsupported, cannot_judge and uncited', () => {
  const prepared = preparePassages([englishPassage, banglaPassage]).passages;
  const answer = [
    'An actuator converts energy into physical motion [S1].',
    'A gearbox multiplies the torque of the motor shaft [S1].',
    'An actuator converts energy into physical motion [S2].',
    'It also needs regular maintenance.',
  ].join('\n');

  const { claims, counts } = verifyClaimSupport(answer, prepared);
  assert.equal(counts.verified, 1, 'the supported English claim is verified');
  assert.equal(counts.unsupported, 1, 'a claim about a different thing is unsupported');
  assert.equal(counts.cannotJudge, 1, 'the cross-language claim cannot be judged');
  assert.equal(counts.uncited, 1, 'a factual sentence with no citation is uncited');

  const cross = claims.find((c) => c.status === 'cannot_judge');
  assert.deepEqual(cross.citations, ['S2']);
  assert.ok(cross.reasons.includes('cross_language'));
});

test('a wrong number makes the claim unsupported, not verified', () => {
  const prepared = preparePassages([englishPassage]).passages;
  const { claims, counts } = verifyClaimSupport('An actuator needs 99 volts [S1].', prepared);
  assert.equal(counts.unsupported, 1);
  assert.ok(claims[0].reasons.includes('unsupported_number'));
});

test('a page number is never taken from the answer text', () => {
  const prepared = preparePassages([englishPassage]).passages;
  const { citations } = validateCitations('According to page 47, it moves [S1].', prepared);
  assert.equal(citations[0].pageNumber, 2, 'the real passage page wins over a written page number');
});
