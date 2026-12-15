/**
 * Upload handling.
 *
 * Files are held in memory, never written to a path derived from the client's
 * filename, and the multipart parser is restricted to a single `file` field
 * with a hard byte ceiling enforced by multer before anything reaches our code.
 * PDFs are parsed later with `isEvalSupported: false`, so no content inside an
 * upload is ever executed.
 */
import multer from 'multer';
import AppError from '../errors.js';
import { uploadLimitMb } from '../uploadCapacity.js';

export function createUploadMiddleware(config) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.upload.maxBytes,
      files: 1,
      fields: 4,
      parts: 6,
    },
  }).single('file');

  const limitMb = uploadLimitMb(config.upload.maxBytes);

  return (req, res, next) => {
    upload(req, res, (err) => {
      // Multer reports every size overflow as one code with no numbers. The
      // student needs the actual limit in MB, and the message must come from
      // here because multer has already dropped the bytes.
      if (err?.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(`That file is larger than the ${limitMb} MB upload limit. Compress it or split it, then try again.`, {
            status: 413,
            code: 'payload_too_large',
            expose: true,
            details: { maxUploadBytes: config.upload.maxBytes },
          }),
        );
      }
      if (err) return next(err);
      if (!req.file) {
        return next(
          AppError.badRequest('No file was received. Send a multipart/form-data request with a "file" field.', {
            field: 'file',
            maxUploadBytes: config.upload.maxBytes,
          }),
        );
      }
      return next();
    });
  };
}

export default createUploadMiddleware;
