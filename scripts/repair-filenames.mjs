#!/usr/bin/env node
/**
 * Repair file names written before the UTF-8 multipart fix.
 *
 * Before the fix, the multipart parser's latin1 reading of a UTF-8 file name was
 * stored as-is, so a Bangla upload appeared as "à¦¬à¦¾à¦‚à¦²à¦¾-à¦¨à§‹à¦Ÿ.pdf" in
 * the library, the citations, quizzes and the coach. This script decodes those
 * names in place.
 *
 * Safety rules:
 *   - It does not run unless `--apply` is passed. Without it, it only reports.
 *   - It never deletes a record. A record is replaced by its repaired copy, and
 *     an unchanged record is not written at all.
 *   - The repair is idempotent: a correct name is returned untouched, so running
 *     the script twice cannot corrupt anything.
 *   - Take a backup first (`npm run start` data is in LEARNSPHERE_DATA_DIR, or in
 *     Supabase). The script prints the store it is working on.
 *
 * Usage:
 *   node scripts/repair-filenames.mjs            # report only (dry run)
 *   node scripts/repair-filenames.mjs --apply    # write the repaired names
 */
import { config } from '../server/src/config.js';
import { createLogger } from '../server/src/logger.js';
import { createDataStore } from '../server/src/storage/index.js';
import { repairDisplayName } from '../server/src/documents/filename.js';
import { GENERAL_TOPIC, isFileNameLabel } from '../server/src/quiz/topics.js';

const apply = process.argv.includes('--apply');
const logger = createLogger({ level: 'warn' });

/** Collections whose records repeat a document name or a stored concept. */
const COLLECTIONS = ['materials', 'sessions', 'quizzes', 'attempts', 'decks', 'visuals', 'paths', 'plans'];
/** Fields that hold a document name. */
const NAME_KEYS = new Set(['name', 'documentName']);
/** Fields that hold a concept label, which must never be a file name. */
const TOPIC_KEYS = new Set(['topic', 'concept']);

/**
 * Repair every name and concept inside one record.
 * @returns {string[]} human-readable changes, empty when nothing was wrong
 */
function repairRecord(value, changes) {
  if (Array.isArray(value)) {
    for (const item of value) repairRecord(item, changes);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (typeof item === 'string') {
      if (NAME_KEYS.has(key)) {
        const fixed = repairDisplayName(item);
        if (fixed !== item) {
          value[key] = fixed;
          changes.push(`${key}: ${item} -> ${fixed}`);
        }
      } else if (TOPIC_KEYS.has(key) && isFileNameLabel(item)) {
        value[key] = GENERAL_TOPIC;
        changes.push(`${key}: ${item} -> ${GENERAL_TOPIC}`);
      }
    } else {
      repairRecord(item, changes);
    }
  }
}

const store = await createDataStore({ config, logger });
console.log(`Store: ${store.driver}${store.driver === 'json' ? ` (${config.dataDir})` : ''}`);
console.log(apply ? 'Mode: APPLY (names will be rewritten)' : 'Mode: dry run (nothing will be written)');

const materials = await store.listAllMaterialsForRepair();
console.log(`Materials: ${materials.length}`);

let changedRecords = 0;
let changedPassages = 0;

for (const collection of COLLECTIONS) {
  const records = await store.readCollectionForRepair(collection);
  const repaired = [];
  for (const record of records) {
    const changes = [];
    repairRecord(record, changes);
    if (changes.length === 0) continue;
    repaired.push({ id: record.id, learnerId: record.learnerId, changes });
  }

  if (repaired.length === 0) {
    console.log(`${collection}: clean`);
    continue;
  }
  changedRecords += repaired.length;
  console.log(`${collection}: ${repaired.length} record(s) need repair`);
  for (const item of repaired.slice(0, 10)) {
    console.log(`  ${item.id}: ${item.changes.slice(0, 3).join(' | ')}`);
  }
  if (repaired.length > 10) console.log(`  ...and ${repaired.length - 10} more`);

  if (apply) {
    await store.rewriteCollectionForRepair(collection, (record) => {
      const changes = [];
      repairRecord(record, changes);
      return changes.length > 0;
    });
  }
}

// Passages carry their own copy of the document name. A material whose name was
// repaired gets its passages rewritten too; every other passage is already
// repaired when it is read, so nothing has to be touched for it.
const seen = new Set();
for (const material of materials) {
  const repairedName = repairDisplayName(material.name);
  if (repairedName === material.name) continue;
  seen.add(material.id);
  const passages = await store.readPassages(material.id);
  changedPassages += passages.length;
  console.log(`passages of ${material.id}: ${passages.length} passage(s) will carry "${repairedName}"`);
  if (apply) await store.savePassages(material.id, passages);
}

console.log(
  apply
    ? `Done. ${changedRecords} record(s) repaired, ${seen.size} material(s) with rewritten passages (${changedPassages} passage(s)).`
    : `Dry run complete: ${changedRecords} record(s) need repair. Re-run with --apply to write the repairs.`,
);
console.log('Take a backup of the data directory (or a Supabase snapshot) before running with --apply.');
