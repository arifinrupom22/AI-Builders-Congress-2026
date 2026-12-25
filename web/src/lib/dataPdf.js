/**
 * Full data export as a readable PDF.
 *
 * The Settings page already downloads the account export as JSON. This module
 * takes that same exported object and lays every section out as clean,
 * paginated pages with Bangla-safe text, proper paragraphs, tables/lists where
 * useful, the LearnSphere AI header and the team + download date/time footer.
 *
 * `buildDataPdfModel` is pure so the test suite can check that no field from
 * the JSON export is lost.
 */
import {
  PDF_SITE_TITLE,
  PDF_STRINGS,
  cleanInline,
  formatDownloadedAt,
  openPdfDocument,
  triggerPdfDownload,
} from './pdfRenderer.js';

const LABELS = {
  exportedAt: 'Exported at',
  learnerId: 'Profile ID',
  account: 'Account',
  note: 'Note',
  email: 'Email',
  displayName: 'Display name',
  profile: 'Study profile',
  createdAt: 'Created at',
  updatedAt: 'Updated at',
  deletedAt: 'Deleted at',
  id: 'ID',
  name: 'Name',
  filename: 'File name',
  originalName: 'File name',
  title: 'Title',
  mimeType: 'File type',
  sizeBytes: 'Size',
  pageCount: 'Pages',
  status: 'Status',
  ext: 'Extension',
  materialId: 'Material ID',
  documentName: 'Document',
  pageNumber: 'Page',
  heading: 'Heading',
  text: 'Text',
  snippet: 'Snippet',
  content: 'Content',
  role: 'Role',
  mode: 'Mode',
  length: 'Length',
  scope: 'Scope',
  materialIds: 'Material IDs',
  generationMode: 'Generation mode',
  kind: 'Kind',
  answerBasis: 'Answer basis',
  citations: 'Citations',
  warnings: 'Warnings',
  provenance: 'Provenance',
  live: 'Live',
  verification: 'Verification',
  unsupportedQuotes: 'Unsupported quotations',
  question: 'Question',
  questions: 'Questions',
  options: 'Options',
  answer: 'Answer',
  correctAnswer: 'Correct answer',
  correctIndex: 'Correct index',
  explanation: 'Explanation',
  userAnswer: 'Your answer',
  selectedIndex: 'Selected index',
  score: 'Score',
  total: 'Total',
  passed: 'Passed',
  startedAt: 'Started at',
  completedAt: 'Completed at',
  submittedAt: 'Submitted at',
  durationMs: 'Duration (ms)',
  front: 'Front',
  back: 'Back',
  cardId: 'Card ID',
  deckId: 'Deck ID',
  grade: 'Grade',
  dueAt: 'Due at',
  reviewedAt: 'Reviewed at',
  ease: 'Ease',
  intervalDays: 'Interval (days)',
  planId: 'Plan ID',
  tasks: 'Tasks',
  subject: 'Subject',
  subjects: 'Subjects',
  date: 'Date',
  minutes: 'Minutes',
  goal: 'Goal',
  goals: 'Goals',
  progress: 'Progress',
  prompt: 'Prompt',
  svg: 'SVG',
  imageUrl: 'Image URL',
  topics: 'Topics',
  mastery: 'Mastery',
  entries: 'Entries',
  items: 'Items',
  data: 'Data',
  type: 'Type',
  difficulty: 'Difficulty',
  topic: 'Topic',
  summary: 'Summary',
  sections: 'Sections',
  sources: 'Sources',
  keyPoints: 'Key points',
  flashcards: 'Flashcards',
  quiz: 'Quiz',
  feedback: 'Feedback',
  rating: 'Rating',
  comment: 'Comment',
  message: 'Message',
  usage: 'AI usage',
  tokens: 'Tokens',
  requests: 'Requests',
  jobId: 'Job ID',
  error: 'Error',
  attempts: 'Quiz attempts',
  savedAt: 'Saved at',
  version: 'Version',
  examDate: 'Exam date',
  minutesPerDay: 'Minutes per day',
  daysPerWeek: 'Days per week',
  educationLevel: 'Education level',
  institution: 'Institution',
  program: 'Program',
  semester: 'Semester',
  practiceLanguage: 'Practice language',
  // Section labels
  learningProfile: 'Learning profile',
  materials: 'Study materials',
  passages: 'Material passages',
  sessions: 'Chat sessions',
  savedSummaries: 'Saved summaries',
  quizzes: 'Quizzes',
  flashcardDecks: 'Flashcard decks',
  flashcardReviews: 'Flashcard reviews',
  studyPlans: 'Study plans',
  learningPaths: 'Learning paths',
  visuals: 'Visual explanations',
  figures: 'Extracted figures',
  jobs: 'Background jobs',
  emailSent: 'Email status',
  uid: 'Account ID',
};

const OVERVIEW_KEYS = ['exportedAt', 'learnerId', 'account', 'note'];
const PREFERRED_SECTIONS = [
  'learningProfile',
  'materials',
  'passages',
  'sessions',
  'savedSummaries',
  'quizzes',
  'attempts',
  'flashcardDecks',
  'flashcardReviews',
  'studyPlans',
  'learningPaths',
  'visuals',
  'figures',
  'usage',
  'jobs',
  'feedback',
];

const LABELS_BN = {
  exportedAt: 'এক্সপোর্টের সময়',
  learnerId: 'প্রোফাইল আইডি',
  account: 'অ্যাকাউন্ট',
  note: 'নোট',
  email: 'ইমেইল',
  displayName: 'প্রদর্শিত নাম',
  profile: 'পড়ার প্রোফাইল',
  createdAt: 'তৈরি হয়েছে',
  updatedAt: 'হালনাগাদ হয়েছে',
  id: 'আইডি',
  name: 'নাম',
  title: 'শিরোনাম',
  mimeType: 'ফাইলের ধরন',
  sizeBytes: 'আকার',
  pageCount: 'পৃষ্ঠা সংখ্যা',
  status: 'অবস্থা',
  materialId: 'উপকরণ আইডি',
  documentName: 'নথি',
  pageNumber: 'পৃষ্ঠা',
  heading: 'শিরোনাম',
  text: 'লেখা',
  snippet: 'অংশ',
  content: 'বিষয়বস্তু',
  role: 'ভূমিকা',
  mode: 'মোড',
  length: 'দৈর্ঘ্য',
  scope: 'পরিসর',
  citations: 'উৎস',
  warnings: 'সতর্কতা',
  question: 'প্রশ্ন',
  questions: 'প্রশ্নসমূহ',
  options: 'বিকল্প',
  answer: 'উত্তর',
  correctAnswer: 'সঠিক উত্তর',
  correctIndex: 'সঠিক সূচক',
  explanation: 'ব্যাখ্যা',
  score: 'স্কোর',
  total: 'মোট',
  passed: 'উত্তীর্ণ',
  startedAt: 'শুরুর সময়',
  completedAt: 'শেষের সময়',
  submittedAt: 'জমা দেওয়ার সময়',
  durationMs: 'সময় (মিলিসেকেন্ড)',
  front: 'সামনের দিক',
  back: 'পেছনের দিক',
  grade: 'গ্রেড',
  dueAt: 'নির্ধারিত সময়',
  reviewedAt: 'পুনরালোচনার সময়',
  ease: 'সহজতা',
  intervalDays: 'বিরতি (দিন)',
  tasks: 'কাজ',
  subject: 'বিষয়',
  subjects: 'বিষয়সমূহ',
  date: 'তারিখ',
  minutes: 'মিনিট',
  goal: 'লক্ষ্য',
  goals: 'লক্ষ্যসমূহ',
  progress: 'অগ্রগতি',
  prompt: 'প্রম্পট',
  topics: 'বিষয়',
  summary: 'সারাংশ',
  sources: 'সূত্র',
  feedback: 'মতামত',
  rating: 'রেটিং',
  comment: 'মন্তব্য',
  message: 'বার্তা',
  tokens: 'টোকেন',
  requests: 'অনুরোধ',
  error: 'ত্রুটি',
  savedAt: 'সংরক্ষণের সময়',
  examDate: 'পরীক্ষার তারিখ',
  minutesPerDay: 'দৈনিক মিনিট',
  daysPerWeek: 'সাপ্তাহিক দিন',
  educationLevel: 'শিক্ষার স্তর',
  institution: 'প্রতিষ্ঠান',
  program: 'প্রোগ্রাম',
  semester: 'সেমিস্টার',
  practiceLanguage: 'অনুশীলনের ভাষা',
  learningProfile: 'পড়ার প্রোফাইল',
  materials: 'পড়ার উপকরণ',
  passages: 'উপকরণের অনুচ্ছেদ',
  sessions: 'চ্যাট কথোপকথন',
  savedSummaries: 'সংরক্ষিত সারাংশ',
  quizzes: 'কুইজ',
  attempts: 'কুইজের প্রচেষ্টা',
  flashcardDecks: 'ফ্ল্যাশকার্ড ডেক',
  flashcardReviews: 'ফ্ল্যাশকার্ড পুনরালোচনা',
  studyPlans: 'পড়ার পরিকল্পনা',
  learningPaths: 'শেখার পথ',
  visuals: 'ভিজ্যুয়াল ব্যাখ্যা',
  figures: 'সংগৃহীত চিত্র',
  jobs: 'ব্যাকগ্রাউন্ড কাজ',
  usage: 'AI ব্যবহার',
  verification: 'যাচাই',
  provenance: 'উৎসের বিবরণ',
  answerBasis: 'উত্তরের ভিত্তি',
  generationMode: 'তৈরির ধরন',
  materialIds: 'উপকরণ আইডিসমূহ',
  unsupportedQuotes: 'অসমর্থিত উদ্ধৃতি',
  live: 'লাইভ',
  kind: 'ধরন',
  type: 'ধরন',
  difficulty: 'কঠিনতা',
  topic: 'বিষয়',
  quizId: 'কুইজ আইডি',
  done: 'সম্পন্ন',
  citationsVerified: 'উৎস যাচাই হয়েছে',
  citationCount: 'উৎসের সংখ্যা',
  evidence: 'প্রমাণ',
  verified: 'যাচাই হয়েছে',
  unsupported: 'অসমর্থিত',
  cannotJudge: 'যাচাই করা যায়নি',
  uncited: 'উৎসবিহীন',
  crossLanguageClaims: 'ভিন্ন ভাষার দাবি',
  retried: 'আবার চেষ্টা করা হয়েছে',
  unsupportedClaimsRemoved: 'অসমর্থিত দাবি সরানো হয়েছে',
  selectedIndex: 'নির্বাচিত সূচক',
  userAnswer: 'আপনার উত্তর',
  cards: 'কার্ড',
  steps: 'ধাপ',
  caption: 'ক্যাপশন',
  day: 'দিন',
  difficulty: 'কঠিনতা',
  correct: 'সঠিক',
  incorrect: 'ভুল',
  skipped: 'বাদ দেওয়া হয়েছে',
};

export function labelForDataKey(key, language = 'en') {
  const text = String(key ?? '');
  if (language === 'bn' && LABELS_BN[text]) return LABELS_BN[text];
  if (LABELS[text]) return LABELS[text];
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return text;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function looksLikeIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?/.test(String(value ?? ''));
}

function formatDateValue(value, language) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    const hasTime = String(value).includes('T') || /\d{2}:\d{2}/.test(String(value));
    return date.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      ...(hasTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    });
  } catch {
    return String(value);
  }
}

function toNode(value, key, language, context = {}) {
  if (value === null || value === undefined) return { kind: 'empty', key, text: '—' };
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: 'empty', key, text: 'None' };
    return {
      kind: 'array',
      key,
      items: value.map((item, index) => toNode(item, key, language, { ...context, index })),
    };
  }
  if (typeof value === 'object') {
    let entries = Object.entries(value).map(([childKey, childValue]) => ({
      key: childKey,
      label: labelForDataKey(childKey, language),
      node: toNode(childValue, childKey, language, context),
    }));
    if (key === 'passages' && context.materialNames instanceof Map) {
      entries = entries.map((entry) => {
        const materialName = context.materialNames.get(entry.key);
        return materialName ? { ...entry, label: `${materialName} · ${entry.key}` } : entry;
      });
    }
    if (entries.length === 0) return { kind: 'empty', key, text: 'None' };
    return { kind: 'object', key, entries };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { kind: 'empty', key, text: '—' };
    if (looksLikeIsoDate(trimmed) && /(?:At|Date|date)$/.test(String(key))) {
      return {
        kind: 'date',
        key,
        raw: value,
        text: formatDateValue(trimmed, language),
      };
    }
    return {
      kind: 'string',
      key,
      raw: value,
      text: value,
      markdown: ['content', 'answer', 'explanation', 'summary'].includes(String(key)),
    };
  }
  if (typeof value === 'boolean') {
    return { kind: 'scalar', key, raw: value, text: value ? 'Yes' : 'No' };
  }
  return { kind: 'scalar', key, raw: value, text: String(value) };
}

/**
 * Build a complete, ordered outline of the export JSON. Every top-level key,
 * nested field and array item from the export appears in the model.
 */
export function buildDataPdfModel(data, language = 'en') {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const materialNames = new Map();
  if (Array.isArray(source.materials)) {
    for (const material of source.materials) {
      if (material && material.id) {
        materialNames.set(material.id, material.title || material.name || material.filename || material.id);
      }
    }
  }
  const context = { materialNames };
  const sections = [];

  const overviewEntries = [];
  for (const key of OVERVIEW_KEYS) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      overviewEntries.push({
        key,
        label: labelForDataKey(key, language),
        node: toNode(source[key], key, language, context),
      });
    }
  }
  sections.push({
    key: 'overview',
    title: language === 'bn' ? 'সারসংক্ষেপ' : 'Overview',
    meta: '',
    node: null,
    entries: overviewEntries,
  });

  const remaining = Object.keys(source).filter((key) => !OVERVIEW_KEYS.includes(key));
  const ordered = [
    ...PREFERRED_SECTIONS.filter((key) => remaining.includes(key)),
    ...remaining.filter((key) => !PREFERRED_SECTIONS.includes(key)),
  ];

  for (const key of ordered) {
    const value = source[key];
    const node = toNode(value, key, language, context);
    let meta = '';
    if (Array.isArray(value)) {
      const count = value.length;
      meta =
        language === 'bn'
          ? `${count}টি রেকর্ড`
          : `${count} record${count === 1 ? '' : 's'}`;
    } else if (value && typeof value === 'object') {
      const count = Object.keys(value).length;
      meta =
        language === 'bn'
          ? `${count}টি অংশ`
          : `${count} group${count === 1 ? '' : 's'}`;
    }
    sections.push({
      key,
      title: labelForDataKey(key, language),
      meta,
      node,
      entries: null,
    });
  }

  return {
    language: language === 'bn' ? 'bn' : 'en',
    exportedAt: source.exportedAt ?? null,
    learnerId: source.learnerId ?? null,
    title: language === 'bn' ? 'সম্পূর্ণ ডেটা এক্সপোর্ট' : 'Complete Data Export',
    sections,
  };
}

export function dataPdfFileName(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  const stamp = !Number.isNaN(value.getTime())
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : 'export';
  return `learnsphere-export-${stamp}.pdf`;
}

function formatBytesValue(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const rounded = size >= 10 || index === 0 ? Math.round(size) : Math.round(size * 10) / 10;
  return `${rounded} ${units[index]}`;
}

function displayScalar(node, key) {
  if (key === 'durationMs' && typeof node.raw === 'number') {
    const seconds = Math.round(node.raw / 1000);
    return `${node.text} (${seconds}s)`;
  }
  if (key === 'sizeBytes' && typeof node.raw === 'number') {
    return `${formatBytesValue(node.raw)} (${node.raw} bytes)`;
  }
  return node.text;
}

function isShortText(text) {
  return typeof text === 'string' && text.length <= 90 && !text.includes('\n');
}

function fieldLabel(doc, text) {
  doc.ensureSpace(54);
  doc.drawWrapped(String(text), {
    size: 10.4,
    lineHeight: 16,
    weight: 600,
    color: '#5b6976',
  });
  doc.space(1);
}

function groupLabel(doc, text) {
  doc.space(3);
  doc.ensureSpace(62);
  doc.drawWrapped(String(text), {
    size: 12.2,
    lineHeight: 19.5,
    weight: 600,
    color: '#2f4a5c',
  });
  doc.space(3);
}

function deriveItemTitle(node, labels) {
  const preferred = ['title', 'name', 'heading', 'question', 'prompt', 'front', 'label', 'topic', 'subject', 'code', 'id'];
  if (node.kind === 'object') {
    for (const key of preferred) {
      const entry = node.entries.find((item) => item.key === key);
      if (!entry) continue;
      if (entry.node.kind === 'string' && entry.node.text) {
        return { text: entry.node.text, usedKey: key };
      }
      if (entry.node.kind === 'scalar' && entry.node.text) {
        return { text: entry.node.text, usedKey: key };
      }
    }
  }
  return { text: labels.item, usedKey: null };
}

function renderMessages(doc, node, ctx) {
  const strings = doc.strings;
  const labels = ctx.labels;
  let questionNumber = 0;
  let answerNumber = 0;

  node.items.forEach((item, index) => {
    if (item.kind !== 'object') {
      renderEntry(doc, { label: `${labels.item} ${index + 1}`, key: 'message', node: item }, { ...ctx, topLevel: false });
      return;
    }
    const entries = item.entries;
    const roleEntry = entries.find((entry) => entry.key === 'role');
    const contentEntry = entries.find((entry) => entry.key === 'content');
    const citationsEntry = entries.find((entry) => entry.key === 'citations');
    const role = roleEntry?.node?.text ?? '';

    if (role === 'user') {
      questionNumber += 1;
      doc.questionPanel(
        `${strings.question} ${questionNumber}`,
        contentEntry?.node?.text ? cleanInline(contentEntry.node.text) : '',
      );
    } else if (role === 'assistant') {
      answerNumber += 1;
      doc.label(`${strings.answer} ${answerNumber}`, '#0b6f5c');
      if (contentEntry?.node?.text) {
        doc.markdown(contentEntry.node.text);
      }
    } else {
      doc.subheading(role ? `${labels.item} · ${role}` : `${labels.item} ${index + 1}`);
      if (contentEntry?.node?.text) doc.markdown(contentEntry.node.text);
    }

    if (citationsEntry && citationsEntry.node.kind !== 'empty') {
      renderEntry(doc, citationsEntry, { ...ctx, topLevel: false });
    }

    // Every other field (role, timestamps, mode, verification, warnings, ...)
    // is still included, shown as compact details after the readable content.
    const details = entries.filter((entry) => entry.key !== 'content' && entry.key !== 'citations');
    if (details.length > 0) {
      doc.space(2);
      fieldLabel(doc, labels.details);
      for (const entry of details) {
        renderEntry(doc, entry, { ...ctx, topLevel: false });
      }
    }

    if (index < node.items.length - 1) {
      doc.space(5);
      doc.rule(0, 11);
    }
  });
}

function renderArray(doc, label, key, node, ctx, { skipLabel = false, topLevel = false } = {}) {
  const labels = ctx.labels;
  if (node.items.length === 0) {
    if (label) doc.fieldRow(label, labels.none);
    return;
  }

  const simple = node.items.every(
    (item) =>
      ['scalar', 'date', 'string'].includes(item.kind) &&
      !item.markdown &&
      isShortText(item.text),
  );
  if (simple) {
    const texts = node.items.map((item, index) => displayScalar(item, key));
    if (key === 'options' || texts.length > 3 || texts.join(', ').length > 100) {
      if (label && !skipLabel) fieldLabel(doc, label);
      doc.bullets(texts, false);
      doc.space(3);
    } else if (label) {
      doc.fieldRow(label, texts.join(', '));
    } else {
      doc.drawWrapped(texts.join(', '));
      doc.space(7);
    }
    return;
  }

  if (key === 'citations') {
    if (label && !skipLabel) groupLabel(doc, label);
    node.items.forEach((item, index) => {
      if (item.kind !== 'object') {
        doc.fieldRow(`${labels.item} ${index + 1}`, displayScalar(item, key));
        return;
      }
      const byKey = new Map(item.entries.map((entry) => [entry.key, entry]));
      const id = byKey.get('id')?.node?.text ?? '';
      const documentName = byKey.get('documentName')?.node?.text ?? byKey.get('document')?.node?.text ?? '';
      const page =
        byKey.get('pageNumber')?.node?.text !== undefined ? ` · ${labels.page ?? 'page'} ${byKey.get('pageNumber').node.text}` : '';
      const heading = `${id ? `[${id}] ` : ''}${documentName || labels.source || labels.item}${page}`;
      doc.subheading(heading);
      const skip = new Set(['id', 'documentName', 'document', 'pageNumber']);
      for (const entry of item.entries) {
        if (skip.has(entry.key)) continue;
        renderEntry(doc, entry, { ...ctx, topLevel: false });
      }
      doc.space(4);
    });
    return;
  }

  if (!skipLabel && label) groupLabel(doc, label);

  const objectItems = node.items.every((item) => item.kind === 'object');
  if (!objectItems) {
    node.items.forEach((item, index) => {
      if (item.kind === 'object') {
        const title = deriveItemTitle(item, labels);
        doc.subheading(`${index + 1}. ${title.text}`);
        for (const entry of item.entries) {
          if (entry.key === title.usedKey) continue;
          renderEntry(doc, entry, { ...ctx, topLevel: false });
        }
        doc.space(5);
      } else if (item.kind === 'array') {
        renderArray(doc, `${labels.item} ${index + 1}`, key, item, { ...ctx, topLevel: false });
      } else {
        renderEntry(doc, { label: `${labels.item} ${index + 1}`, key, node: item }, { ...ctx, topLevel: false });
      }
    });
    return;
  }

  node.items.forEach((item, index) => {
    const title = deriveItemTitle(item, labels);
    doc.subheading(`${index + 1}. ${title.text}`);
    for (const entry of item.entries) {
      if (entry.key === title.usedKey) continue;
      if (entry.key === 'messages' && entry.node.kind === 'array') {
        renderEntry(doc, { ...entry, label: entry.label }, { ...ctx, topLevel: false });
        continue;
      }
      renderEntry(doc, entry, { ...ctx, topLevel: false });
    }
    if (index < node.items.length - 1) {
      doc.space(4);
      doc.rule(0, 10);
    } else if (!topLevel) {
      doc.space(6);
    }
  });
}

function renderEntry(doc, entry, ctx = {}) {
  const { label, key, node } = entry;
  const labels = ctx.labels ?? { details: 'Details', item: 'Item', none: 'None' };

  if (node.kind === 'empty') {
    doc.fieldRow(label, node.text);
    return;
  }
  if (node.kind === 'scalar' || node.kind === 'date') {
    doc.fieldRow(label, displayScalar(node, key));
    return;
  }
  if (node.kind === 'string') {
    if (key === 'messages') {
      // Defensive: messages should be an array, but never hide the text.
      doc.fieldRow(label, node.text);
      return;
    }
    if (!node.markdown && isShortText(node.text)) {
      doc.fieldRow(label, cleanInline(node.text));
      return;
    }
    fieldLabel(doc, label);
    if (node.markdown) {
      doc.markdown(node.text);
    } else {
      doc.drawWrapped(cleanInline(node.text), { size: 12.1, lineHeight: 20.5, weight: 500 });
      doc.space(7);
    }
    return;
  }
  if (node.kind === 'array') {
    if (key === 'messages') {
      groupLabel(doc, label);
      renderMessages(doc, node, ctx);
      doc.space(5);
      return;
    }
    renderArray(doc, label, key, node, ctx);
    return;
  }
  if (node.kind === 'object') {
    groupLabel(doc, label);
    for (const child of node.entries) {
      if (child.key === 'messages' && child.node.kind === 'array') {
        renderEntry(doc, child, ctx);
        continue;
      }
      renderEntry(doc, child, ctx);
    }
    doc.space(4);
  }
}

/**
 * Render every section of the exported data into a downloadable PDF.
 */
export async function renderDataPdf(data, options = {}) {
  const language = options.language === 'bn' ? 'bn' : 'en';
  const generatedAt = options.generatedAt instanceof Date ? options.generatedAt : new Date(options.generatedAt ?? Date.now());
  const strings = PDF_STRINGS[language];
  const labels =
    language === 'bn'
      ? {
          details: 'বিস্তারিত তথ্য',
          item: 'আইটেম',
          none: 'কোনো তথ্য নেই',
          page: 'পৃষ্ঠা',
          source: 'উৎস',
          profile: 'প্রোফাইল',
          exported: 'এক্সপোর্টের সময়',
        }
      : {
          details: 'Details',
          item: 'Item',
          none: 'None',
          page: 'page',
          source: 'Source',
          profile: 'Profile',
          exported: 'Exported',
        };

  const doc = await openPdfDocument({
    language,
    generatedAt,
    logoUrl: options.logoUrl,
    headerSubtitle:
      language === 'bn'
        ? 'AI Teacher · সম্পূর্ণ ডেটা এক্সপোর্ট'
        : 'AI Teacher · Complete Data Export',
  });

  const model = buildDataPdfModel(data, language);
  const metaParts = [`${PDF_SITE_TITLE}`];
  if (model.learnerId) metaParts.push(`${labels.profile}: ${model.learnerId}`);
  if (model.exportedAt) {
    metaParts.push(`${labels.exported}: ${formatDownloadedAt(new Date(model.exportedAt), language)}`);
  }
  doc.title(model.title, metaParts.join(' · '));
  doc.drawWrapped(
    language === 'bn'
      ? 'এই PDF-এ আপনার সেটিংসের ডেটা এক্সপোর্টের সব অংশ রয়েছে: প্রোফাইল, উপকরণ, চ্যাট, কুইজ, ফ্ল্যাশকার্ড, পরিকল্পনা ও অগ্রগতি।'
      : 'This PDF contains every part of your Settings data export: profile, materials, chats, quizzes, flashcards, plans and progress.',
    { size: 11.8, lineHeight: 20, weight: 500, color: '#425466' },
  );
  doc.space(8);

  const ctx = { labels, language };
  for (const section of model.sections) {
    doc.sectionTitle(section.title, section.meta);
    if (section.key === 'overview') {
      for (const entry of section.entries) {
        renderEntry(doc, entry, ctx);
      }
      continue;
    }
    const node = section.node;
    const empty =
      node.kind === 'empty' ||
      (node.kind === 'array' && node.items.length === 0) ||
      (node.kind === 'object' && node.entries.length === 0) ||
      (node.kind === 'string' && !node.text.trim());
    if (empty) {
      doc.fieldRow(labels.none, '—');
      continue;
    }
    if (node.kind === 'array') {
      renderArray(doc, section.title, section.key, node, ctx, { skipLabel: true, topLevel: true });
    } else if (node.kind === 'object') {
      for (const entry of node.entries) {
        renderEntry(doc, entry, ctx);
      }
    } else {
      renderEntry(doc, { label: section.title, key: section.key, node }, ctx);
    }
  }

  return doc.finish(dataPdfFileName(generatedAt));
}

/** Build and download the complete data export PDF. */
export async function downloadDataPdf(data, options = {}) {
  const result = await renderDataPdf(data, options);
  triggerPdfDownload(result.blob, result.fileName);
  return result;
}
