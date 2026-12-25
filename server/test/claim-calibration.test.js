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
  assert.equal(byId.c04.lexicalPrediction, 'unsupported', 'an explicit negation cue against a positive passage must be rejected');
  assert.equal(byId.c05.lexicalPrediction, 'unsupported', 'a changed number must never be marked verified');
  assert.equal(byId.c07.lexicalPrediction, 'cannot_judge', 'cross-language claims must stay cannot_judge');
  assert.equal(byId.c08.lexicalPrediction, 'verified', 'same-language Bangla claim should be verified');
  assert.equal(byId.c09.lexicalPrediction, 'uncited', 'a claim without a citation marker is uncited');

  // Explicit negation is now rejected. The remaining known limitation is a
  // subject/predicate swap built from words the passage contains, which a
  // lexical proxy still cannot see; it stays visible in the report.
  assert.equal(result.falseVerified.includes('c04'), false, 'explicit negation is caught');
  assert.ok(result.falseVerified.includes('c06'), 'the subject/predicate swap stays a documented limitation');
  assert.match(result.note, /Not an independent human evaluation/);
  assert.match(result.note, /not semantic entailment/i);

  const markdown = calibrationMarkdown(result);
  assert.match(markdown, /Verified precision/);
  assert.match(markdown, /Known limitation/);
});
