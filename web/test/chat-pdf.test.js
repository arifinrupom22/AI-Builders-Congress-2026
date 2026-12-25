/**
 * Regression checks for the per-chat PDF export.
 *
 * The download must keep Bangla text intact, put the questions and answers in
 * order, carry the LearnSphere AI / AI Teacher header and the team + download
 * date/time footer, and produce a real PDF file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  PDF_SITE_TITLE,
  PDF_TEAM_NAME,
  buildPdfBytesFromJpegPages,
  buildQaTurns,
  cleanInline,
  formatDownloadedAt,
  parseMarkdownBlocks,
  pdfFileName,
} from '../src/lib/chatPdf.js';

test('Bangla text and [S#] citations survive markdown parsing unchanged', () => {
  const first = 'নেফ্রন হলো বৃক্কের কার্যকরী একক [S1]।';
  const second = 'গ্লোমেরুলাসে রক্ত পরিশোধিত হয় [S2]।';
  const blocks = parseMarkdownBlocks(
    [
      '## সংক্ষিপ্ত উত্তর',
      '',
      `**${first}**`,
      '',
      '- প্রথম পয়েন্ট [S1]',
      '- দ্বিতীয় পয়েন্ট বাংলায়',
      '',
      '1. ধাপ এক',
      '2. ধাপ দুই',
      '',
      `> ${second}`,
      '',
      '```',
      'const n = 1;',
      '```',
    ].join('\n'),
  );

  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].text, 'সংক্ষিপ্ত উত্তর');
  assert.equal(blocks[1].text, first, 'Bangla code points must be identical');
  assert.deepEqual(blocks[2].items, ['প্রথম পয়েন্ট [S1]', 'দ্বিতীয় পয়েন্ট বাংলায়']);
  assert.deepEqual(blocks[3].items, ['ধাপ এক', 'ধাপ দুই']);
  assert.equal(blocks[4].text, second);
  assert.equal(blocks[5].type, 'code');
  assert.equal(blocks[5].text, 'const n = 1;');
});

test('inline markdown cleanup keeps Bangla, links and citations readable', () => {
  const cleaned = cleanInline('**গুরুত্বপূর্ণ** `x = 2` [নোট](https://example.com) [S1]');
  assert.equal(cleaned, 'গুরুত্বপূর্ণ x = 2 নোট (https://example.com) [S1]');
  assert.equal(cleanInline('বাংলা লেখা **নষ্ট হবে না**'), 'বাংলা লেখা নষ্ট হবে না');
  assert.equal(cleanInline('একটি *bytecode* নামে রূপ'), 'একটি bytecode নামে রূপ');
  assert.equal(cleanInline('2 * 3 * 4 = 24'), '2 * 3 * 4 = 24');
  assert.equal(cleanInline('class_name stays'), 'class_name stays');
});

test('AI Teacher answers with bold labels, ● bullets and tables become clean PDF blocks', () => {
  const blocks = parseMarkdownBlocks(
    [
      '**Direct answer**',
      '● Processes the information according to a programmed algorithm. [S1]',
      '',
      '**From your material**',
      '- প্রথম পয়েন্ট [S1]',
      '- দ্বিতীয় পয়েন্ট [S2]',
      '',
      '| Feature | C programming | Java |',
      '|---------|---------------|------|',
      '| Definition | Low level | Object oriented |',
    ].join('\n'),
  );

  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].text, 'Direct answer');
  assert.deepEqual(blocks[1], {
    type: 'bullets',
    items: ['Processes the information according to a programmed algorithm. [S1]'],
  });
  assert.equal(blocks[2].type, 'heading');
  assert.equal(blocks[2].text, 'From your material');
  assert.deepEqual(blocks[3].items, ['প্রথম পয়েন্ট [S1]', 'দ্বিতীয় পয়েন্ট [S2]']);
  assert.equal(blocks[4].type, 'table');
  assert.deepEqual(blocks[4].header, ['Feature', 'C programming', 'Java']);
  assert.deepEqual(blocks[4].rows, [['Definition', 'Low level', 'Object oriented']]);
});

test('the chat PDF export does not inject any sample or extra paragraph text', () => {
  const helper = readFileSync(new URL('../src/lib/chatPdf.js', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../src/lib/pdfRenderer.js', import.meta.url), 'utf8');
  assert.doesNotMatch(helper, /অনুচ্ছেদ/);
  assert.doesNotMatch(renderer, /অনুচ্ছেদ/);
});

test('markdown tables keep their Bangla cells in order', () => {
  const blocks = parseMarkdownBlocks(
    ['| বিষয় | মান |', '| --- | --- |', '| ঘনত্ব | ১০০০ |', '| ভর | ২ কেজি |'].join('\n'),
  );
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'table');
  assert.deepEqual(blocks[0].header, ['বিষয়', 'মান']);
  assert.deepEqual(blocks[0].rows, [
    ['ঘনত্ব', '১০০০'],
    ['ভর', '২ কেজি'],
  ]);
});

test('questions and answers pair in chat order, and an unanswered question is kept', () => {
  const turns = buildQaTurns([
    { role: 'user', content: 'প্রথম প্রশ্ন' },
    { role: 'assistant', content: 'প্রথম উত্তর' },
    { role: 'user', content: 'দ্বিতীয় প্রশ্ন' },
    { role: 'assistant', content: 'দ্বিতীয় উত্তর' },
    { role: 'user', content: 'শেষ প্রশ্ন' },
    { role: 'assistant', content: '   ' },
  ]);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].question.content, 'প্রথম প্রশ্ন');
  assert.equal(turns[0].answer.content, 'প্রথম উত্তর');
  assert.equal(turns[1].question.content, 'দ্বিতীয় প্রশ্ন');
  assert.equal(turns[1].answer.content, 'দ্বিতীয় উত্তর');
  assert.equal(turns[2].question.content, 'শেষ প্রশ্ন');
  assert.equal(turns[2].answer, null);
});

test('the PDF container is valid, embeds the JPEG pages and ends with EOF', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const bytes = buildPdfBytesFromJpegPages([{ jpeg, width: 1588, height: 2246 }]);
  const text = new TextDecoder('latin1').decode(bytes);

  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /\/Type \/Pages/);
  assert.match(text, /\/Count 1/);
  assert.match(text, /\/Width 1588 \/Height 2246/);
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.match(text, /\/MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(text, /startxref\n\d+\n%%EOF\n$/);

  // The original JPEG bytes must be present verbatim inside the stream.
  let found = false;
  for (let i = 0; i <= bytes.length - jpeg.length; i += 1) {
    if (jpeg.every((value, offset) => bytes[i + offset] === value)) {
      found = true;
      break;
    }
  }
  assert.equal(found, true, 'JPEG bytes are embedded without re-encoding');
});

test('the footer uses the team name and the download date/time', () => {
  assert.equal(PDF_TEAM_NAME, 'Team NITER_Parallax');
  assert.equal(PDF_SITE_TITLE, 'LearnSphere AI');
  const when = new Date(2026, 11, 16, 22, 30);
  const english = formatDownloadedAt(when, 'en');
  assert.match(english, /2026/);
  assert.match(english, /\d{1,2}:\d{2}/);
  const bangla = formatDownloadedAt(when, 'bn');
  assert.ok(bangla.length > 0);
});

test('the download file name is a safe PDF name', () => {
  const name = pdfFileName('নেফ্রন: গঠন / কাজ?', new Date(2026, 11, 16));
  assert.match(name, /^AI-Teacher-নেফ্রন-গঠন-কাজ-2026-12-16\.pdf$/);
  assert.equal(pdfFileName('', new Date(2026, 11, 16)), 'AI-Teacher-chat-2026-12-16.pdf');
});

test('the chat page exposes a PDF button for the open chat and for every saved chat', () => {
  const page = readFileSync(new URL('../src/pages/chat.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8');
  const helper = readFileSync(new URL('../src/lib/chatPdf.js', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../src/lib/pdfRenderer.js', import.meta.url), 'utf8');

  assert.match(page, /downloadChatPdf/);
  assert.match(page, /PDF ডাউনলোড/);
  assert.match(page, /session__download/);
  assert.match(css, /\.session__download\s*\{/);
  assert.match(helper, /openPdfDocument/);
  assert.match(renderer, /PDF_SITE_TITLE = 'LearnSphere AI'/);
  assert.match(renderer, /PDF_TEAM_NAME = 'Team NITER_Parallax'/);
  assert.match(renderer, /logo-mark\.png/);
});
