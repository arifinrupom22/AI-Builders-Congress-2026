/**
 * Export real user feedback stored through POST /api/feedback.
 *
 * Usage: npm run feedback:export           (prints markdown to stdout)
 *        npm run feedback:export -- --out docs/FEEDBACK-RESULTS-DRAFT.md
 *
 * Reads the configured store (local JSON or Supabase). It never invents rows.
 * If the store has no feedback yet, it says so and exits 0 without writing.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../server/src/config.js';
import { createLogger } from '../server/src/logger.js';
import { createDataStore } from '../server/src/storage/index.js';

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const outPath = argValue('--out');
const logger = createLogger({ level: 'silent' });
const store = await createDataStore({ config, logger });
const rows = await store.listFeedback({ limit: 500 });

if (rows.length === 0) {
  console.log('No user feedback has been submitted yet. Nothing was written.');
  process.exit(0);
}

const field = (row, key) => (row[key] === undefined || row[key] === null || row[key] === '' ? '—' : String(row[key]));
const lines = [
  '# User feedback export',
  '',
  `Generated: ${new Date().toISOString()}`,
  `Responses: ${rows.length} (real submissions from the app store; no rows invented)`,
  '',
  '| # | Date (UTC) | Role | Device | Upload | Grounded answer | Citation | Bangla | Refusal | Quiz reload | Mobile | Time (s) | Use again | Top complaint |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((row, index) =>
    `| ${index + 1} | ${field(row, 'createdAt')} | ${field(row, 'role')} | ${field(row, 'device')} | ${field(row, 'uploadWorked')} | ${field(row, 'groundedAnswer')} | ${field(row, 'citationOpened')} | ${field(row, 'banglaWorked')} | ${field(row, 'refusalHonest')} | ${field(row, 'quizPersisted')} | ${field(row, 'mobileUsable')} | ${field(row, 'timeToFirstAnswerSec')} | ${field(row, 'wouldUseAgain')} | ${field(row, 'topComplaint')} |`,
  ),
  '',
  'Notes:',
  ...rows.map((row, index) => `- Response ${index + 1}: ${field(row, 'note')}`),
  '',
];

const markdown = lines.join('\n');
if (outPath) {
  const target = path.resolve(process.cwd(), outPath);
  await fs.writeFile(target, markdown, 'utf8');
  console.log(`Wrote ${rows.length} feedback response(s) to ${target}`);
} else {
  console.log(markdown);
}
