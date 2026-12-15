/**
 * OCR for scanned pages and image uploads.
 *
 * Tesseract.js (Apache-2.0) runs as WebAssembly, so there is no native build
 * step. The English and Bengali models are downloaded once by tesseract.js and
 * then cached by it; a deployment with no network can set OCR=off and the rest
 * of the app is unchanged.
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
      // A writable cache outside the repository keeps the downloaded language
      // model from appearing in git and survives a read-only app directory.
      const cacheDir = settings.cacheDir || path.join(os.tmpdir(), 'learnsphere-ocr-cache');
      await fs.mkdir(cacheDir, { recursive: true }).catch(() => {});
      try {
        worker = await tesseract.createWorker(languages, 1, {
          cachePath: cacheDir,
          ...(settings.langPath ? { langPath: settings.langPath } : {}),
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
              text: repairBanglaSpacing(text.replace(/-\n(?=\p{Ll})/gu, '')),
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
