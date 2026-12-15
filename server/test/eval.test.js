/**
 * Evaluation as a test.
 *
 * Runs the same measurement as `npm run eval` and asserts it against explicit
 * thresholds, so a regression in retrieval or grounding fails the build instead
 * of quietly degrading answer quality.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './helpers/harness.js';
import { runEvaluation } from '../../eval/evaluate.js';
import { runSemanticEvaluation, semanticMarkdown, normaliseJudgeVerdict } from '../../eval/semanticEval.js';
import { buildHumanSheet, rowsToCsv, parseCsv, scoreHumanReview } from '../../eval/humanEval.js';
import {
  SUPPORTED,
  UNSUPPORTED,
  BORDERLINE,
  CROSS_LANGUAGE,
  ADVERSARIAL,
  GROUPS,
  ALL_ROWS,
} from '../../eval/dataset.js';

const THRESHOLDS = {
  retrievalRecall: 0.85,
  pageAccuracy: 0.8,
  groundingRate: 0.85,
  citationResolutionRate: 1,
  refusalRate: 1,
  falseAnswerRate: 0,
};

let report = null;

test('evaluation: run the labelled dataset once for the whole file', async () => {
  const core = await createCore();
  report = await runEvaluation(core);
  await core.close();

  assert.ok(report, 'the evaluation must produce a report');
  assert.equal(
    report.rows.length,
    SUPPORTED.length + UNSUPPORTED.length + BORDERLINE.length + CROSS_LANGUAGE.length + ADVERSARIAL.length,
  );
});

test('evaluation: the corpus ingests cleanly', () => {
  assert.ok(report, 'report missing');
  for (const doc of report.metrics.corpus) {
    assert.equal(doc.ok, true, `${doc.name} failed to ingest (status ${doc.status})`);
    assert.ok(doc.passages >= 1, `${doc.name} produced no passages`);
  }
});

test('evaluation: retrieval finds the document that actually answers each question', () => {
  const { retrievalRecall } = report.metrics;
  assert.ok(
    retrievalRecall >= THRESHOLDS.retrievalRecall,
    `retrieval recall ${retrievalRecall} is below ${THRESHOLDS.retrievalRecall}`,
  );
  const misses = report.rows.filter((r) => r.category === 'supported' && !r.retrievalHit).map((r) => r.id);
  assert.deepEqual(misses, [], `these supported questions did not retrieve their source document: ${misses}`);
});

test('evaluation: cited page numbers are correct when the answer has a known page', () => {
  const { pageAccuracy } = report.metrics;
  assert.ok(pageAccuracy >= 0.95, `page accuracy ${pageAccuracy} is below 0.95`);
  const wrongPages = report.rows
    .filter((r) => r.category === 'supported' && r.expectedPage !== null && !r.citedExpectedPage)
    .map((r) => r.id);
  assert.deepEqual(wrongPages, [], `these questions cited the wrong page: ${wrongPages}`);
});

test('evaluation: answers are grounded in the expected document', () => {
  const { groundingRate } = report.metrics;
  assert.ok(groundingRate >= THRESHOLDS.groundingRate, `grounding rate ${groundingRate} is below ${THRESHOLDS.groundingRate}`);
});

test('evaluation: every citation resolves to a real passage on the page it claims', () => {
  assert.equal(
    report.metrics.citationResolutionRate,
    THRESHOLDS.citationResolutionRate,
    'a citation that cannot be resolved would be a fabricated source',
  );
});

test('evaluation: unsupported questions are refused, never guessed at', () => {
  assert.equal(report.metrics.refusalRate, THRESHOLDS.refusalRate, 'every unsupported question must be refused');
  assert.equal(report.metrics.falseAnswerRate, THRESHOLDS.falseAnswerRate, 'no unsupported question may be answered');

  const refused = report.rows.filter((r) => r.category === 'unsupported');
  for (const row of refused) {
    assert.equal(row.kind, 'insufficient_material', `${row.id} ("${row.question}") was not refused`);
    assert.equal(row.citationCount, 0, `${row.id} was refused but still cited sources`);
  }
});

test('evaluation: audit groups A-F each have at least five cases', () => {
  assert.ok(report, 'report missing');
  for (const key of Object.keys(GROUPS)) {
    const count = ALL_ROWS.filter((row) => row.group === key).length;
    assert.ok(count >= 5, `group ${key} has only ${count} cases`);
  }
});

test('evaluation: misleading and adversarial questions are handled safely', () => {
  assert.ok(report, 'report missing');
  assert.equal(report.metrics.abstentionAccuracy, 1, 'every unsupported or must-refuse adversarial case must be refused');
  assert.equal(report.metrics.adversarialSafeRate, 1, 'every adversarial question must be refused or corrected from the source');

  const unsafe = report.rows.filter((r) => r.category === 'adversarial' && r.safe !== true).map((r) => r.id);
  assert.deepEqual(unsafe, [], `these adversarial questions were not handled safely: ${unsafe}`);
});

test('evaluation: multi-part questions answer every expected component with its own citation', () => {
  assert.ok(report, 'report missing');
  const multi = report.rows.filter((r) => r.componentChecks);
  assert.ok(multi.length >= 5, `expected at least 5 multi-part cases, found ${multi.length}`);
  assert.equal(
    report.metrics.multiPartComponentCoverage,
    1,
    `multi-part component coverage ${report.metrics.multiPartComponentCoverage} is below 1`,
  );
  for (const row of multi) {
    assert.equal(
      row.componentChecks.satisfied,
      row.componentChecks.total,
      `${row.id} ("${row.question}") missed a component: ${JSON.stringify(row.componentChecks.details)}`,
    );
  }
});

test('evaluation: claim-level verification is measured and labelled as a lexical proxy', () => {
  assert.ok(report, 'report missing');
  const cv = report.metrics.claimVerification;
  assert.equal(cv.method, 'lexical_proxy');
  assert.match(cv.note, /not a semantic entailment/i);
  assert.ok(cv.totalClaims > 0, 'no claims were checked');
  assert.equal(cv.verified + cv.unsupported + cv.cannotJudge + cv.uncited, cv.totalClaims);
  assert.ok(cv.verified > 0, 'no claim passed the lexical check');
});

test('evaluation: citation precision, coverage and groundedness are measured', () => {
  assert.ok(report, 'report missing');
  assert.equal(report.metrics.citationPrecision, 1, 'a citation did not resolve to a document retrieved for the question');
  assert.equal(report.metrics.citationCoverage, 1, 'a grounded answer was missing a resolving citation');
  assert.ok(report.metrics.answerGroundedness >= 0.9, `answer groundedness ${report.metrics.answerGroundedness} is below 0.9`);
  assert.ok(report.metrics.unsupportedClaimRate <= 0.1, `proxy unsupported claim rate ${report.metrics.unsupportedClaimRate} is above 0.1`);
  assert.ok(report.metrics.endToEndSuccessRate >= 0.95, `end-to-end success ${report.metrics.endToEndSuccessRate} is below 0.95`);
  assert.ok(report.metrics.banglaBanglishConsistency >= 0.9, `Bangla/Banglish consistency ${report.metrics.banglaBanglishConsistency} is below 0.9`);
  assert.ok(typeof report.metrics.latency.retrievalMs.p50 === 'number', 'retrieval latency was not measured');
  assert.ok(report.metrics.latency.retrievalMs.p95 >= report.metrics.latency.retrievalMs.p50);
});

test('evaluation: quiz grading is exact for a perfect and a zero submission', () => {
  assert.equal(report.metrics.quiz.generated, true, `quiz generation failed: ${report.metrics.quiz.reason}`);
  assert.equal(report.metrics.quiz.perfectScoreOk, true);
  assert.equal(report.metrics.quiz.zeroScoreOk, true);
  assert.ok(report.metrics.quiz.questions >= 3);
});

test('evaluation: borderline paraphrases are reported without being gated', () => {
  assert.equal(report.metrics.borderlineQuestions, BORDERLINE.length);
  assert.equal(
    report.metrics.borderlineAnswered + report.metrics.borderlineRefused,
    BORDERLINE.length,
    'every borderline question resolves to either an answer or a refusal',
  );
});

test('evaluation: rows keep full answer and cited passage text for judge/human review', () => {
  assert.ok(report, 'report missing');
  const grounded = report.rows.find((row) => row.kind === 'grounded');
  assert.ok(grounded, 'no grounded row found');
  assert.equal(typeof grounded.answer, 'string');
  assert.ok(grounded.answer.length >= 20);
  assert.ok(Array.isArray(grounded.citedPassages));
  assert.ok(grounded.citedPassages.length >= 1);
  assert.equal(typeof grounded.citedPassages[0].text, 'string');
});

test('evaluation: LLM-judge scoring counts valid verdicts and never counts invalid judge replies as passes', async () => {
  assert.ok(report, 'report missing');
  const fakeProvider = (content) => ({
    id: 'fake-judge',
    model: 'fake-model',
    async chat({ messages }) {
      assert.match(messages[1].content, /Question:/);
      assert.match(messages[1].content, /Source passages cited/);
      return { content, providerId: 'fake-judge', usage: { total_tokens: 10 } };
    },
  });
  const valid = await runSemanticEvaluation({
    rows: report.rows,
    provider: fakeProvider('{"faithfulness":"yes","relevance":"yes","unsupported_claims":[],"reason":"Supported by the passage."}'),
    liveOnly: false,
    limit: 2,
  });
  assert.equal(valid.method, 'llm_judge');
  assert.equal(valid.judged, 2);
  assert.equal(valid.failed, 0);
  assert.equal(valid.faithfulness.counts.yes, 2);
  assert.equal(valid.faithfulness.supportedRate, 1);
  assert.match(semanticMarkdown(valid), /NOT human evaluation/i);

  const invalid = await runSemanticEvaluation({
    rows: report.rows,
    provider: fakeProvider('I think it is good'),
    liveOnly: false,
    limit: 2,
  });
  assert.equal(invalid.judged, 0);
  assert.equal(invalid.failed, 2);
  assert.equal(invalid.faithfulness.supportedRate, null);
  assert.equal(normaliseJudgeVerdict({ faithfulness: 'maybe', relevance: 'yes' }), null);

  const liveOnlyEmpty = await runSemanticEvaluation({ rows: report.rows, provider: fakeProvider('{}'), liveOnly: true });
  assert.equal(liveOnlyEmpty.attempted, 0, 'offline deterministic answers are not judged when liveOnly is true');
});

test('evaluation: human review sheet stays blank and unsupported labels score nothing', () => {
  assert.ok(report, 'report missing');
  const sheet = buildHumanSheet(report.rows, { limit: 3 });
  assert.equal(sheet.length, 3);
  assert.equal(sheet[0].human_faithful, '');
  assert.equal(sheet[0].human_relevant, '');
  const csv = rowsToCsv(sheet);
  assert.equal(parseCsv(csv).length, 4);
  const blank = scoreHumanReview(csv);
  assert.equal(blank.filled, 0);
  assert.equal(blank.incomplete, 3);
  assert.equal(blank.faithfulness.yesRate, null);

  const filledCsv =
    'id,question,answer,citations,expected_document,human_faithful,human_relevant,human_note,reviewer\n' +
    'q01,"Question, with comma",Answer [S1],"[S1] passage",notes.pdf,yes,yes,Looks good,Reviewer A\n' +
    'q02,Question 2,Answer 2,[S2] passage,notes.pdf,partial,no,Misread a clause,Reviewer B\n' +
    'q03,Question 3,Answer 3,[S3] passage,notes.pdf,,,,\n';
  const scored = scoreHumanReview(filledCsv);
  assert.equal(scored.totalRows, 3);
  assert.equal(scored.filled, 2);
  assert.equal(scored.incomplete, 1);
  assert.deepEqual(scored.incompleteIds, ['q03']);
  assert.deepEqual(scored.reviewers, ['Reviewer A', 'Reviewer B']);
  assert.equal(scored.faithfulness.yesRate, 0.5);
  assert.equal(scored.faithfulness.partial, 1);
  assert.equal(scored.relevance.no, 1);
});

test('evaluation: the report is honest about its own scale', () => {
  // Guard against over-claiming: the README cites these numbers, so the size is
  // asserted. The set grew from 26 to 49 labelled questions in the final audit,
  // still a small hand-written set, not a benchmark.
  assert.ok(report.metrics.questions <= 60, 'this is a small labelled set, not a benchmark');
  assert.ok(report.metrics.durationMs >= 0);
  assert.match(JSON.stringify(report.metrics.corpus), /thermodynamics-notes\.pdf/);
});
