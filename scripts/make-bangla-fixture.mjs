/**
 * Build a real, multi-page Bangla text-layer PDF fixture.
 *
 * The writer embeds a Type0/Identity-H font with a ToUnicode CMap, exactly like
 * the single-page fixture. Each page carries different Bangla text, so a page
 * number cited by the tutor can be checked against the real page it names.
 */
import fs from 'node:fs';

const pages = [
  [
    'উদ্ভিদবিজ্ঞান অধ্যায় ৩: সালোকসংশ্লেষণ',
    'সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের আলোক শক্তিকে রাসায়নিক শক্তিতে রূপান্তরের প্রক্রিয়া।',
    'এই প্রক্রিয়ায় উদ্ভিদ কার্বন ডাই অক্সাইড ও পানি ব্যবহার করে গ্লুকোজ তৈরি করে।',
  ],
  [
    'ক্লোরোফিল ও আলো',
    'ক্লোরোফিল হলো পাতায় থাকা সবুজ রঞ্জক যা সূর্যের আলোক শক্তি শোষণ করে।',
    'পাতা সবুজ দেখায় কারণ ক্লোরোফিল সবুজ আলো প্রতিফলিত করে।',
  ],
  [
    'আলোক-নির্ভর প্রতিক্রিয়া',
    'আলোক-নির্ভর প্রতিক্রিয়া থাইলাকয়েড ঝিল্লিতে ঘটে এবং ATP ও NADPH তৈরি করে।',
    'এই দুই বাহক পরে ক্যালভিন চক্রে গ্লুকোজ তৈরিতে ব্যবহৃত হয়।',
  ],
];

const text = pages.flat().join(' ');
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
    .map((ch) => `<${codeOf.get(ch).toString(16).padStart(4, '0')}> <${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('\n') +
  '\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
bodies[cmapNum] = `<< /Length ${Buffer.byteLength(cmapBody, 'latin1')} >>\n${cmapBody}\nendstream`;

pages.forEach((lines, index) => {
  const content = [
    'BT',
    '/F1 12 Tf',
    '16 TL',
    '60 780 Td',
    ...lines.flatMap((line) => [`<${hexFor(line)}> Tj T*`]),
    'ET',
  ].join('\n');
  bodies[pageNums[index]] =
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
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

fs.writeFileSync(new URL('../server/test/fixtures/bangla-multipage.pdf', import.meta.url), Buffer.from(file, 'latin1'));
console.log('wrote bangla-multipage.pdf', file.length, 'bytes,', pages.length, 'pages,', chars.length, 'glyphs');
