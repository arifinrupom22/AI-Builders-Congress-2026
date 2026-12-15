/**
 * Score a filled human-review CSV.
 *
 * Usage: node eval/score-human.mjs eval/results/human-review-filled.csv [--out eval/results/human-review-score.md]
 *
 * Exits 1 when no row has valid human labels, so an unfilled sheet can never
 * look like completed human evaluation.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { humanScoreMarkdown, scoreHumanReview } from './humanEval.js';

const args = process.argv.slice(2).filter((arg, index, list) => !arg.startsWith('--') && !(index > 0 && list[index - 1] === '--out'));
const outIndex = process.argv.indexOf('--out');
const outPath = outIndex >= 0 ? process.argv[outIndex + 1] : null;
const input = args[0];
if (!input) {
  console.error('Usage: node eval/score-human.mjs <filled-review.csv> [--out score.md]');
  process.exit(2);
}
const text = await fs.readFile(path.resolve(process.cwd(), input), 'utf8');
const result = scoreHumanReview(text);
const markdown = humanScoreMarkdown(result);
if (outPath) await fs.writeFile(path.resolve(process.cwd(), outPath), markdown, 'utf8');
console.log(markdown);
process.exit(!result.error && result.filled > 0 ? 0 : 1);
