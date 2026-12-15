/**
 * Minimal PDF with absolutely positioned text, used to test table extraction.
 *
 * A real table PDF is text placed at columns; this writer puts each cell at an
 * exact x/y so the detector sees the same geometry a Word or LaTeX export
 * produces. Helvetica/ASCII keeps it deterministic.
 */
const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;

function escapeText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * @param {string[][]} rows
 * @param {{x?:number[], y?:number, rowGap?:number, fontSize?:number}} options
 * @returns {Buffer}
 */
export function makeTablePdf(rows, { x = [72, 250, 430], y = 700, rowGap = 30, fontSize = 11 } = {}) {
  const commands = [];
  rows.forEach((row, rowIndex) => {
    row.forEach((cell, columnIndex) => {
      if (cell === '' || cell === null || cell === undefined) return;
      commands.push(`BT /F1 ${fontSize} Tf 1 0 0 1 ${x[columnIndex] ?? x[0]} ${y - rowIndex * rowGap} Tm (${escapeText(cell)}) Tj ET`);
    });
  });
  const content = commands.join('\n');

  const objects = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
  );
  objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  let file = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(file, 'latin1'));
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(file, 'latin1');
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, '0')} 00000 n \n`;
  file += table;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

/**
 * One page of text runs placed at exact x/y with an exact font size.
 *
 * Used to build formulas whose powers and indices are separate, smaller runs on
 * a raised or lowered baseline, which is how a real PDF stores them.
 *
 * @param {{text:string, x:number, y:number, size?:number}[]} runs
 * @returns {Buffer}
 */
export function makeRunsPdf(runs) {
  const commands = runs.map(
    (run) =>
      `BT /F1 ${run.size ?? 11} Tf 1 0 0 1 ${run.x} ${run.y} Tm (${escapeText(run.text)}) Tj ET`,
  );
  const content = commands.join('\n');

  const objects = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
  );
  objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  let file = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(file, 'latin1'));
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(file, 'latin1');
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, '0')} 00000 n \n`;
  file += table;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

export default makeTablePdf;
