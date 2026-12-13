/**
 * One explanatory picture for one answer.
 *
 * Students often understand a diagram faster than a paragraph, so every answer
 * offers a picture next to it. The picture is chosen in this order:
 *
 *  1. A real picture that already exists on Wikimedia Commons. Searching for
 *     the topic terms is free and needs no account, and every hit keeps its
 *     file page and licence, so the student can open the original and see who
 *     made it. That is a reference, not an illustration.
 *  2. When nothing suitable exists, a generated picture is requested from a
 *     keyless text-to-image service. It is labelled as generated: it is a
 *     teaching aid, never evidence.
 *
 * Rules:
 *  - Nothing here may fail the answer. Every error becomes "no picture" plus a
 *    short reason, and the transcript still shows.
 *  - Images are downloaded once and served from this server, so the page needs
 *    no third-party host at read time and the browser keeps its strict CSP.
 *  - Only plain raster/vector images are accepted, with a size ceiling, so a
 *    huge or unexpected download cannot fill the disk.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildDiagramMessages } from '../ai/prompts.js';
import { detectSmallTalk } from '../ai/instructions.js';
import { parseModelJson } from '../ai/modelJson.js';

const COMMONS_ENDPOINT = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'LearnSphereAI/0.1 (educational demo)';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/svg+xml', 'svg'],
]);

/** Words that carry no topic, so they never go into a picture search. */
const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of in on at to for from by with without about into over under
   is are was were be been being am do does did done have has had can could should would will shall may might must
   what why how when where which who whom whose tell explain describe give show me my mine i you your we us our it its
   please help understand example examples mean meaning difference between more most less least some any all not no
   does work works working definition define meaning simple simply short long`
    .split(/\s+/)
    .filter(Boolean),
);

const BANGLA_STOPWORDS = new Set(
  'কি কী কেন কিভাবে কীভাবে কে কোন কোনটি এবং বা আর এর ওতে থেকে জন্য সাথে আমার আমি তুমি আপনি এটা এই সেই হয় হয়েছিল বলে বলো জানতে চাই করলে'.split(
    /\s+/,
  ),
);

/**
 * Titles that are almost never useful as an explanation: badges, seals and
 * interface icons match a topic search but teach nothing about it.
 */
const DECORATIVE_TITLE =
  /\b(logo|wordmark|icon|seal|crest|coat of arms|signature|emblem|barnstar|stub|disambiguation|flag of)\b/i;

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Strip the small amount of HTML that Commons puts in credit fields. */
function plainText(html) {
  return String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashKey(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 32);
}

/**
 * Topic words for a picture search, in the order the student wrote them.
 * Question words are dropped because "why does X happen" searches better as "X".
 */
export function searchTerms(question, limit = 6) {
  const words = String(question ?? '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);

  const seen = new Set();
  const terms = [];
  for (const word of words) {
    const key = word.toLowerCase();
    if (key.length < 3) continue;
    if (STOPWORDS.has(key) || BANGLA_STOPWORDS.has(key)) continue;
    if (/^\d+$/.test(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(word);
    if (terms.length >= limit) break;
  }
  return terms;
}

function imageKindFromType(contentType) {
  const type = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  return ALLOWED_TYPES.get(type) ?? null;
}

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Greedy word wrap, counted in characters: good enough for short labels. */
function wrapWords(text, maxChars, maxLines = 3) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    } else {
      current = next;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.length ? lines : [''];
}

/**
 * Draw one vertical flow: the idea at the top, then its stages as boxes joined
 * by arrows. Deliberately plain - a diagram a student can read at a glance.
 */
export function renderDiagramSvg(spec, { language = 'en' } = {}) {
  const fontStack =
    "'Segoe UI','Nirmala UI','Noto Sans Bengali','Helvetica Neue',Arial,sans-serif";
  const width = 820;
  const padX = 90;
  const boxWidth = width - padX * 2;
  const titleLines = wrapWords(spec.title || '', 46, 2);
  const titleBlock = 44 + titleLines.length * 30;

  const boxes = spec.steps.map((step) => {
    const detailLines = step.detail ? wrapWords(step.detail, 54, 2) : [];
    return {
      ...step,
      detailLines,
      height: 52 + detailLines.length * 22,
    };
  });

  const gap = 34;
  const bodyHeight = boxes.reduce((sum, box) => sum + box.height, 0) + gap * (boxes.length - 1);
  const height = Math.round(titleBlock + 30 + bodyHeight + 62);

  let y = titleBlock + 24;
  const shapes = [];
  boxes.forEach((box, index) => {
    shapes.push(
      `<rect x="${padX}" y="${y}" width="${boxWidth}" height="${box.height}" rx="14" fill="#ffffff" stroke="#cfdcec" stroke-width="1.5"/>`,
    );
    shapes.push(
      `<circle cx="${padX + 30}" cy="${y + 26}" r="13" fill="#eaf1ff"/>` +
        `<text x="${padX + 30}" y="${y + 31}" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="700" fill="#2f6fed">${index + 1}</text>`,
    );
    shapes.push(
      `<text x="${padX + 56}" y="${y + 32}" font-family="${fontStack}" font-size="19" font-weight="650" fill="#14203a">${escapeXml(box.label)}</text>`,
    );
    box.detailLines.forEach((line, lineIndex) => {
      shapes.push(
        `<text x="${padX + 56}" y="${y + 56 + lineIndex * 22}" font-family="${fontStack}" font-size="14.5" fill="#4a5a72">${escapeXml(line)}</text>`,
      );
    });

    if (index < boxes.length - 1) {
      const arrowY = y + box.height;
      shapes.push(
        `<line x1="${width / 2}" y1="${arrowY + 6}" x2="${width / 2}" y2="${arrowY + gap - 10}" stroke="#9fb4cf" stroke-width="2"/>` +
          `<path d="M ${width / 2 - 6} ${arrowY + gap - 16} L ${width / 2} ${arrowY + gap - 7} L ${width / 2 + 6} ${arrowY + gap - 16}" fill="none" stroke="#9fb4cf" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    y += box.height + gap;
  });

  const titleText = titleLines
    .map(
      (line, index) =>
        `<text x="${width / 2}" y="${40 + index * 30}" text-anchor="middle" font-family="${fontStack}" font-size="24" font-weight="700" fill="#14203a">${escapeXml(line)}</text>`,
    )
    .join('');

  const footer =
    language === 'bn'
      ? 'এই ছবিটি উত্তর থেকে বানানো, উৎস নয়।'
      : 'Drawn from this answer. A teaching aid, not a source.';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">`,
    `<rect width="${width}" height="${height}" fill="#f7f9fd"/>`,
    titleText,
    ...shapes,
    `<text x="${width / 2}" y="${height - 24}" text-anchor="middle" font-family="${fontStack}" font-size="12.5" fill="#7a8aa3">${escapeXml(footer)}</text>`,
    '</svg>',
  ].join('');
}

export function createIllustrationService({ config, logger, provider = null, fetchImpl = fetch }) {
  const dir = path.join(config.dataDir, 'illustrations');
  const settings = config.illustrations ?? {};
  const searchTimeoutMs = settings.searchTimeoutMs ?? 7000;

  async function saveImage(buffer, contentType, cacheKey) {
    const ext = imageKindFromType(contentType);
    if (!ext) return null;
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;
    await fs.mkdir(dir, { recursive: true });
    const name = `${cacheKey}.${ext}`;
    await fs.writeFile(path.join(dir, name), buffer);
    return name;
  }

  /** Read a cached file, if an earlier answer already downloaded it. */
  async function cached(cacheKey) {
    try {
      const entries = await fs.readdir(dir);
      return entries.find((entry) => entry.startsWith(`${cacheKey}.`)) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Ask Wikimedia Commons for a file about this topic.
   * Returns the first image whose title is not a badge or a logo.
   */
  async function searchCommons(terms) {
    const url = new URL(COMMONS_ENDPOINT);
    url.search = new URLSearchParams({
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrsearch: terms.join(' '),
      gsrnamespace: '6',
      gsrlimit: '12',
      prop: 'imageinfo',
      iiprop: 'url|mime|size|extmetadata',
      iiurlwidth: '1000',
    }).toString();

    const response = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(searchTimeoutMs),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    const pages = Object.values(data?.query?.pages ?? {});
    if (pages.length === 0) return null;

    const wanted = terms.map((term) => term.toLowerCase());
    const scored = [];
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      if (!ALLOWED_TYPES.has(String(info.mime ?? '').toLowerCase())) continue;
      if (!info.thumburl) continue;
      if ((info.width ?? 0) < 320) continue;
      const title = String(page.title ?? '').replace(/^File:/, '');
      const lowerTitle = title.toLowerCase();
      const matching = wanted.filter((term) => lowerTitle.includes(term)).length;
      // A search hit is not a match. Wikimedia returns loosely related pages, so
      // a picture whose title contains none of the question's topic words is
      // rejected here. Without this gate an unrelated place or object was shown
      // as an explanation of a technical concept.
      if (matching === 0) continue;
      let score = matching * 2;
      // A title about the asked topic and little else is a better match than one
      // about a narrow variant ("C4 photosynthesis…" for a question on
      // photosynthesis), so every word the question did not use costs a little.
      const titleWords = lowerTitle.replace(/\.[a-z0-9]+$/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      const extras = titleWords.filter((word) => !wanted.some((term) => word.includes(term) || term.includes(word))).length;
      score -= Math.min(4, extras * 0.5);
      if (wanted.every((term) => lowerTitle.includes(term))) score += 1;
      if (DECORATIVE_TITLE.test(title)) score -= 6;
      // A diagram drawn for teaching beats a photograph of the same subject.
      if (/diagram|scheme|chart|graph|illustration|figure|map/i.test(title)) score += 2;
      if (/image\/svg\+xml/i.test(String(info.mime))) score += 1;
      // Prefer a picture with a usable thumbnail ratio over a very tall scan.
      const ratio = (info.width ?? 0) / Math.max(1, info.height ?? 1);
      if (ratio > 0.4 && ratio < 3) score += 1;
      scored.push({ page, info, title, score });
    }
    if (scored.length === 0) return null;
    scored.sort((a, b) => b.score - a.score);
    // A weak match (one incidental word, several unrelated words) is not good
    // enough to show as a reference for this answer.
    if (scored[0].score < 2) return null;
    return scored[0];
  }

  async function referenceFor(terms) {
    const hit = await searchCommons(terms);
    if (!hit) return null;
    const { page, info, title } = hit;
    const cacheKey = hashKey(`commons:${info.thumburl}`);
    let name = await cached(cacheKey);
    if (!name) {
      const response = await fetchImpl(info.thumburl, {
        headers: { 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(searchTimeoutMs + 6000),
      });
      if (!response.ok) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      name = await saveImage(buffer, response.headers.get('content-type'), cacheKey);
      if (!name) return null;
    }

    const meta = info.extmetadata ?? {};
    const artist = plainText(meta.Artist?.value) || 'Wikimedia Commons contributor';
    const licence = plainText(meta.LicenseShortName?.value) || 'see the file page for the licence';
    return {
      kind: 'reference',
      imageUrl: `/api/illustrations/${name}`,
      pageUrl: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
      title,
      credit: `${artist} — ${licence}`,
      source: 'Wikimedia Commons',
      caption: `A real picture of this topic: ${clip(title.replace(/\.[a-z0-9]+$/i, ''), 90)}.`,
    };
  }

  /** Keep a model-drawn diagram only when it is a diagram we can draw. */
  function normaliseDiagram(raw) {
    const title = clip(raw?.title ?? '', 70);
    const steps = [];
    for (const step of Array.isArray(raw?.steps) ? raw.steps : []) {
      const label = clip(step?.label ?? '', 70);
      if (!label) continue;
      steps.push({ label, detail: clip(step?.detail ?? '', 110) });
      if (steps.length === 5) break;
    }
    if (steps.length < 3) return null;
    return { title, steps };
  }

  /**
   * Draw the diagram as SVG.
   *
   * The model supplies words only; every box, arrow and colour is made here. All
   * text is XML-escaped, so nothing in a label can become markup.
   */
  function diagramFor(question, answer) {
    if (!provider) return null;
    const language = /[\u0980-\u09ff]/.test(String(question)) ? 'bn' : 'en';
    const cacheKey = hashKey(`diagram:${question}:${String(answer).slice(0, 400)}`);
    return (async () => {
      let name = await cached(cacheKey);
      if (!name) {
        const response = await provider.chat({
          messages: buildDiagramMessages({ question, answer, language }),
          temperature: 0.3,
          maxTokens: 900,
        });
        const spec = normaliseDiagram(parseModelJson(response.content));
        if (!spec) return null;
        const svg = renderDiagramSvg(spec, { language });
        name = await saveImage(Buffer.from(svg, 'utf8'), 'image/svg+xml', cacheKey);
        if (!name) return null;
      }
      return {
        kind: 'generated',
        imageUrl: `/api/illustrations/${name}`,
        pageUrl: null,
        title: clip(question, 90),
        credit: 'Drawn by LearnSphere AI from this answer. A teaching aid, not a source.',
        source: 'Generated for this answer',
        caption: 'A diagram drawn for this answer to help you picture the idea.',
      };
    })();
  }

  /**
   * @param {{question:string, answer?:string}} params
   * @returns {Promise<{illustration: object|null, note: string|null}>}
   */
  async function illustrate({ question, answer = '' }) {
    // "Hi", "thanks" and "bye" are conversation, not a topic. Drawing a
    // picture for them produces a nonsense diagram, so they get none.
    if (detectSmallTalk(question)) {
      return {
        illustration: null,
        note: 'A greeting, thanks or short reply has no topic to explain, so no picture is drawn for it.',
      };
    }
    const terms = searchTerms(question);
    if (terms.length === 0) return { illustration: null, note: 'The question has no topic words to look up.' };
    if (settings.enabled === false) return { illustration: null, note: 'Pictures are turned off on this server.' };

    const startedAt = Date.now();
    try {
      const reference = await referenceFor(terms);
      if (reference) {
        logger?.info('reference picture found', { terms: terms.join(' '), ms: Date.now() - startedAt });
        return { illustration: reference, note: null };
      }
    } catch (err) {
      logger?.warn('picture search failed', { code: err?.name ?? 'error' });
    }

    try {
      const generated = await diagramFor(question, answer);
      if (generated) {
        logger?.info('picture generated', { ms: Date.now() - startedAt });
        return { illustration: generated, note: null };
      }
    } catch (err) {
      logger?.warn('picture generation failed', { code: err?.name ?? 'error' });
    }

    return {
      illustration: null,
      note: 'No picture was found or could be made for this question, so the answer stands on its own.',
    };
  }

  /** Absolute path of a stored picture, or null for anything unexpected. */
  function resolveFile(name) {
    const safe = /^[a-f0-9]{32}\.(?:jpg|png|webp|svg)$/.test(String(name ?? ''));
    if (!safe) return null;
    const full = path.join(dir, name);
    if (path.dirname(full) !== dir) return null;
    return full;
  }

  return { illustrate, resolveFile, directory: dir };
}

export default createIllustrationService;
