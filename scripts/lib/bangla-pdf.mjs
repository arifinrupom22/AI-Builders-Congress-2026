/**
 * Dependency-free Bangla PDF writer.
 *
 * Writes a real multi-page PDF with an embedded Type0/Identity-H font and a
 * ToUnicode CMap, so a PDF reader recovers the Bangla text (not ���) and page
 * numbers are real. Used for test fixtures and for verification PDFs.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN_X = 60;
const TOP_Y = 780;
const LEADING = 16;

/**
 * @param {string[][]} pages one array of text lines per page
 * @returns {Buffer}
 */
export function makeBanglaPdf(pages) {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error('makeBanglaPdf needs at least one page');

  // A page may be given as an array of lines or as one newline-separated string.
  const linesPerPage = pages.map((page) => (Array.isArray(page) ? page : String(page).split('\n')));
  const text = linesPerPage.flat().join(' ');
  const chars = [...new Set([...text])];
  const codeOf = new Map(chars.map((ch, index) => [ch, index + 1]));
  const fontNum = 3 + pages.length * 2;
  const cidNum = fontNum + 1;
  const descriptorNum = fontNum + 2;
  const cmapNum = fontNum + 3;
  const total = cmapNum;

  const hexFor = (line) =>
    [...line].map((ch) => codeOf.get(ch).toString(16).padStart(4, '0')).join('');

  const bodies = new Array(total + 1).fill('');
  const pageNums = pages.map((_, index) => 3 + index * 2);
  bodies[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  bodies[2] = `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  bodies[fontNum] =
    `<< /Type /Font /Subtype /Type0 /BaseFont /BanglaMulti /Encoding /Identity-H ` +
    `/DescendantFonts [${cidNum} 0 R] /ToUnicode ${cmapNum} 0 R >>`;
  bodies[cidNum] =
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /BanglaMulti ` +
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
    `/FontDescriptor ${descriptorNum} 0 R /W [1 ${chars.length} 500] /DW 1000 >>`;
  bodies[descriptorNum] =
    '<< /Type /FontDescriptor /FontName /BanglaMulti /Flags 4 /FontBBox [0 -200 1000 900] ' +
    '/ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>';
  const cmapBody =
    'stream\n' +
    '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
    '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
    `${chars.length} beginbfchar\n` +
    chars
      .map(
        (ch) =>
          `<${codeOf.get(ch).toString(16).padStart(4, '0')}> <${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`,
      )
      .join('\n') +
    '\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  bodies[cmapNum] = `<< /Length ${Buffer.byteLength(cmapBody, 'latin1')} >>\n${cmapBody}\nendstream`;

  linesPerPage.forEach((lines, index) => {
    const content = [
      'BT',
      '/F1 12 Tf',
      `${LEADING} TL`,
      `${MARGIN_X} ${TOP_Y} Td`,
      ...lines.flatMap((line) => [`<${hexFor(line)}> Tj T*`]),
      'ET',
    ].join('\n');
    bodies[pageNums[index]] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${pageNums[index] + 1} 0 R >>`;
    bodies[pageNums[index] + 1] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });

  let file = '%PDF-1.4\n';
  const offsets = new Array(total + 1).fill(0);
  for (let n = 1; n <= total; n += 1) {
    offsets[n] = Buffer.byteLength(file, 'latin1');
    file += `${n} 0 obj\n${bodies[n]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(file, 'latin1');
  let xref = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= total; n += 1) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  file += xref;
  file += `trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(file, 'latin1');
}

export default makeBanglaPdf;
