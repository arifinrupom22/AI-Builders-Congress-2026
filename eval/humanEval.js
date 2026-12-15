/**
 * Human review worksheet and scoring.
 *
 * The worksheet has empty label columns; a person fills them after reading the
 * answer and the cited passages without seeing any automatic score. The score
 * script only counts labels that a person actually wrote. Blank rows are
 * reported as incomplete, never treated as passes.
 */

export const HUMAN_COLUMNS = [
  'id',
  'question',
  'answer',
  'citations',
  'expected_document',
  'human_faithful',
  'human_relevant',
  'human_note',
  'reviewer',
];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Minimal RFC-4180 parser (handles quoted cells, embedded commas and newlines). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim() !== ''));
}

export function rowsToCsv(rows) {
  const lines = [HUMAN_COLUMNS.join(',')];
  for (const row of rows) {
    lines.push(HUMAN_COLUMNS.map((column) => csvCell(row[column] ?? '')).join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** Build review rows from evaluation rows that contain a full answer. */
export function buildHumanSheet(rows, { limit = 12 } = {}) {
  return rows
    .filter(
      (row) =>
        (row.category === 'supported' || row.category === 'cross') &&
        row.kind === 'grounded' &&
        typeof row.answer === 'string' &&
        row.answer.trim() !== '',
    )
    .slice(0, limit)
    .map((row) => ({
      id: row.id,
      question: row.question,
      answer: row.answer,
      citations: (row.citedPassages ?? []).map((passage) => `[${passage.id}] ${String(passage.text ?? '').slice(0, 600)}`).join('\n\n'),
      expected_document: row.expectedDocument ?? '',
      human_faithful: '',
      human_relevant: '',
      human_note: '',
      reviewer: '',
    }));
}

export function scoreHumanReview(csvText) {
  const table = parseCsv(csvText);
  if (table.length === 0) return { error: 'empty_csv' };
  const header = table[0].map((cell) => cell.trim());
  for (const required of ['id', 'human_faithful', 'human_relevant', 'reviewer']) {
    if (!header.includes(required)) return { error: `missing_column:${required}` };
  }
  const index = Object.fromEntries(header.map((name, i) => [name, i]));
  const rows = table.slice(1).map((cells) => ({
    id: cells[index.id] ?? '',
    faithful: String(cells[index.human_faithful] ?? '').trim().toLowerCase(),
    relevant: String(cells[index.human_relevant] ?? '').trim().toLowerCase(),
    reviewer: String(cells[index.reviewer] ?? '').trim(),
  }));
  const validFaithful = ['yes', 'partial', 'no', 'not_applicable'];
  const validRelevant = ['yes', 'partial', 'no'];
  const filled = rows.filter((row) => validFaithful.includes(row.faithful) && validRelevant.includes(row.relevant));
  const incomplete = rows.filter((row) => !validFaithful.includes(row.faithful) || !validRelevant.includes(row.relevant));
  const reviewers = [...new Set(filled.map((row) => row.reviewer).filter(Boolean))];
  const count = (field, value) => filled.filter((row) => row[field] === value).length;
  const rate = (numerator, denominator) => (denominator === 0 ? null : Number((numerator / denominator).toFixed(4)));
  return {
    totalRows: rows.length,
    filled: filled.length,
    incomplete: incomplete.length,
    incompleteIds: incomplete.map((row) => row.id),
    reviewers,
    faithfulness: {
      yes: count('faithful', 'yes'),
      partial: count('faithful', 'partial'),
      no: count('faithful', 'no'),
      notApplicable: count('faithful', 'not_applicable'),
      yesRate: rate(count('faithful', 'yes'), filled.length),
    },
    relevance: {
      yes: count('relevant', 'yes'),
      partial: count('relevant', 'partial'),
      no: count('relevant', 'no'),
      yesRate: rate(count('relevant', 'yes'), filled.length),
    },
  };
}

export function humanScoreMarkdown(result) {
  if (result.error) return `Human review could not be scored: ${result.error}\n`;
  const pct = (value) => (value === null || value === undefined ? 'n/a' : `${(value * 100).toFixed(1)}%`);
  return [
    '# Human review score',
    '',
    `- Rows in sheet: ${result.totalRows}`,
    `- Rows with valid human labels: **${result.filled}**; incomplete: ${result.incomplete}`,
    `- Reviewers: ${result.reviewers.length ? result.reviewers.join(', ') : '(none named)'}`,
    `- Faithfulness: yes **${pct(result.faithfulness.yesRate)}** (${result.faithfulness.yes}), partial ${result.faithfulness.partial}, no ${result.faithfulness.no}, not applicable ${result.faithfulness.notApplicable}`,
    `- Relevance: yes **${pct(result.relevance.yesRate)}** (${result.relevance.yes}), partial ${result.relevance.partial}, no ${result.relevance.no}`,
    '',
    result.incomplete > 0
      ? `Unscored rows: ${result.incompleteIds.join(', ')}. Blank rows are not counted as passes.`
      : 'All rows were labelled by a person.',
    '',
  ].join('\n');
}

export default { buildHumanSheet, rowsToCsv, parseCsv, scoreHumanReview, humanScoreMarkdown };
