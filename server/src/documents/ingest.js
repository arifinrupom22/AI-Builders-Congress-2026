/**
 * Ingestion pipeline: bytes -> validated material -> text -> passages -> index.
 *
 * Ordering matters. The record is created first so a failure is visible in the
 * student's library rather than vanishing, and the raw bytes are written under
 * a generated UUID filename so the original filename never touches the
 * filesystem (no traversal, no collisions, no unicode surprises).
 */
import path from 'node:path';
import AppError from '../errors.js';
import { extractText } from './extract.js';
import { chunkPages } from './chunk.js';
import { cleanDisplayName, decodeUploadFilename } from './filename.js';
import { tablePassages } from './tables.js';
import { sha256 } from '../storage/store.js';

const KIND_BY_EXT = {
  '.pdf': 'pdf',
  '.txt': 'text',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.docx': 'docx',
  '.docm': 'docx',
  '.doc': 'doc',
  '.rtf': 'rtf',
  '.odt': 'odt',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
};


/**
 * Strip path components and control characters from a user-supplied filename.
 *
 * The name is decoded from the multipart parser's latin1 reading first, so a
 * Bangla file keeps its own name in storage, in the material list, in citations,
 * in quizzes and in the coach. See documents/filename.js for why that decode is
 * safe to run on a name that is already correct.
 */
export function safeDisplayName(rawName) {
  return cleanDisplayName(rawName);
}

/** The decoded name, before path and character cleaning. Exported for tests. */
export { decodeUploadFilename };

/**
 * Store extracted figures: one record per figure, plus its crop bytes when a
 * storage mode allows it.
 *
 * This stage does not describe a figure. `status: 'pending'` means "extracted
 * and stored, not described yet", which is the truth until Stage 2 exists. A
 * duplicate crop keeps its record (so the page list is complete) but is stored
 * once: `reason: 'duplicate'` points at the figure it repeats.
 */
async function persistFigures({ store, config, material, learnerId, extractedFigures, logger }) {
  // `config` decides whether storing is allowed at all; the store knows which
  // adapter is actually behind it. A harness (or a test) can run the real store
  // on local disk while config still names object storage, so the record must
  // report what happened, not what the environment asked for.
  const configuredMode = config.figures?.storageMode ?? 'none';
  const storeMode = store.figureStorage?.mode ?? 'disk';
  const mode = configuredMode === 'none' ? 'none' : storeMode;
  const items = Array.isArray(extractedFigures?.items) ? extractedFigures.items : [];
  const now = new Date().toISOString();
  const records = [];
  const idByHash = new Map();
  const warnings = [];

  for (const item of items) {
    const id = `${material.id}-p${item.pageNumber}-fig${item.figureNumber}`;
    const record = {
      id,
      materialId: material.id,
      learnerId,
      pageNumber: item.pageNumber,
      figureNumber: item.figureNumber,
      // 'raster' is an image embedded in the PDF; 'page' is a labelled whole
      // page crop used when the drawing is vector-only.
      source: item.source,
      objectName: item.objectName ?? null,
      width: item.width,
      height: item.height,
      bytes: item.bytes,
      mimeType: item.mimeType,
      imageHash: item.imageHash,
      imageAvailable: false,
      status: 'pending',
      reason: null,
      duplicateOf: null,
      // Filled by Stage 2 (vision). Empty now, and honestly empty.
      title: null,
      description: null,
      labels: [],
      relationships: [],
      chart: null,
      uncertain: [],
      provider: null,
      promptVersion: null,
      createdAt: now,
    };

    if (item.duplicate) {
      record.status = 'skipped';
      record.reason = 'duplicate';
      record.duplicateOf = idByHash.get(item.imageHash) ?? null;
    } else if (mode === 'none') {
      record.status = 'skipped';
      record.reason = 'no_storage';
    } else {
      try {
        await store.saveFigure(material.id, id, item.buffer, item.mimeType);
        record.imageAvailable = true;
        idByHash.set(item.imageHash, id);
      } catch (err) {
        record.status = 'failed';
        record.reason = 'storage_error';
        logger?.warn?.('figure image could not be stored', { materialId: material.id, figureId: id, code: err?.code });
      }
    }
    records.push(record);
  }

  if (records.length > 0) await store.saveFigureRecords(records);

  if (records.length > 0 && mode === 'none') {
    warnings.push({
      code: 'figures_no_storage',
      message:
        'Figures were found and listed with their page numbers, but this server has no durable image storage configured, so the images were not stored.',
    });
  }
  if (records.some((record) => record.reason === 'storage_error')) {
    warnings.push({
      code: 'figures_storage_error',
      message: 'One or more figure images could not be stored. The figures are listed without an image.',
    });
  }

  const stored = records.filter((record) => record.imageAvailable).length;
  return {
    records,
    warnings,
    summary: {
      count: records.length,
      // Nothing is described in Stage 0. These zeroes are the honest counts.
      described: 0,
      pending: stored,
      failed: records.filter((record) => record.status === 'failed').length,
      skipped: records.filter((record) => record.status === 'skipped').length,
      pages: [...new Set(records.map((record) => record.pageNumber))].sort((a, b) => a - b),
      storage: mode,
    },
  };
}

/** Container formats whose bytes must actually match their extension. */
const CONTAINER_EXTENSIONS = new Set(['.docx', '.docm', '.doc', '.odt']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

export function validateUpload({ filename, sizeBytes, ext, mimeType, config, buffer }) {
  const problems = [];
  if (!config.upload.allowedExtensions.includes(ext)) {
    problems.push({
      code: 'unsupported_type',
      message: `"${ext || 'unknown'}" files are not supported. Upload ${config.upload.allowedExtensions.join(', ')} files.`,
    });
  }

  // Refuse a file whose bytes contradict its extension before anything is
  // written to disk: a mislabelled file can never be read, so putting a failed
  // record in the student's library would only add noise. Deeper problems (a
  // valid container with a damaged part) are found during extraction, where
  // they are stored and explained like any other extraction failure.
  if (CONTAINER_EXTENSIONS.has(ext) && Buffer.isBuffer(buffer) && buffer.length > 0) {
    const head = buffer.subarray(0, 8).toString('latin1');
    const looksLikeContainer =
      head.startsWith('PK') || head.startsWith('\u00d0\u00cf\u0011\u00e0\u00a1\u00b1\u001a\u00e1');
    if (!looksLikeContainer) {
      const label = ext === '.odt' ? 'OpenDocument' : 'Word';
      problems.push({
        code: 'unsupported_type',
        message: `This file is named "${ext}" but does not contain a ${label} document. Re-export it as ${ext} and upload it again.`,
      });
    }
  }
  // A PDF must carry its header within the first 1024 bytes (the format allows
  // junk before it). Checking it here stops a renamed .zip or .html from being
  // stored and parsed as a PDF, and gives the student a real reason instead of
  // a generic "could not extract text" later.
  if (ext === '.pdf' && Buffer.isBuffer(buffer) && buffer.length > 0) {
    const head = buffer.subarray(0, 1024).toString('latin1');
    if (!head.includes('%PDF-')) {
      problems.push({
        code: 'unsupported_type',
        message: 'This file is named ".pdf" but does not contain a PDF. Re-export it as a PDF and upload it again.',
      });
    }
  }
  // An image must really be a PNG or JPEG. A renamed text file would otherwise
  // reach OCR and fail there with a much less useful message.
  if (IMAGE_EXTENSIONS.has(ext) && Buffer.isBuffer(buffer) && buffer.length > 0) {
    const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (!isPng && !isJpeg) {
      problems.push({
        code: 'unsupported_type',
        message: `This file is named "${ext}" but does not contain a PNG or JPEG image. Re-export the image and upload it again.`,
      });
    }
  }
  if (sizeBytes === 0) problems.push({ code: 'empty_file', message: 'That file is empty.' });
  if (sizeBytes > config.upload.maxBytes) {
    problems.push({
      code: 'payload_too_large',
      message: `That file is ${(sizeBytes / 1024 / 1024).toFixed(1)} MB. The limit is ${Math.round(
        config.upload.maxBytes / 1024 / 1024,
      )} MB.`,
    });
  }
  if (mimeType && !config.upload.allowedMimeTypes.includes(mimeType) && !mimeType.startsWith('text/')) {
    problems.push({ code: 'unsupported_media_type', message: `The server reported content type "${mimeType}".` });
  }
  return problems;
}

/**
 * @returns {Promise<{material:object, passages:object[], ok:boolean}>}
 */
export async function ingestMaterial({ store, retrieval, config, logger, learnerId, buffer, filename, mimeType = '', embedder = null, ocr = null }) {
  const displayName = safeDisplayName(filename);
  const ext = path.extname(displayName).toLowerCase();
  const sizeBytes = buffer.length;

  const problems = validateUpload({ filename: displayName, sizeBytes, ext, mimeType, config, buffer });
  if (problems.length > 0) {
    const first = problems[0];
    const error = new AppError(first.message, {
      status: first.code === 'payload_too_large' ? 413 : 415,
      code: first.code,
      details: { problems },
      expose: true,
    });
    throw error;
  }

  const count = await store.countMaterials(learnerId);
  if (count >= config.upload.maxDocuments) {
    throw new AppError(
      `Material limit reached (${config.upload.maxDocuments} documents). Remove one before uploading another.`,
      { status: 409, code: 'material_limit_reached', expose: true },
    );
  }

  const hash = sha256(buffer);
  const duplicate = await store.findMaterialByHash(learnerId, hash);
  if (duplicate) {
    throw new AppError(`"${duplicate.name}" already has identical contents, so it is already in your library.`, {
      status: 409,
      code: 'duplicate_material',
      details: { existingMaterialId: duplicate.id, existingName: duplicate.name },
      expose: true,
    });
  }

  const material = await store.createMaterial({
    learnerId,
    name: displayName,
    sizeBytes,
    kind: KIND_BY_EXT[ext] ?? 'text',
    ext,
    mimeType: mimeType || 'application/octet-stream',
    hash,
  });

  await store.saveRaw(material.id, ext, buffer);

  try {
    const extracted = await extractText({ buffer, filename: displayName, mimeType, ocr, figures: config.figures });
    // A text layer that is too damaged to read is not indexed at all. Indexing
    // it anyway made garbled text searchable and answerable, which is exactly
    // the silent failure this check exists to stop. The original file is kept,
    // so nothing is lost and a future OCR run can pick it up.
    const poorText = extracted.warnings.some((warning) => warning.code === 'poor_text_quality');
    const textPassages = poorText
      ? []
      : chunkPages(extracted.pages, { materialId: material.id, documentName: displayName });
    // A detected table is its own citable passage, built from the same page and
    // the same cell text that was removed from the plain page text.
    const tableRows = poorText
      ? []
      : tablePassages(extracted.tables, { materialId: material.id, documentName: displayName });
    const passages = [...textPassages, ...tableRows];

    // Optional vectors, stored with each passage. A provider failure is logged
    // and skipped: the passage text is already saved, and BM25 still finds it.
    if (!poorText && passages.length > 0 && embedder?.enabled) {
      const vectors = await embedder
        .embedDocuments(passages.map((p) => `${p.heading ?? ''} ${p.text}`.trim()))
        .catch(() => null);
      if (vectors) {
        passages.forEach((passage, index) => {
          if (Array.isArray(vectors[index]) && vectors[index].length > 0) passage.embedding = vectors[index];
        });
      } else {
        logger.warn('passage embeddings unavailable; passages stay keyword-searchable', {
          materialId: material.id,
        });
      }
    }

    if (!poorText) await store.savePassages(material.id, passages);

    // Figures are stored even when the text layer is too damaged to index: the
    // picture is still part of the document the learner uploaded.
    const figureResult = await persistFigures({
      store,
      config,
      material,
      learnerId,
      extractedFigures: extracted.figures,
      logger,
    });

    const status = passages.length === 0 ? 'empty' : 'ready';
    const updated = await store.updateMaterial(material.id, learnerId, {
      status,
      warnings: [...extracted.warnings, ...figureResult.warnings],
      pageCount: extracted.pageCount,
      passageCount: passages.length,
      charCount:
        extracted.charCount +
        tableRows.reduce((sum, passage) => sum + passage.charCount, 0),
      language: extracted.language,
      // Document-intelligence facts the library and the citation viewer show.
      // These are counts and page numbers only; no invented description of an
      // image is stored.
      ocr: extracted.ocr,
      images: extracted.images,
      tables: {
        count: extracted.tables.length,
        pages: [...new Set(extracted.tables.map((table) => table.pageNumber))].sort((a, b) => a - b),
      },
      figures: figureResult.summary,
      error:
        status === 'ready'
          ? null
          : poorText
            ? 'The text layer of this file is too damaged to index reliably. Re-export the PDF, or run OCR on it, then upload it again. The file is kept in your library.'
            : extracted.ocr?.applied
              ? 'OCR ran, but it found no readable text in this document.'
              : extracted.warnings[0]?.message ?? 'No readable text found.',
    });

    await retrieval.invalidate(learnerId);
    logger.info('material ingested', {
      materialId: material.id,
      learnerId,
      kind: extracted.kind,
      status,
      language: extracted.language,
      pageCount: extracted.pageCount,
      passages: passages.length,
      tables: extracted.tables.length,
      images: extracted.images.count,
      figures: figureResult.summary.count,
      figuresStored: figureResult.summary.pending,
      figurePages: figureResult.summary.pages.length,
      ocrPages: extracted.ocr.pages.length,
      warnings: extracted.warnings.map((w) => w.code),
    });

    // Contract: whenever `ok` is false there is an `error` describing why, so a
    // caller never has to invent a message for a legitimate outcome such as a
    // scanned PDF with no text layer.
    return {
      material: updated,
      passages,
      ok: status === 'ready',
      error:
        status === 'empty'
          ? { code: extracted.warnings[0]?.code ?? 'no_extractable_text', message: updated.error }
          : undefined,
    };
  } catch (err) {
    // Each reader reports a specific code, so the student is told what is
    // actually wrong with their file instead of a generic failure.
    const messages = {
      pdf_encrypted: 'This PDF is password protected, so its text could not be read.',
      pdf_invalid: 'This PDF appears to be corrupted and could not be read.',
      binary_not_text: 'This file was named as text but contains binary data.',
      docx_invalid: 'This .docx file is missing its document part, so it may be damaged.',
      odt_invalid: 'This .odt file is missing its content part, so it may be damaged.',
      zip_invalid: 'This Office file is damaged: its archive has no readable directory.',
      zip_empty: 'This Office file contains no readable parts.',
      doc_invalid: 'This .doc file does not contain a Word document stream.',
      doc_no_text: 'No readable text was found inside this .doc file.',
      ole2_invalid: 'This .doc file is not a valid Word 97-2003 document.',
      ole2_empty: 'This .doc file has no readable streams inside it.',
      rtf_invalid: 'This .rtf file is not a readable RTF document.',
      empty_file: 'That file is empty.',
    };
    const message = messages[err.code] ?? (err.code === 'unsupported_type' ? err.message : 'The text could not be extracted from this file.');

    const failed = await store.updateMaterial(material.id, learnerId, {
      status: 'failed',
      error: message,
      warnings: [{ code: err.code ?? 'extraction_failed', message }],
    });
    logger.warn('material ingestion failed', { materialId: material.id, learnerId, code: err.code, reason: message });
    // The record is kept on purpose: the student sees exactly which file failed
    // and why, and can remove it with one click.
    return { material: failed, passages: [], ok: false, error: { code: err.code ?? 'extraction_failed', message } };
  }
}

export default ingestMaterial;
