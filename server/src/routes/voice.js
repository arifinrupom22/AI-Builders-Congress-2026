/**
 * Voice transcription endpoint.
 *
 * Receives one short recording from the browser when the browser's own speech
 * recognition is unavailable or fails, transcribes it server-side, and returns
 * the text only. The audio is held in memory for the request and never stored.
 */
import express from 'express';
import multer from 'multer';
import { AppError } from '../errors.js';
import {
  audioMimeType,
  languageHint,
  transcribeVoice,
  VoiceTranscriptionError,
} from '../ai/transcribe.js';

const MAX_AUDIO_BYTES = 8 * 1024 * 1024; // ~several minutes of speech in Opus.

export function voiceRouter({ config }) {
  const router = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.voice?.maxBytes ?? MAX_AUDIO_BYTES, files: 1 },
  });

  router.post('/transcribe', (req, res, next) => {
    upload.single('audio')(req, res, async (uploadError) => {
      if (uploadError) {
        if (uploadError.code === 'LIMIT_FILE_SIZE') {
          next(
            new AppError(
              'The recording is too long. Keep the question under about one minute and try again.',
              { status: 413, code: 'audio_too_long', expose: true },
            ),
          );
          return;
        }
        if (uploadError.code === 'LIMIT_UNEXPECTED_FILE') {
          next(
            new AppError('Send the recording in the "audio" field.', {
              status: 400,
              code: 'bad_request',
              expose: true,
            }),
          );
          return;
        }
        next(uploadError);
        return;
      }
      try {
        const file = req.file;
        if (!file?.buffer?.length) {
          throw new AppError('No voice recording was received. Press Speak and try again.', {
            status: 400,
            code: 'audio_missing',
            expose: true,
          });
        }
        const mime = audioMimeType(file.mimetype);
        if (!mime) {
          throw new AppError('That audio format is not supported. Try again, or type the question.', {
            status: 415,
            code: 'audio_unsupported',
            expose: true,
          });
        }
        const language = languageHint(req.body?.language);
        const result = await transcribeVoice({
          aiConfig: config.ai,
          audio: { buffer: file.buffer, mime },
          language,
          timeoutMs: config.voice?.timeoutMs,
          whisperModel: config.voice?.whisperModel,
        });
        req.log.info('voice transcribed', {
          provider: result.provider,
          bytes: file.size,
          language: language || 'auto',
        });
        res.json({
          text: result.text,
          provider: result.provider,
          language: language || 'auto',
        });
      } catch (error) {
        if (error instanceof VoiceTranscriptionError) {
          req.log.warn('voice transcription failed', {
            code: error.code,
            status: error.status,
            attempts: error.attempts,
          });
          next(new AppError(error.message, { status: error.status, code: error.code, expose: true }));
          return;
        }
        next(error);
      }
    });
  });

  return router;
}

export default voiceRouter;
