/**
 * Small curated calibration set for the lexical claim-support proxy.
 *
 * These cases are synthetic and were written with the proxy code, so this is a
 * sanity check of the proxy's behaviour, NOT an independent human evaluation
 * and NOT a semantic entailment score. It exists to report known strengths
 * (missing numbers, cross-language handling) and known weaknesses
 * (paraphrase/negation false positives) instead of hiding them.
 */
import { verifyClaimSupport } from '../server/src/ai/grounding.js';

const DATABASE_PASSAGE = {
  id: 'S1',
  text:
    'A transaction is a unit of work that must be atomic, consistent, isolated and durable. ' +
    'Normalisation reduces redundancy and update anomalies. ' +
    'An index speeds up reads but adds storage and write cost. ' +
    'A deadlock occurs when two transactions each wait for a lock held by the other. ' +
    'The buffer pool keeps frequently used pages in memory.',
};

const BANGLA_PASSAGE = {
  id: 'S1',
  text: 'ফটোসিন্থেসিস হলো সবুজ উদ্ভিদের আলোকশক্তি থেকে গ্লুকোজ তৈরির প্রক্রিয়া।',
};

export const CALIBRATION_CASES = [
  {
    id: 'c01',
    label: 'verified',
    note: 'Exact supported definition.',
    answer: 'A transaction must be atomic, consistent, isolated and durable. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c02',
    label: 'verified',
    note: 'Supported statement with most content words in the passage.',
    answer: 'Normalisation reduces redundancy and update anomalies. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c03',
    label: 'verified',
    note: 'Supported trade-off statement.',
    answer: 'An index speeds up reads but adds storage and write cost. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c04',
    label: 'unsupported',
    note: 'Opposite meaning using overlapping words; an explicit negation cue is now caught by the polarity check.',
    answer: 'An index never adds storage or write cost. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c05',
    label: 'unsupported',
    note: 'Changed number that does not appear in the passage.',
    answer: 'The buffer pool keeps 64 frequently used pages in memory. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c06',
    label: 'unsupported',
    note: 'Swapped subject and predicate using words from the passage.',
    answer: 'Normalisation is a unit of work that must be atomic and durable. [S1]',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c07',
    label: 'cannot_judge',
    note: 'English claim citing a Bangla passage; lexical overlap cannot judge it.',
    answer: 'Photosynthesis converts light energy into glucose. [S1]',
    passages: [BANGLA_PASSAGE],
  },
  {
    id: 'c08',
    label: 'verified',
    note: 'Bangla claim supported by a Bangla passage.',
    answer: 'ফটোসিন্থেসিস আলোকশক্তি থেকে গ্লুকোজ তৈরির প্রক্রিয়া। [S1]',
    passages: [BANGLA_PASSAGE],
  },
  {
    id: 'c09',
    label: 'uncited',
    note: 'Substantial statement with no citation marker.',
    answer: 'A deadlock occurs when two transactions each wait for a lock held by the other.',
    passages: [DATABASE_PASSAGE],
  },
  {
    id: 'c10',
    label: 'unsupported',
    note: 'Unsupported number and wrong claim together.',
    answer: 'A transaction has 12 isolation levels and needs no durability. [S1]',
    passages: [DATABASE_PASSAGE],
  },
];

export function runClaimCalibration() {
  const labels = ['verified', 'unsupported', 'cannot_judge', 'uncited', 'ignored'];
  const confusion = Object.fromEntries(labels.map((label) => [label, Object.fromEntries(labels.map((p) => [p, 0]))]));
  const rows = [];
  let agreed = 0;

  for (const item of CALIBRATION_CASES) {
    const result = verifyClaimSupport(item.answer, item.passages);
    const predicted = result.claims[0]?.status ?? 'ignored';
    confusion[item.label][predicted] += 1;
    const match = predicted === item.label;
    if (match) agreed += 1;
    rows.push({
      id: item.id,
      semanticLabel: item.label,
      lexicalPrediction: predicted,
      match,
      note: item.note,
      reasons: result.claims[0]?.reasons ?? [],
      coverage: result.claims[0]?.coverage ?? null,
    });
  }

  const predictedVerified = rows.filter((r) => r.lexicalPrediction === 'verified');
  const verifiedPrecision =
    predictedVerified.length > 0
      ? predictedVerified.filter((r) => r.semanticLabel === 'verified').length / predictedVerified.length
      : 0;
  const semanticVerified = rows.filter((r) => r.semanticLabel === 'verified');
  const verifiedRecall =
    semanticVerified.length > 0
      ? semanticVerified.filter((r) => r.lexicalPrediction === 'verified').length / semanticVerified.length
      : 0;

  return {
    method: 'curated_lexical_calibration',
    note:
      'Synthetic cases written with the proxy. Not an independent human evaluation and not semantic entailment; used only to show known behaviour and limits.',
    total: rows.length,
    agreed,
    agreementRate: Number((agreed / rows.length).toFixed(4)),
    verifiedPrecision: Number(verifiedPrecision.toFixed(4)),
    verifiedRecall: Number(verifiedRecall.toFixed(4)),
    falseVerified: rows.filter((r) => r.semanticLabel === 'unsupported' && r.lexicalPrediction === 'verified').map((r) => r.id),
    confusion,
    rows,
  };
}

export function calibrationMarkdown(result) {
  const lines = [
    '# Lexical claim-support calibration',
    '',
    `Method: \`${result.method}\``,
    '',
    result.note,
    '',
    `- Cases: ${result.total}`,
    `- Agreement with curated labels: ${result.agreed}/${result.total} (${(result.agreementRate * 100).toFixed(1)}%)`,
    `- Verified precision: ${(result.verifiedPrecision * 100).toFixed(1)}%`,
    `- Verified recall: ${(result.verifiedRecall * 100).toFixed(1)}%`,
    `- Curated-unsupported claims the proxy wrongly marked verified: ${result.falseVerified.join(', ') || 'none'}`,
    '',
    '| Case | Curated label | Lexical prediction | Match | Note |',
    '| --- | --- | --- | --- | --- |',
    ...result.rows.map(
      (r) =>
        `| ${r.id} | ${r.semanticLabel} | ${r.lexicalPrediction} | ${r.match ? 'yes' : 'NO'} | ${r.note} |`,
    ),
    '',
    'Known limitation: an explicit negation cue is checked, but lexical overlap cannot reliably detect subject/predicate swaps or paraphrased negation, and cross-language claims are `cannot_judge`. Semantic entailment has not been measured.',
    '',
  ];
  return lines.join('\n');
}
