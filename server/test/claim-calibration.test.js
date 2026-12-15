/**
 * Calibration checks for the lexical claim-support proxy.
 *
 * The cases are synthetic and curated alongside the proxy. These assertions
 * protect its known behaviour and limits: changed numbers are rejected,
 * cross-language claims are cannot_judge, Bangla same-language claims work,
 * and known paraphrase/negation false positives stay visible in the report.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrationMarkdown, runClaimCalibration } from '../../eval/claimCalibration.js';

test('lexical claim proxy calibration reports its known behaviour and limits', () => {
  const result = runClaimCalibration();
  assert.equal(result.total, 10);
  assert.ok(result.agreementRate >= 0.8, `agreement fell to ${result.agreementRate}`);
  assert.equal(result.verifiedRecall, 1, 'every curated supported claim should be recognised by lexical overlap');

  const byId = Object.fromEntries(result.rows.map((row) => [row.id, row]));
  assert.equal(byId.c05.lexicalPrediction, 'unsupported', 'a changed number must never be marked verified');
  assert.equal(byId.c07.lexicalPrediction, 'cannot_judge', 'cross-language claims must stay cannot_judge');
  assert.equal(byId.c08.lexicalPrediction, 'verified', 'same-language Bangla claim should be verified');
  assert.equal(byId.c09.lexicalPrediction, 'uncited', 'a claim without a citation marker is uncited');

  // Known limitation, documented rather than hidden: lexical overlap cannot
  // reliably see negation or a subject/predicate swap.
  assert.ok(result.falseVerified.includes('c04'));
  assert.ok(result.falseVerified.includes('c06'));
  assert.match(result.note, /Not an independent human evaluation/);
  assert.match(result.note, /not semantic entailment/i);

  const markdown = calibrationMarkdown(result);
  assert.match(markdown, /Verified precision/);
  assert.match(markdown, /Known limitation/);
});
