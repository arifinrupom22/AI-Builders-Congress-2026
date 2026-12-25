/**
 * Shared PDF page renderer for LearnSphere AI.
 *
 * Pages are drawn with the browser's own text shaper on a canvas, so Bangla
 * stays readable, then each page is embedded as a JPEG inside a small PDF
 * written directly in the browser. Both the per-chat export and the full data
 * export use this same layout engine so headers, footers, spacing and page
 * breaks stay consistent.
 *
 * Pure helpers are exported for the no-browser test suite.
 */

export const PDF_TEAM_NAME = 'Team NITER_Parallax';
export const PDF_SITE_TITLE = 'LearnSphere AI';
export const PDF_PRODUCT_TITLE = 'AI Teacher';

const PAGE_W = 794; // A4 width at 96 dpi, in CSS pixels
const PAGE_H = 1123;
const PAGE_W_PT = 595.28;
const PAGE_H_PT = 841.89;
const SCALE = 2;
const JPEG_QUALITY = 0.92;
const MARGIN_X = 54;
const HEADER_H = 78;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const CONTENT_TOP = HEADER_H + 24;
const CONTENT_BOTTOM = PAGE_H - 72;

const INK = '#14212b';
const MUTED = '#5b6976';
const LINE = '#d8e0e8';
const ACCENT = '#0f5d7a';
const ANSWER_ACCENT = '#0b6f5c';
const SOFT_BG = '#f3f7fa';
const TABLE_HEAD_BG = '#e7f0f6';
const TABLE_ALT_BG = '#f8fafc';
const QUESTION_BG = '#f1f6fa';

const FONT_STACK = `'Noto Sans Bengali', 'Nirmala UI', 'Segoe UI', 'SolaimanLipi', Arial, sans-serif`;
const MONO_STACK = `'Consolas', 'Noto Sans Bengali', 'Courier New', monospace`;

export const PDF_STRINGS = {
  en: {
    question: 'Question',
    answer: 'Answer',
    sources: 'Sources',
    page: 'page',
    source: 'Source',
    downloaded: 'Downloaded:',
    transcript: 'AI Teacher · Chat Transcript',
    general: 'General explanation — not from your uploaded material',
    pageNumber: (index) => `Page ${index}`,
    questionCount: (count) => `${count} question${count === 1 ? '' : 's'}`,
    answerCount: (count) => `${count} answer${count === 1 ? '' : 's'}`,
    conversation: 'AI Teacher conversation',
  },
  bn: {
    question: 'প্রশ্ন',
    answer: 'উত্তর',
    sources: 'সূত্র',
    page: 'পৃষ্ঠা',
    source: 'উৎস',
    downloaded: 'ডাউনলোড:',
    transcript: 'AI Teacher · চ্যাট ট্রান্সক্রিপ্ট',
    general: 'সাধারণ ব্যাখ্যা — আপনার আপলোড করা উপকরণ থেকে নয়',
    pageNumber: (index) => `পৃষ্ঠা ${index}`,
    questionCount: (count) => `${count}টি প্রশ্ন`,
    answerCount: (count) => `${count}টি উত্তর`,
    conversation: 'AI Teacher কথোপকথন',
  },
};

/** Local download date and time, in the reader's language. */
export function formatDownloadedAt(date = new Date(), language = 'en') {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  try {
    return value.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return value.toISOString();
  }
}

/** Stable, filesystem-safe PDF name; Bangla words are kept when present. */
export function pdfFileName(title, date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  const valid = !Number.isNaN(value.getTime());
  const stamp = valid
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : 'chat';
  const clean = String(title ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${clean ? `AI-Teacher-${clean}` : 'AI-Teacher-chat'}-${stamp}.pdf`;
}

/** Remove inline markdown markers without touching Bangla or [S#] markers. */
export function cleanInline(text) {
  return String(text ?? '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    // Single-asterisk / single-underscore italics, but not maths such as 2 * 3 * 4.
    .replace(/(^|[\s(])\*(?!\s)([^*\n]*?\S)\*(?=$|[\s).,;:!?।\u2013\u2014])/g, '$1$2')
    .replace(/(^|[\s(])_(?!\s)([^_\n]*?\S)_(?=$|[\s).,;:!?।\u2013\u2014])/g, '$1$2')
    .trim();
}

const BULLET_LINE_RE = /^\s{0,3}[-*+•●▪◦‣]\s+/;

function parseTableRow(line) {
  const trimmed = String(line).trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cleanInline(cell));
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(String(line));
}

function isTableStart(lines, index) {
  const line = lines[index];
  const next = lines[index + 1];
  return Boolean(
    line &&
      next &&
      line.includes('|') &&
      isTableSeparator(next) &&
      parseTableRow(line).length > 1,
  );
}

function isBlockStart(lines, index) {
  const line = lines[index];
  const trimmed = line.trim();
  return (
    /^```/.test(trimmed) ||
    /^\s{0,3}(#{1,6})\s+/.test(line) ||
    /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line) ||
    /^\s{0,3}>\s?/.test(line) ||
    BULLET_LINE_RE.test(line) ||
    /^\s{0,3}\d+[.)]\s+/.test(line) ||
    isTableStart(lines, index)
  );
}

/** Turn markdown into plain blocks that can be drawn on a page. */
export function parseMarkdownBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^```/.test(trimmed)) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: Math.min(3, heading[1].length), text: cleanInline(heading[2]) });
      i += 1;
      continue;
    }

    // A whole line in bold ("**Direct answer**", "**From your material**")
    // is a small heading in the model's answers, not a plain body sentence.
    const boldHeading = line.match(/^\s{0,3}\*\*([^*]+)\*\*\s*:?\s*$/) ?? line.match(/^\s{0,3}__([^_]+)__\s*:?\s*$/);
    if (boldHeading) {
      blocks.push({ type: 'heading', level: 3, text: cleanInline(boldHeading[1]) });
      i += 1;
      continue;
    }

    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quote.push(cleanInline(lines[i].replace(/^\s{0,3}>\s?/, '')));
        i += 1;
      }
      blocks.push({ type: 'quote', text: quote.join(' ') });
      continue;
    }

    if (BULLET_LINE_RE.test(line)) {
      const items = [];
      while (i < lines.length && BULLET_LINE_RE.test(lines[i])) {
        items.push(cleanInline(lines[i].replace(BULLET_LINE_RE, '')));
        i += 1;
      }
      blocks.push({ type: 'bullets', items });
      continue;
    }

    if (/^\s{0,3}\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s{0,3}\d+[.)]\s+/.test(lines[i])) {
        items.push(cleanInline(lines[i].replace(/^\s{0,3}\d+[.)]\s+/, '')));
        i += 1;
      }
      blocks.push({ type: 'numbered', items });
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = parseTableRow(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: cleanInline(paragraph.join(' ')) });
  }

  return blocks;
}

/**
 * Pair user questions with the assistant answer that follows each one. A turn
 * without an answer (for example an interrupted request) is kept, not dropped.
 */
export function buildQaTurns(messages = []) {
  const turns = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message.content !== 'string' || !message.content.trim()) continue;
    if (message.role === 'user') {
      turns.push({ question: message, answer: null });
    } else if (message.role === 'assistant') {
      const last = turns[turns.length - 1];
      if (last && !last.answer) last.answer = message;
      else turns.push({ question: null, answer: message });
    }
  }
  return turns;
}

/**
 * Build a minimal valid PDF with one full-page JPEG image per page. The JPEG
 * bytes are embedded directly with /DCTDecode, so no re-encoding happens here.
 */
export function buildPdfBytesFromJpegPages(pages) {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error('PDF needs at least one page');
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let offset = 0;

  const pushBytes = (bytes) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };
  const pushText = (text) => pushBytes(encoder.encode(text));
  const beginObject = (number) => {
    offsets[number] = offset;
    pushText(`${number} 0 obj\n`);
  };

  let nextObject = 3;
  const entries = pages.map((page, index) => {
    const pageObject = nextObject;
    const imageObject = nextObject + 1;
    const contentObject = nextObject + 2;
    nextObject += 3;
    return { page, index, pageObject, imageObject, contentObject };
  });

  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]); // %PDF-1.4\n
  const binaryComment = new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  pushBytes(header);
  pushBytes(binaryComment);

  beginObject(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  beginObject(2);
  const kids = entries.map((entry) => `${entry.pageObject} 0 R`).join(' ');
  pushText(`<< /Type /Pages /Kids [${kids}] /Count ${entries.length} >>\nendobj\n`);

  for (const entry of entries) {
    const { page, pageObject, imageObject, contentObject } = entry;
    if (!page || !page.jpeg || !page.jpeg.byteLength) throw new Error('PDF page image is missing');
    const width = Math.max(1, Math.round(page.width));
    const height = Math.max(1, Math.round(page.height));

    beginObject(pageObject);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W_PT} ${PAGE_H_PT}] ` +
        `/Resources << /XObject << /Im0 ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>\nendobj\n`,
    );

    beginObject(imageObject);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.byteLength} >>\nstream\n`,
    );
    pushBytes(page.jpeg);
    pushText('\nendstream\nendobj\n');

    const content = `q\n${PAGE_W_PT} 0 0 ${PAGE_H_PT} 0 0 cm\n/Im0 Do\nQ\n`;
    beginObject(contentObject);
    pushText(`<< /Length ${encoder.encode(content).byteLength} >>\nstream\n${content}endstream\nendobj\n`);
  }

  const xrefOffset = offset;
  pushText(`xref\n0 ${nextObject}\n0000000000 65535 f \n`);
  for (let number = 1; number < nextObject; number += 1) {
    pushText(`${String(offsets[number]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${nextObject} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Canvas drawing helpers
// ---------------------------------------------------------------------------

function fontString(weight, size, family = FONT_STACK) {
  return `${weight} ${size}px ${family}`;
}

function graphemes(text) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

/** Word/character wrapping that keeps Bangla clusters together. */
function wrapText(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }
    const words = paragraph.trim().split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = '';
      }
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
        continue;
      }
      // A single very long word or URL: break between grapheme clusters, never
      // between a Bangla consonant and its vowel sign.
      let part = '';
      for (const cluster of graphemes(word)) {
        if (part && ctx.measureText(part + cluster).width > maxWidth) {
          lines.push(part);
          part = cluster;
        } else {
          part += cluster;
        }
      }
      line = part;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || !src) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function prepareFonts() {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load("500 12.6px 'Noto Sans Bengali'", 'বাংলা'),
      document.fonts.load("600 18px 'Noto Sans Bengali'", 'বাংলা'),
      document.fonts.ready,
    ]);
  } catch {
    // Use the system Bangla font when the webfont cannot be loaded.
  }
}

export function defaultLogoUrl() {
  if (typeof window === 'undefined') return '';
  try {
    return new URL('/logo-mark.png', window.location.href).href;
  } catch {
    return '/logo-mark.png';
  }
}

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function countNonEmptyFrom(lines, start) {
  let count = 0;
  for (let i = start; i < lines.length; i += 1) if (lines[i]) count += 1;
  return count;
}

/**
 * Open a PDF document with the shared LearnSphere header/footer and a small
 * drawing API. Fonts and the logo are ready before the first drawing call.
 */
export async function openPdfDocument(options = {}) {
  const language = options.language === 'bn' ? 'bn' : 'en';
  const t = PDF_STRINGS[language];
  const generatedAt = options.generatedAt instanceof Date ? options.generatedAt : new Date(options.generatedAt ?? Date.now());
  const downloadedAt = formatDownloadedAt(generatedAt, language);
  const headerSubtitle = options.headerSubtitle ?? t.transcript;
  const logoUrl = options.logoUrl ?? defaultLogoUrl();

  await prepareFonts();
  const logo = await loadImage(logoUrl);

  const jpegPages = [];
  let current = null;
  let y = CONTENT_TOP;

  const drawChrome = (canvas, ctx, pageNumber) => {
    ctx.save();
    ctx.textBaseline = 'alphabetic';

    const gradient = ctx.createLinearGradient(0, 0, PAGE_W, 0);
    gradient.addColorStop(0, ACCENT);
    gradient.addColorStop(1, ANSWER_ACCENT);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, PAGE_W, 5);

    const logoSize = 38;
    const logoX = MARGIN_X;
    const logoY = 23;
    if (logo && logo.width && logo.height) {
      const ratio = Math.min(logoSize / logo.width, logoSize / logo.height);
      const drawW = logo.width * ratio;
      const drawH = logo.height * ratio;
      ctx.drawImage(
        logo,
        logoX + (logoSize - drawW) / 2,
        logoY + (logoSize - drawH) / 2,
        drawW,
        drawH,
      );
    } else {
      ctx.fillStyle = ACCENT;
      ctx.fillRect(logoX, logoY, logoSize, logoSize);
      ctx.fillStyle = '#ffffff';
      ctx.font = fontString(600, 13);
      ctx.textAlign = 'center';
      ctx.fillText('AI', logoX + logoSize / 2, logoY + 24);
      ctx.textAlign = 'left';
    }

    const titleX = logoX + logoSize + 12;
    ctx.fillStyle = INK;
    ctx.font = fontString(600, 18);
    ctx.textAlign = 'left';
    ctx.fillText(PDF_SITE_TITLE, titleX, 40);
    ctx.fillStyle = ACCENT;
    ctx.font = fontString(500, 10.3);
    ctx.fillText(headerSubtitle, titleX, 56);

    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, HEADER_H - 2.5);
    ctx.lineTo(PAGE_W - MARGIN_X, HEADER_H - 2.5);
    ctx.stroke();

    const footerLineY = PAGE_H - 50;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, footerLineY);
    ctx.lineTo(PAGE_W - MARGIN_X, footerLineY);
    ctx.stroke();

    const footerBaseline = PAGE_H - 29;
    ctx.fillStyle = INK;
    ctx.font = fontString(600, 9.2);
    ctx.textAlign = 'left';
    ctx.fillText(PDF_TEAM_NAME, MARGIN_X, footerBaseline);

    ctx.fillStyle = MUTED;
    ctx.font = fontString(500, 9.2);
    ctx.textAlign = 'center';
    ctx.fillText(t.pageNumber(pageNumber), PAGE_W / 2, footerBaseline);

    ctx.textAlign = 'right';
    ctx.fillStyle = MUTED;
    ctx.font = fontString(500, 9.2);
    ctx.fillText(`${t.downloaded} ${downloadedAt}`, PAGE_W - MARGIN_X, footerBaseline);
    ctx.restore();
  };

  const finalizeCurrent = () => {
    if (!current) return;
    const pageNumber = jpegPages.length + 1;
    drawChrome(current.canvas, current.ctx, pageNumber);
    const dataUrl = current.canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const jpeg = dataUrlToBytes(dataUrl);
    jpegPages.push({
      jpeg,
      width: current.canvas.width,
      height: current.canvas.height,
    });
    current.canvas.width = 0;
    current.canvas.height = 0;
    current = null;
  };

  const makePage = () => {
    finalizeCurrent();
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W * SCALE;
    canvas.height = PAGE_H * SCALE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot create a PDF canvas.');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = 'alphabetic';
    current = { canvas, ctx };
    y = CONTENT_TOP;
  };

  makePage();

  const ensureSpace = (height) => {
    if (!current || y + height > CONTENT_BOTTOM) makePage();
  };

  const lineBaseline = (lineHeight) => y + lineHeight * 0.72;

  const drawWrapped = (text, opts = {}) => {
    const {
      x = MARGIN_X,
      maxWidth = CONTENT_W,
      size = 12.6,
      lineHeight = 21.5,
      weight = 500,
      color = INK,
      family = FONT_STACK,
    } = opts;
    let ctx = current.ctx;
    ctx.font = fontString(weight, size, family);
    const lines = wrapText(ctx, text, maxWidth);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line) {
        y += lineHeight * 0.45;
        continue;
      }
      const remaining = countNonEmptyFrom(lines, i);
      // Never leave a single orphan line at the bottom or top of a page.
      ensureSpace(lineHeight * (remaining > 1 ? 2 : 1));
      ctx = current.ctx;
      ctx.font = fontString(weight, size, family);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(line, x, lineBaseline(lineHeight));
      y += lineHeight;
    }
  };

  const drawHeading = (text, level = 2) => {
    const size = level === 1 ? 16.2 : level === 2 ? 14.4 : 13.4;
    const lineHeight = size * 1.55;
    const gapBefore = level === 1 ? 10 : 7;
    const gapAfter = 4;
    const measureCtx = current.ctx;
    measureCtx.font = fontString(600, size);
    const lines = wrapText(measureCtx, cleanInline(text), CONTENT_W);
    y += gapBefore;
    if (y + lines.length * lineHeight + 44 > CONTENT_BOTTOM) makePage();
    drawWrapped(cleanInline(text), { size, lineHeight, weight: 600, color: INK });
    y += gapAfter;
  };

  const drawLabel = (text, color = ACCENT) => {
    ensureSpace(48);
    const ctx = current.ctx;
    ctx.fillStyle = color;
    roundedRectPath(ctx, MARGIN_X, y + 2, 3.5, 11.5, 1.5);
    ctx.fill();
    ctx.font = fontString(600, 9.8);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(text, MARGIN_X + 10, y + 11.5);
    y += 21;
  };

  const drawRule = (gapBefore = 0, gapAfter = 0) => {
    ensureSpace(gapBefore + gapAfter + 2);
    const ctx = current.ctx;
    ctx.fillStyle = LINE;
    ctx.fillRect(MARGIN_X, y + gapBefore, CONTENT_W, 1);
    y += gapBefore + gapAfter + 1;
  };

  const drawBullets = (items, ordered = false) => {
    if (!items.length) return;
    items.forEach((item, index) => {
      const marker = ordered ? `${index + 1}.` : '•';
      let ctx = current.ctx;
      ctx.font = fontString(500, 12.6);
      const markerSlot = ordered ? Math.max(21, ctx.measureText(`${items.length}.`).width + 6) : 16;
      ensureSpace(21.5 * 2);
      ctx = current.ctx;
      ctx.font = fontString(600, 12.6);
      ctx.fillStyle = ACCENT;
      ctx.textAlign = 'left';
      ctx.fillText(marker, MARGIN_X + 4, lineBaseline(21.5));
      drawWrapped(item, {
        x: MARGIN_X + 10 + markerSlot,
        maxWidth: CONTENT_W - (10 + markerSlot),
        size: 12.6,
        lineHeight: 21.5,
        weight: 500,
      });
      y += 4;
    });
    y += 3;
  };

  const drawQuote = (text) => {
    const ctx0 = current.ctx;
    ctx0.font = fontString(500, 12.2);
    const lines = wrapText(ctx0, text, CONTENT_W - 26);
    y += 2;
    for (const line of lines) {
      if (!line) {
        y += 9;
        continue;
      }
      ensureSpace(21.5);
      const ctx = current.ctx;
      ctx.fillStyle = '#f5f8fb';
      ctx.fillRect(MARGIN_X, y, CONTENT_W, 21.5);
      ctx.fillStyle = '#a9c9d9';
      ctx.fillRect(MARGIN_X, y, 3, 21.5);
      ctx.font = fontString(500, 12.2);
      ctx.fillStyle = '#415466';
      ctx.textAlign = 'left';
      ctx.fillText(line, MARGIN_X + 15, lineBaseline(21.5));
      y += 21.5;
    }
    y += 7;
  };

  const drawCode = (text) => {
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    y += 1;
    for (const rawLine of lines) {
      const ctx0 = current.ctx;
      ctx0.font = fontString(400, 10.2, MONO_STACK);
      const wrapped = wrapText(ctx0, rawLine || ' ', CONTENT_W - 20);
      for (const line of wrapped) {
        ensureSpace(17);
        const ctx = current.ctx;
        ctx.fillStyle = SOFT_BG;
        ctx.fillRect(MARGIN_X, y, CONTENT_W, 17);
        ctx.font = fontString(400, 10.2, MONO_STACK);
        ctx.fillStyle = '#22313f';
        ctx.textAlign = 'left';
        ctx.fillText(line, MARGIN_X + 10, y + 12);
        y += 17;
      }
    }
    y += 8;
  };

  const drawTable = (header, rows) => {
    const columnCount = Math.max(
      Array.isArray(header) ? header.length : 0,
      ...(rows ?? []).map((row) => row.length),
      1,
    );
    if (!Array.isArray(rows) || rows.length === 0) rows = [];
    const measureCtx = current.ctx;
    const natural = Array.from({ length: columnCount }, (_, column) => {
      const values = [
        header?.[column] ?? '',
        ...rows.map((row) => row[column] ?? ''),
      ].map((value) => cleanInline(value));
      measureCtx.font = fontString(600, 10.4);
      const headerWidth = measureCtx.measureText(String(values[0])).width;
      measureCtx.font = fontString(500, 10.4);
      const bodyWidth = Math.max(0, ...values.slice(1).map((value) => measureCtx.measureText(String(value)).width));
      return Math.min(Math.max(Math.max(headerWidth, bodyWidth) + 18, 56), 250);
    });
    const naturalTotal = natural.reduce((sum, width) => sum + width, 0) || 1;
    const widths = natural.map((width) => (width * CONTENT_W) / naturalTotal);
    const lineHeight = 16;
    const cellFont = (isHeader) => fontString(isHeader ? 600 : 500, 10.4);

    const wrappedRow = (cells, isHeader) => {
      const ctx = current.ctx;
      ctx.font = cellFont(isHeader);
      const wrapped = widths.map((width, column) =>
        wrapText(ctx, cleanInline(cells?.[column] ?? ''), Math.max(24, width - 16)),
      );
      const maxLines = Math.max(1, ...wrapped.map((cell) => cell.length));
      return { wrapped, maxLines, height: maxLines * lineHeight + 14 };
    };

    const drawRow = (cells, isHeader, zebra = false) => {
      let row = wrappedRow(cells, isHeader);
      if (y + row.height > CONTENT_BOTTOM) {
        makePage();
        if (!isHeader && header?.length) {
          drawRow(header, true, false);
          row = wrappedRow(cells, isHeader);
        }
      }
      const ctx = current.ctx;
      const top = y;
      if (isHeader) {
        ctx.fillStyle = TABLE_HEAD_BG;
        ctx.fillRect(MARGIN_X, top, CONTENT_W, row.height);
      } else if (zebra) {
        ctx.fillStyle = TABLE_ALT_BG;
        ctx.fillRect(MARGIN_X, top, CONTENT_W, row.height);
      }
      let x = MARGIN_X;
      row.wrapped.forEach((cellLines, column) => {
        const width = widths[column];
        cellLines.forEach((line, lineIndex) => {
          ctx.font = cellFont(isHeader);
          ctx.fillStyle = INK;
          ctx.textAlign = 'left';
          ctx.fillText(line, x + 8, top + 7 + lineIndex * lineHeight + 11.5);
        });
        ctx.fillStyle = LINE;
        ctx.fillRect(x + width - 0.5, top, 0.5, row.height);
        x += width;
      });
      ctx.fillStyle = LINE;
      ctx.fillRect(MARGIN_X, top + row.height - 0.7, CONTENT_W, 0.7);
      y = top + row.height;
    };

    ensureSpace(60);
    if (header?.length) drawRow(header, true, false);
    rows.forEach((row, index) => {
      // Keep a single row from splitting across two pages.
      drawRow(row, false, index % 2 === 1);
    });
    y += 10;
  };

  const drawQuestionPanel = (label, text) => {
    const bodySize = 13.2;
    const bodyLineHeight = 21.5;
    const measureCtx = current.ctx;
    measureCtx.font = fontString(600, bodySize);
    const lines = wrapText(measureCtx, text, CONTENT_W - 32);
    const labelBlock = 18;
    const padTop = 12;
    const padBottom = 12;
    const blockHeight = padTop + labelBlock + lines.length * bodyLineHeight + padBottom;
    const maxBlockHeight = CONTENT_BOTTOM - CONTENT_TOP;

    if (blockHeight <= maxBlockHeight && y + blockHeight <= CONTENT_BOTTOM) {
      if (y + 10 > CONTENT_BOTTOM) makePage();
      const ctx = current.ctx;
      const top = y;
      ctx.fillStyle = QUESTION_BG;
      roundedRectPath(ctx, MARGIN_X, top, CONTENT_W, blockHeight, 6);
      ctx.fill();
      ctx.fillStyle = ACCENT;
      roundedRectPath(ctx, MARGIN_X, top + 8, 3.5, blockHeight - 16, 1.5);
      ctx.fill();
      ctx.font = fontString(600, 9.8);
      ctx.fillStyle = ACCENT;
      ctx.textAlign = 'left';
      ctx.fillText(label, MARGIN_X + 17, top + padTop + 10.5);
      ctx.font = fontString(600, bodySize);
      ctx.fillStyle = INK;
      lines.forEach((line, index) => {
        ctx.fillText(
          line,
          MARGIN_X + 17,
          top + padTop + labelBlock + index * bodyLineHeight + 15.6,
        );
      });
      y = top + blockHeight + 11;
      return;
    }

    // A question taller than one page: keep the same visual language without
    // trapping content in a box that cannot fit.
    drawLabel(label, ACCENT);
    drawWrapped(text, { size: bodySize, lineHeight: bodyLineHeight, weight: 600 });
    y += 10;
  };

  const drawSources = (citations, label = t.sources) => {
    const lines = [];
    const seen = new Set();
    for (const citation of Array.isArray(citations) ? citations : []) {
      if (!citation) continue;
      const id = citation.id ? String(citation.id) : '';
      const documentName = String(citation.documentName ?? citation.document ?? '').trim();
      const pageNumber =
        citation.pageNumber !== undefined && citation.pageNumber !== null && citation.pageNumber !== ''
          ? ` · ${t.page} ${citation.pageNumber}`
          : '';
      if (!id && !documentName) continue;
      const key = `${id}|${documentName}|${pageNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`${id ? `[${id}] ` : '• '}${documentName || t.source}${pageNumber}`);
    }
    if (lines.length === 0) return;
    ensureSpace(52);
    y += 3;
    const categoryCtx = current.ctx;
    categoryCtx.font = fontString(600, 9.4);
    categoryCtx.fillStyle = MUTED;
    categoryCtx.textAlign = 'left';
    categoryCtx.fillText(label, MARGIN_X, y + 10);
    y += 17;
    for (const line of lines) {
      drawWrapped(line, {
        x: MARGIN_X + 8,
        maxWidth: CONTENT_W - 8,
        size: 9.8,
        lineHeight: 16,
        weight: 500,
        color: MUTED,
      });
    }
  };

  const drawBlocks = (markdown) => {
    for (const block of parseMarkdownBlocks(markdown)) {
      if (block.type === 'heading') {
        drawHeading(block.text, block.level);
      } else if (block.type === 'paragraph') {
        drawWrapped(block.text);
        y += 9;
      } else if (block.type === 'bullets') {
        drawBullets(block.items, false);
      } else if (block.type === 'numbered') {
        drawBullets(block.items, true);
      } else if (block.type === 'quote') {
        drawQuote(block.text);
      } else if (block.type === 'code') {
        drawCode(block.text);
      } else if (block.type === 'table') {
        drawTable(block.header, block.rows);
      } else if (block.type === 'hr') {
        drawRule(5, 9);
      }
    }
  };

  const documentTitle = (title, meta = '') => {
    const cleanTitle = String(title ?? '').trim();
    drawWrapped(cleanTitle, { size: 19.5, lineHeight: 28, weight: 600, color: INK });
    if (meta) {
      y += 2;
      drawWrapped(meta, { size: 10.4, lineHeight: 16, weight: 500, color: MUTED });
    }
    y += 12;
    drawRule(0, 16);
  };

  const sectionTitle = (title, meta = '') => {
    y += 10;
    // Keep the section heading together with the first record or paragraph.
    ensureSpace(112);
    drawWrapped(title, { size: 15.5, lineHeight: 23, weight: 600, color: ACCENT });
    if (meta) {
      drawWrapped(meta, { size: 10.2, lineHeight: 15.5, weight: 500, color: MUTED });
    }
    ensureSpace(16);
    const ctx = current.ctx;
    ctx.fillStyle = LINE;
    ctx.fillRect(MARGIN_X, y + 3, CONTENT_W, 1);
    y += 13;
  };

  const subheading = (text) => {
    y += 4;
    ensureSpace(64);
    drawWrapped(cleanInline(text), { size: 13, lineHeight: 20, weight: 600, color: INK });
    y += 6;
  };

  /** A label and a short value on one line when they fit, otherwise two lines. */
  const fieldRow = (label, value) => {
    const labelText = `${label}:`;
    const valueText = String(value ?? '—');
    let ctx = current.ctx;
    ctx.font = fontString(600, 10.6);
    const labelWidth = ctx.measureText(`${labelText} `).width;
    ctx.font = fontString(500, 12);
    const valueWidth = ctx.measureText(valueText).width;
    if (labelWidth + valueWidth <= CONTENT_W) {
      ensureSpace(20);
      ctx = current.ctx;
      ctx.font = fontString(600, 10.6);
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'left';
      ctx.fillText(labelText, MARGIN_X, y + 14);
      ctx.font = fontString(500, 12);
      ctx.fillStyle = INK;
      ctx.fillText(valueText, MARGIN_X + labelWidth, y + 14);
      y += 20;
      return;
    }
    ensureSpace(34);
    ctx = current.ctx;
    ctx.font = fontString(600, 10.6);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'left';
    ctx.fillText(labelText, MARGIN_X, y + 13);
    y += 17;
    drawWrapped(valueText, { size: 12, lineHeight: 20, weight: 500, color: INK });
    y += 4;
  };

  const space = (amount = 6) => {
    y += amount;
  };

  const finish = (fileName) => {
    finalizeCurrent();
    if (jpegPages.length === 0) {
      makePage();
      finalizeCurrent();
    }
    const bytes = buildPdfBytesFromJpegPages(jpegPages);
    return {
      blob: new Blob([bytes], { type: 'application/pdf' }),
      fileName,
      pageCount: jpegPages.length,
    };
  };

  return {
    language,
    strings: t,
    generatedAt,
    downloadedAt,
    drawWrapped,
    heading: drawHeading,
    label: drawLabel,
    rule: drawRule,
    bullets: drawBullets,
    list: drawBullets,
    quote: drawQuote,
    code: drawCode,
    table: drawTable,
    markdown: drawBlocks,
    questionPanel: drawQuestionPanel,
    sources: drawSources,
    title: documentTitle,
    sectionTitle,
    subheading,
    fieldRow,
    space,
    ensureSpace,
    finish,
    get pageCount() {
      return jpegPages.length + (current ? 1 : 0);
    },
  };
}

/** Save a generated PDF blob through the browser's download action. */
export function triggerPdfDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
