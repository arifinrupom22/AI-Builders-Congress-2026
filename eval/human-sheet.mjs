/**
 * Build a blank human-review CSV from an evaluation result.
 *
 * Usage: node eval/human-sheet.mjs [--input eval/results/latest.json] [--limit 12] [--out eval/results/human-review-sheet.csv]
 *
 * The label columns stay empty for a person to fill. Run eval/run.mjs (or
 * eval/semantic.mjs) after the answer/citedPassages fields exist in results.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHumanSheet, rowsToCsv } from './humanEval.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const input = path.resolve(process.cwd(), argValue('--input') ?? path.join(here, 'results/latest.json'));
const out = path.resolve(process.cwd(), argValue('--out') ?? path.join(here, 'results/human-review-sheet.csv'));
const limit = Math.max(1, Number(argValue('--limit')) || 12);

const report = JSON.parse(await fs.readFile(input, 'utf8'));
if (!Array.isArray(report.rows)) {
  console.error('Input JSON has no rows array.');
  process.exit(1);
}
const sheet = buildHumanSheet(report.rows, { limit });
if (sheet.length === 0) {
  console.error('No grounded answers with full text were found. Run `node eval/run.mjs` first.');
  process.exit(1);
}
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, rowsToCsv(sheet), 'utf8');
console.log(`Wrote ${sheet.length} blank human-review row(s) to ${out}`);
console.log('Fill human_faithful (yes/partial/no/not_applicable), human_relevant (yes/partial/no) and reviewer, then run node eval/score-human.mjs <file>.');
