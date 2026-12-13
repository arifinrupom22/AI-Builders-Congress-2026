/**
 * Uploaded file names.
 *
 * A multipart filename arrives as bytes, and the parser that reads the request
 * decodes those bytes as latin1. A Bangla name such as "বাংলা-নোট.pdf" therefore
 * arrives as "à¦¬à¦¾à¦‚à¦²à¦¾-à¦¨à§‹à¦Ÿ.pdf" - the UTF-8 bytes shown one by one.
 * Storing that string is what put mojibake into the library, the citations, the
 * quiz source and the coach's concept list.
 *
 * Two rules keep the repair safe:
 *
 *  1. Decode only when the bytes really were UTF-8. The test is a round trip: the
 *     latin1 bytes of the candidate name must re-encode to exactly the string we
 *     decoded. A name that is already correct (Bangla, accents, emoji) fails
 *     that test, so it is returned untouched - decoding twice is not possible.
 *  2. Never fail silently. A name that cannot be repaired is kept as it is, and
 *     control, zero-width and bidi characters are removed before it is stored.
 */
import path from 'node:path';

/** Bytes 0x80-0xFF are the only ones a latin1 reading can have mangled. */
const HIGH_BYTES = /[\u0080-\u00FF]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/g;
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/**
 * Turn a filename the multipart parser read as latin1 back into UTF-8.
 *
 * @param {string} rawName the name exactly as the parser reported it
 * @returns {string} the same name when it was already correct
 */
export function decodeUploadFilename(rawName) {
  const name = typeof rawName === 'string' ? rawName : String(rawName ?? '');
  if (!name || !HIGH_BYTES.test(name)) return name;

  const bytes = Buffer.from(name, 'latin1');
  const decoded = bytes.toString('utf8');
  // A replacement character means those bytes were not UTF-8 at all (a real
  // latin1 name such as "café.pdf"), so the original name is the correct one.
  if (decoded.includes('\uFFFD')) return name;
  if (decoded === name) return name;
  // Round trip: only a name whose latin1 bytes ARE its UTF-8 encoding is mojibake.
  if (!Buffer.from(decoded, 'utf8').equals(bytes)) return name;
  return decoded;
}

/**
 * A name that is safe to store and show: decoded, NFC-normalised, with no path
 * components, control, zero-width or bidi characters, and a bounded length that
 * always keeps the extension.
 */
export function cleanDisplayName(rawName) {
  const decoded = decodeUploadFilename(rawName);
  const normalised = typeof decoded.normalize === 'function' ? decoded.normalize('NFC') : decoded;
  const base = path.basename(normalised).replace(INVISIBLE, '').replace(CONTROL, '');
  const flattened = base.replace(/[\\/]/g, '_').replace(/\s+/g, ' ').trim();
  const limited = flattened.length > 180 ? flattened.slice(-180) : flattened;
  return limited || 'document';
}

/**
 * The repair used by scripts/repair-filenames.mjs and by the store when it reads
 * a record written before this fix.
 */
export function repairDisplayName(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  const decoded = decodeUploadFilename(value);
  return decoded === value && !CONTROL.test(decoded) && !INVISIBLE.test(decoded)
    ? value
    : cleanDisplayName(decoded);
}

export default { decodeUploadFilename, cleanDisplayName, repairDisplayName };
