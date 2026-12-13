/**
 * Table detection from a PDF text layer.
 *
 * There is no table markup in a PDF: a table is only words at positions. This
 * module reconstructs rows and columns from those positions with a deliberately
 * conservative rule, so ordinary prose is left alone:
 *
 *   1. Items on one baseline form a row.
 *   2. Gaps between words stay inside one cell; a wide gap starts a new cell.
 *   3. At least three consecutive rows must share at least two column anchors
 *      before a block counts as a table.
 *
 * A detected table becomes its own passage with `kind: 'table'`. Its rows are
 * removed from the page's plain text, so the same numbers are not presented
 * once as a broken sentence and again as a table. Cell text is exactly what the
 * PDF contained: no labels, headers or explanations are invented.
 */

const COLUMN_TOLERANCE = 14; // points
const MIN_ROWS = 3;
const MIN_COLUMNS = 2;
const MAX_TEXT_PER_TABLE = 6000;

function point(item) {
  return {
    index: item.__index,
    str: String(item.str ?? ''),
    x: Number(item.transform?.[4]) || 0,
    y: Number(item.transform?.[5]) || 0,
    width: Number(item.width) || 0,
    size: Math.hypot(item.transform?.[2] ?? 0, item.transform?.[3] ?? 0) || Number(item.height) || 10,
  };
}

/** Group items into rows and merge words into cells by the gap before them. */
function buildRows(items) {
  const rows = new Map();
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.y * 2) / 2;
    const row = rows.get(y) ?? [];
    row.push(item);
    rows.set(y, row);
  }

  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0]) // PDF y grows upward
    .map(([y, rowItems]) => {
      const sorted = rowItems.sort((a, b) => a.x - b.x);
      const cells = [];
      let current = null;
      for (const item of sorted) {
        if (!current) {
          current = { text: item.str.trim(), x: item.x, end: item.x + item.width, size: item.size, indexes: [item.index] };
          continue;
        }
        const gap = item.x - current.end;
        // 8pt at 11pt font: wider than a word space, narrower than a column gap.
        if (gap > Math.max(8, current.size * 0.9)) {
          cells.push(current);
          current = { text: item.str.trim(), x: item.x, end: item.x + item.width, size: item.size, indexes: [item.index] };
        } else {
          current.text += `${gap > 1 ? ' ' : ''}${item.str.trim()}`;
          current.end = Math.max(current.end, item.x + item.width);
          current.indexes.push(item.index);
        }
      }
      if (current) cells.push(current);
      return { y, cells, size: Math.max(...sorted.map((item) => item.size), 10) };
    })
    .filter((row) => row.cells.length >= 2);
}

function matchesAnchors(row, anchors) {
  let matched = 0;
  for (const cell of row.cells) {
    if (anchors.some((anchor) => Math.abs(cell.x - anchor) <= COLUMN_TOLERANCE)) matched += 1;
  }
  return matched;
}

/** Cluster the x starts of the block's cells into columns. */
function columnAnchors(rows) {
  const anchors = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      if (!anchors.some((anchor) => Math.abs(cell.x - anchor) <= COLUMN_TOLERANCE)) anchors.push(cell.x);
    }
  }
  return anchors.sort((a, b) => a - b);
}

/** Place each row's cells into its nearest column. */
function alignRows(rows, anchors) {
  return rows.map((row) => {
    const cells = new Array(anchors.length).fill('');
    for (const cell of row.cells) {
      let best = 0;
      for (let i = 1; i < anchors.length; i += 1) {
        if (Math.abs(cell.x - anchors[i]) < Math.abs(cell.x - anchors[best])) best = i;
      }
      cells[best] = cells[best] ? `${cells[best]} ${cell.text}` : cell.text;
    }
    return cells;
  });
}

/**
 * @param {object[]} rawItems pdfjs text items for one page
 * @param {number} pageNumber
 * @returns {{tables:object[], tableItemIndexes:Set<number>}}
 */
export function detectTables(rawItems, pageNumber) {
  const items = (rawItems ?? []).map((item, index) => {
    const found = point({ ...item, __index: index });
    return found;
  });

  const rows = buildRows(items);
  const blocks = [];
  let current = null;

  for (const row of rows) {
    if (!current) {
      current = { rows: [row], anchors: row.cells.map((cell) => cell.x) };
      continue;
    }
    const previous = current.rows.at(-1);
    const gap = previous.y - row.y;
    const size = Math.max(previous.size, row.size);
    const matched = matchesAnchors(row, current.anchors);
    const required = Math.max(MIN_COLUMNS, Math.ceil(current.anchors.length * 0.5));
    if (gap <= size * 4 && matched >= required) {
      current.rows.push(row);
      current.anchors = columnAnchors(current.rows);
    } else {
      blocks.push(current);
      current = { rows: [row], anchors: row.cells.map((cell) => cell.x) };
    }
  }
  if (current) blocks.push(current);

  const tables = [];
  const tableItemIndexes = new Set();
  for (const block of blocks) {
    if (block.rows.length < MIN_ROWS) continue;
    const anchors = columnAnchors(block.rows);
    if (anchors.length < MIN_COLUMNS) continue;
    const aligned = alignRows(block.rows, anchors);
    // Drop a column that is empty in every row (a stray aligned mark).
    const keep = [];
    for (let column = 0; column < anchors.length; column += 1) {
      if (aligned.some((row) => row[column])) keep.push(column);
    }
    const rowsText = aligned.map((row) => keep.map((column) => row[column]));
    if (rowsText.length < MIN_ROWS || keep.length < MIN_COLUMNS) continue;
    // Prose that merely looks aligned usually has long cells; a table's cells
    // are mostly short labels, numbers and names.
    const lengths = rowsText.flat().filter(Boolean).map((cell) => cell.length);
    const median = lengths.sort((a, b) => a - b)[Math.floor(lengths.length / 2)] ?? 0;
    if (median > 80) continue;

    for (const row of block.rows) {
      for (const cell of row.cells) for (const index of cell.indexes) tableItemIndexes.add(index);
    }
    tables.push({
      pageNumber,
      columns: keep.length,
      rowCount: rowsText.length,
      rows: rowsText,
    });
  }

  return { tables, tableItemIndexes };
}

/** One citable passage per table, in page order. */
export function tablePassages(tables, { materialId, documentName }) {
  return (tables ?? []).map((table, index) => {
    const lines = table.rows.map((row) => row.join(' | '));
    let text = `Table ${index + 1} on page ${table.pageNumber}\n${lines.join('\n')}`;
    if (text.length > MAX_TEXT_PER_TABLE) text = `${text.slice(0, MAX_TEXT_PER_TABLE)}...`;
    return {
      id: `${materialId}-p${table.pageNumber}-t${index + 1}`,
      materialId,
      documentName,
      pageNumber: table.pageNumber,
      index,
      heading: `Table ${index + 1}`,
      text,
      charCount: text.length,
      kind: 'table',
      source: 'text',
      table: { rows: table.rows, columns: table.columns },
    };
  });
}

export default { detectTables, tablePassages };
