/**
 * OCR for scanned pages and image uploads.
 *
 * Tesseract.js (Apache-2.0) runs as WebAssembly, so there is no native build
 * step. The English and Bengali fast models ship with the server, so OCR works
 * offline on the first request. A custom langPath can still provide managed
 * models; OCR can also be disabled with OCR=off.
 *
 * Rules:
 *  - OCR is optional. If the package or a language model is unavailable, the
 *    result says so. It never reports text it did not read.
 *  - One worker per document, terminated afterwards. Workers hold a trained
 *    model in memory, so they are not kept forever.
 *  - A page has a time limit. A timed-out page is reported as failed, not as an
 *    empty page.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const ALLOWED_LANGUAGES = new Set(['eng', 'ben']);
const BUNDLED_LANG_PATH = path.resolve(import.meta.dirname, '../../assets/tessdata');

let tesseractPromise = null;

async function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = import('tesseract.js').catch(() => null);
  }
  return tesseractPromise;
}

/**
 * Remove spaces that split a Bangla word.
 *
 * A Bangla vowel sign (matra) and the hasant that joins consonants are
 * combining marks: they can never start a word. OCR often inserts a space
 * between a consonant and its vowel sign, which turns "সালোকসংশ্লেষণ" into
 * "সা েলা ক সং ে ষণ" and makes the word impossible to search. A space before one
 * of those marks is therefore always OCR noise.
 *
 * Only that case is changed. Spaces between real words, and all Latin text, are
 * left exactly as the engine read them.
 */
export function repairBanglaSpacing(text) {
  return String(text ?? '').replace(
    /[ \t\u00a0]+(?=[\u0981-\u0983\u09bc\u09be-\u09cd\u09d7\u09e2\u09e3])/g,
    '',
  );
}

/**
 * Drop scanner-app chrome and watermarks that OCR reads as text.
 *
 * Scanned Bangla guides often carry a coaching-centre watermark and the
 * scanner app's clock in the margin ("A", "N", "= N", "RAGED] 10:08",
 * "অনলাইন MINUTE", "ব্যাচ EET 10:00"). They repeat on every page, so they
 * looked like high-frequency key terms and opened every citation excerpt with
 * junk. A line is removed only when it is short and clearly chrome: a lone
 * letter, a clock/time line, or a watermark phrase. Normal sentences stay.
 */
const OCR_WATERMARK_WORD = /\b(?:minute|scanned|scanner|camscanner|rag[ea]d|batch)\b|অনলাইন/i;

export function cleanOcrText(input) {
  const lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (kept.length > 0 && kept.at(-1) !== '') kept.push('');
      continue;
    }
    const letters = line.match(/\p{L}/gu) ?? [];
    const core = line.replace(/[^\p{L}\p{N}]/gu, '');
    // A single stray letter ("A", "N", "= N", "a") is OCR dust, not text.
    if (letters.length === 1 && core.length === 1) continue;
    const endsSentence = /[.!?।]$/.test(line);
    const hasClock = /\b\d{1,2}[:.]\d{2}\b/.test(line);
    if (line.length <= 42 && !endsSentence && (hasClock || OCR_WATERMARK_WORD.test(line))) continue;
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function normaliseOcrLanguages(raw) {
  return String(raw ?? 'eng')
    .split('+')
    .map((code) => code.trim().toLowerCase())
    .filter((code) => ALLOWED_LANGUAGES.has(code))
    .filter((code, index, list) => list.indexOf(code) === index)
    .join('+') || 'eng';
}

/**
 * @param {{config:object, logger?:object}} deps
 */
export function createOcr({ config, logger = null }) {
  const settings = config?.ocr ?? {};
  const enabled = settings.enabled !== false;
  const languages = normaliseOcrLanguages(settings.languages);
  const maxPages = settings.maxPages ?? 20;
  const timeoutMs = settings.timeoutMs ?? 60000;

  function withTimeout(promise, pageNumber) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('OCR page timed out.'), { code: 'ocr_timeout' })), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  return {
    enabled,
    languages,
    maxPages,
    timeoutMs,
    scale: settings.scale ?? 2,
    minConfidence: Number.isFinite(settings.minConfidence) ? settings.minConfidence : 60,

    /**
     * Recognise a list of page images.
     *
     * @param {{pageNumber:number, png:Buffer}[]} images
     * @param {{onPage?:(progress:{pageNumber:number, done:number, total:number}) => void|Promise<void>}} [options]
     * @returns {Promise<{available:boolean, languages:string, results:{pageNumber:number,text:string,confidence:number}[], failed:number[], error?:string}>}
     */
    async recognizeMany(images, options = {}) {
      const onPage = typeof options.onPage === 'function' ? options.onPage : null;
      if (!enabled) return { available: false, languages, results: [], failed: [], error: 'ocr_disabled' };
      if (!Array.isArray(images) || images.length === 0) {
        return { available: true, languages, results: [], failed: [] };
      }

      const tesseract = await loadTesseract();
      if (!tesseract?.createWorker) {
        logger?.warn('OCR unavailable: tesseract.js could not be loaded');
        return { available: false, languages, results: [], failed: images.map((image) => image.pageNumber), error: 'ocr_unavailable' };
      }

      let worker = null;
      const results = [];
      const failed = [];
      // A writable cache outside the repository keeps runtime files out of git
      // and survives a read-only app directory.
      const cacheDir = settings.cacheDir || path.join(os.tmpdir(), 'learnsphere-ocr-cache');
      await fs.mkdir(cacheDir, { recursive: true }).catch(() => {});
      // Ship the small fast models with the server so scanned documents work
      // without a first-request network download. A caller may still override
      // langPath for a managed model directory or a remote model source.
      const bundledModelsAvailable = await Promise.all(
        languages.split('+').map((language) =>
          fs.access(path.join(BUNDLED_LANG_PATH, `${language}.traineddata`)).then(
            () => true,
            () => false,
          ),
        ),
      ).then((available) => available.every(Boolean));
      const langPath = settings.langPath ?? (bundledModelsAvailable ? BUNDLED_LANG_PATH : undefined);
      const gzip = settings.gzip ?? (langPath === BUNDLED_LANG_PATH ? false : true);
      try {
        worker = await tesseract.createWorker(languages, 1, {
          cachePath: cacheDir,
          ...(langPath ? { langPath } : {}),
          gzip,
          logger: () => {},
        });
      } catch (err) {
        logger?.warn('OCR worker could not start', { reason: err?.message });
        return {
          available: false,
          languages,
          results: [],
          failed: images.map((image) => image.pageNumber),
          error: 'ocr_unavailable',
        };
      }

      try {
        for (const [index, image] of images.entries()) {
          try {
            const { data } = await withTimeout(worker.recognize(image.png), image.pageNumber);
            const text = typeof data?.text === 'string' ? data.text.trim() : '';
            if (!text) {
              failed.push(image.pageNumber);
              continue;
            }
            results.push({
              pageNumber: image.pageNumber,
              // OCR often inserts hyphenated line breaks; join them before the
              // page text reaches the normaliser. Bangla words are repaired in
              // the same step, because a space before a vowel sign splits the
              // word into pieces no search term can match.
              text: cleanOcrText(repairBanglaSpacing(text.replace(/-\n(?=\p{Ll})/gu, ''))),
              confidence: Number(data?.confidence) || 0,
            });
          } catch (err) {
            logger?.warn('OCR page failed', { pageNumber: image.pageNumber, reason: err?.message });
            failed.push(image.pageNumber);
          } finally {
            // Pages are read one at a time, so the caller can show real
            // per-page progress instead of a long silent wait.
            if (onPage) {
              try {
                await onPage({ pageNumber: image.pageNumber, done: index + 1, total: images.length });
              } catch {
                // Progress is advisory; a failed callback must not fail OCR.
              }
            }
          }
        }
      } finally {
        await worker.terminate().catch(() => {});
      }

      return { available: true, languages, results, failed };
    },
  };
}

export default createOcr;
