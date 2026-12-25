/**
 * Checks for the Settings "Download PDF" data export.
 *
 * The PDF model must include every value from the JSON account export (no
 * field dropped), keep Bangla text intact, and the Settings page must offer
 * the PDF option next to the existing JSON download.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildDataPdfModel,
  dataPdfFileName,
  labelForDataKey,
} from '../src/lib/dataPdf.js';

const SAMPLE_EXPORT = {
  exportedAt: '2026-12-16T10:15:00.000Z',
  learnerId: 'local',
  account: {
    mode: 'local',
    note: 'This export belongs to a local demo profile, not an account.',
  },
  note: 'This file contains your own study material and practice records.',
  learningProfile: {
    goals: ['পড়াশোনা নিয়মিত করা'],
    minutesPerDay: 60,
    daysPerWeek: 5,
    education: { level: 'hsc', institution: 'NITER' },
  },
  materials: [
    {
      id: 'm1',
      name: 'নেফ্রন নোটস.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      pageCount: 3,
      status: 'ready',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:05:00.000Z',
    },
  ],
  passages: {
    m1: [
      {
        id: 'm1-p2-0',
        pageNumber: 2,
        heading: 'নেফ্রনের গঠন',
        text: 'নেফ্রন হলো বৃক্কের কার্যকরী একক, যা রক্ত পরিশোধন করে মূত্র তৈরি করে।',
      },
    ],
  },
  sessions: [
    {
      id: 's1',
      title: 'নেফ্রন প্রশ্ন',
      createdAt: '2026-12-16T09:00:00.000Z',
      messages: [
        { role: 'user', content: 'নেফ্রন কী?', mode: 'simple', length: 'standard' },
        {
          role: 'assistant',
          content: '**নেফ্রন হলো বৃক্কের কার্যকরী একক** [S1]।',
          mode: 'simple',
          citations: [
            {
              id: 'S1',
              documentName: 'নেফ্রন নোটস.pdf',
              pageNumber: 2,
              snippet: 'নেফ্রন হলো বৃক্কের কার্যকরী একক',
            },
          ],
          verification: { citationsVerified: true, citationCount: 1 },
          warnings: [],
          live: true,
        },
      ],
    },
  ],
  quizzes: [
    {
      id: 'q1',
      title: 'নেফ্রন কুইজ',
      questions: [
        {
          prompt: 'নেফ্রনের প্রধান কাজ কী?',
          options: ['রক্ত পরিশোধন', 'হৃদপিণ্ডে রক্ত পাম্প করা'],
          correctIndex: 0,
        },
      ],
    },
  ],
  attempts: [
    {
      id: 'a1',
      quizId: 'q1',
      score: 1,
      total: 1,
      passed: true,
      durationMs: 45000,
      submittedAt: '2026-12-16T09:30:00.000Z',
    },
  ],
  flashcardDecks: [
    {
      id: 'd1',
      title: 'নেফ্রন কার্ড',
      cards: [{ id: 'c1', front: 'নেফ্রন কী?', back: 'বৃক্কের কার্যকরী একক' }],
    },
  ],
  flashcardReviews: [{ id: 'r1', cardId: 'c1', grade: 4, ease: 2.5 }],
  studyPlans: [
    {
      id: 'p1',
      title: 'সাপ্তাহিক পরিকল্পনা',
      tasks: [{ id: 't1', title: 'নেফ্রন পড়া', done: false }],
    },
  ],
  learningPaths: [{ id: 'lp1', title: 'জীববিজ্ঞান পথ', steps: [{ title: 'অধ্যায় ১' }] }],
  visuals: [{ id: 'v1', title: 'নেফ্রনের ছবি', prompt: 'নেফ্রনের চিত্র আঁকো' }],
  figures: [{ id: 'f1', materialId: 'm1', pageNumber: 2, caption: 'চিত্র ১' }],
  usage: [{ day: '2026-12-16', requests: 4, tokens: 1200 }],
  jobs: [{ id: 'j1', type: 'ocr', status: 'completed', error: null }],
  feedback: [{ id: 'fb1', rating: 5, comment: 'খুব ভালো লেগেছে', createdAt: '2026-12-16T09:45:00.000Z' }],
  savedSummaries: [{ id: 'sum1', title: 'নেফ্রন সারাংশ', summary: 'নেফ্রনের মূল কথা' }],
  extraCustomKey: { nestedValue: 'এই অজানা ফিল্ডও থাকবে', flag: false },
};

function collectLeaves(node, leaves = []) {
  if (!node || typeof node !== 'object') return leaves;
  if (node.kind === 'object') {
    for (const entry of node.entries) collectLeaves(entry.node, leaves);
    return leaves;
  }
  if (node.kind === 'array') {
    for (const item of node.items) collectLeaves(item, leaves);
    return leaves;
  }
  leaves.push(node);
  return leaves;
}

test('the data PDF model includes every top-level key and every value from the export', () => {
  const model = buildDataPdfModel(SAMPLE_EXPORT, 'en');
  const sectionKeys = model.sections.map((section) => section.key);
  assert.ok(sectionKeys.includes('overview'));
  assert.ok(sectionKeys.includes('materials'));
  assert.ok(sectionKeys.includes('passages'));
  assert.ok(sectionKeys.includes('sessions'));
  assert.ok(sectionKeys.includes('quizzes'));
  assert.ok(sectionKeys.includes('extraCustomKey'), 'unknown future keys are not dropped');

  const overviewKeys = model.sections.find((section) => section.key === 'overview').entries.map((entry) => entry.key);
  assert.deepEqual(overviewKeys, ['exportedAt', 'learnerId', 'account', 'note']);

  const rootKeys = new Set([
    ...overviewKeys,
    ...sectionKeys.filter((key) => key !== 'overview'),
  ]);
  for (const key of Object.keys(SAMPLE_EXPORT)) {
    assert.ok(rootKeys.has(key), `top-level export key missing from PDF model: ${key}`);
  }

  const leaves = model.sections.flatMap((section) => {
    if (section.key === 'overview') {
      return section.entries.flatMap((entry) => collectLeaves(entry.node));
    }
    return collectLeaves(section.node);
  });
  const texts = leaves.map((leaf) => String(leaf.text ?? ''));
  const rawValues = leaves.map((leaf) => leaf.raw);

  for (const expectedText of [
    'নেফ্রন নোটস.pdf',
    'নেফ্রন হলো বৃক্কের কার্যকরী একক, যা রক্ত পরিশোধন করে মূত্র তৈরি করে।',
    'নেফ্রন কী?',
    '**নেফ্রন হলো বৃক্কের কার্যকরী একক** [S1]।',
    'নেফ্রন হলো বৃক্কের কার্যকরী একক',
    'রক্ত পরিশোধন',
    'খুব ভালো লেগেছে',
    'এই অজানা ফিল্ডও থাকবে',
    'NITER',
    'completed',
  ]) {
    assert.ok(texts.some((text) => text.includes(expectedText)), `missing text in PDF model: ${expectedText}`);
  }

  for (const expectedValue of [2048, 60, 5, 1200, 45000, 2.5, false, true]) {
    assert.ok(rawValues.includes(expectedValue), `missing value in PDF model: ${String(expectedValue)}`);
  }
  // Material name is also used as the passage group label.
  const passagesSection = model.sections.find((section) => section.key === 'passages');
  assert.match(passagesSection.node.entries[0].label, /নেফ্রন নোটস\.pdf/);
});

test('Bangla labels and values stay readable and unknown keys get sane labels', () => {
  assert.equal(labelForDataKey('documentName'), 'Document');
  assert.equal(labelForDataKey('sizeBytes'), 'Size');
  assert.equal(labelForDataKey('extraCustomKey'), 'Extra Custom Key');
  assert.equal(labelForDataKey('sessions'), 'Chat sessions');
  assert.equal(labelForDataKey('sessions', 'bn'), 'চ্যাট কথোপকথন');
  assert.equal(labelForDataKey('materials', 'bn'), 'পড়ার উপকরণ');

  const banglaModel = buildDataPdfModel(SAMPLE_EXPORT, 'bn');
  assert.equal(banglaModel.title, 'সম্পূর্ণ ডেটা এক্সপোর্ট');
  assert.equal(banglaModel.sections[0].title, 'সারসংক্ষেপ');
  assert.equal(banglaModel.sections.find((section) => section.key === 'sessions').title, 'চ্যাট কথোপকথন');
  assert.match(banglaModel.sections.find((section) => section.key === 'materials').meta, /1টি রেকর্ড/);

  const englishModel = buildDataPdfModel(SAMPLE_EXPORT, 'en');
  assert.equal(englishModel.title, 'Complete Data Export');
  assert.match(englishModel.sections.find((section) => section.key === 'materials').meta, /1 record/);
});

test('the PDF file name matches the JSON export date', () => {
  assert.equal(dataPdfFileName(new Date(2026, 11, 16)), 'learnsphere-export-2026-12-16.pdf');
});

test('Settings offers a Download PDF button next to Download JSON', () => {
  const settingsPage = readFileSync(new URL('../src/pages/settings.jsx', import.meta.url), 'utf8');
  const i18n = readFileSync(new URL('../src/lib/i18n.js', import.meta.url), 'utf8');
  const dataPdf = readFileSync(new URL('../src/lib/dataPdf.js', import.meta.url), 'utf8');

  assert.match(settingsPage, /downloadDataPdf/);
  assert.match(settingsPage, /settings\.exportPdfButton/);
  assert.match(settingsPage, /api\.exportAccount\(\)/);
  assert.match(i18n, /'settings\.exportPdfButton': 'Download PDF'/);
  assert.match(i18n, /'settings\.exportPdfButton': 'PDF ডাউনলোড'/);
  assert.match(dataPdf, /openPdfDocument/);
  assert.match(dataPdf, /triggerPdfDownload/);
});
