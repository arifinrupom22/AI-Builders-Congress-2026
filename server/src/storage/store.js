/**
 * LearnSphere AI storage layer.
 *
 * ONE module owns every byte that touches disk, so swapping local disk for a
 * database or object store later means implementing this interface and nothing
 * else. Everything is scoped by `learnerId`: no read, write or delete can
 * return another learner's row, even if a caller passes a foreign id.
 *
 * Identity is resolved before any of these methods run (middleware/auth.js).
 * With `AUTH_MODE=required` the learner id is the id of a server-verified
 * account session. With `AUTH_MODE=local` it is asserted by the client via a
 * header and is a data-scoping mechanism for a single-user deployment, NOT
 * authentication - the health endpoint and README say so explicitly.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { JsonCollection } from './jsonCollection.js';
import AppError from '../errors.js';
import { repairDisplayName } from '../documents/filename.js';

export const DEFAULT_LEARNER_ID = 'local';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEARNER_RE = /^[A-Za-z0-9_-]{1,64}$/;
// Only these suffixes may become a filename on disk; anything else is stored
// as .bin. The set is the same one the extractor can actually read.
const ALLOWED_RAW_EXT = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.docx',
  '.doc',
  '.docm',
  '.rtf',
  '.odt',
]);

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Reject anything that could escape the data directory or corrupt a filename. */
export function assertSafeId(id, label = 'id') {
  if (!isUuid(id)) throw AppError.badRequest(`Invalid ${label}.`);
  return id;
}

/** A figure id becomes a filename, so only this shape is accepted. */
export function assertSafeFigureId(id) {
  if (!FIGURE_ID_RE.test(String(id ?? ''))) throw AppError.badRequest('Invalid figure id.');
  return String(id);
}

export function normaliseLearnerId(raw) {
  if (typeof raw !== 'string') return DEFAULT_LEARNER_ID;
  const trimmed = raw.trim();
  return LEARNER_RE.test(trimmed) ? trimmed : DEFAULT_LEARNER_ID;
}

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const nowIso = () => new Date().toISOString();

/** Figure ids are `<materialId>-p<page>-fig<n>`; nothing else becomes a path. */
const FIGURE_ID_RE = /^[A-Za-z0-9_-]{1,140}$/;

/**
 * Re-key the rows `select` picks out to `learnerId`.
 *
 * A database driver applies this as its own read-then-write, because a driver's
 * update callback receives a draft that may still be awaiting a promise: a
 * change scheduled from inside it can land after the driver has compared the
 * rows, and would then never be written.
 */
async function rekey(collection, ids, learnerId) {
  // A database driver applies the change as part of its own write, limited to
  // exactly these rows: one account's recovery must never re-key another's.
  if (typeof collection.setOwner === 'function') return collection.setOwner(learnerId, ids);
  await collection.update((list) => {
    for (const record of list) if (ids.includes(record.id)) record.learnerId = learnerId;
  });
}

/**
 * True when a write lost a race against a unique constraint. The database
 * enforces one row per address and per Firebase uid, so a concurrent sign-in
 * can be rejected after the winning row already exists; that row is the answer,
 * not a failed request.
 */
function isUniqueViolation(err) {
  const message = String(err?.message ?? '');
  return /\b409\b|\b23505\b|duplicate key|already exists/i.test(message);
}

export async function createStore({ dataDir, logger, adapters = null }) {
  const chunksDir = path.join(dataDir, 'chunks');
  const rawDir = path.join(dataDir, 'raw');
  // Figure crops live beside the uploads on the local driver. On a deployment
  // with an ephemeral disk this directory is lost on restart, which is why the
  // ingestion path refuses to write here unless the driver is durable or the
  // operator accepted the limitation explicitly. See config.figures.storageMode.
  const figuresDir = path.join(dataDir, 'figures');
  // A database driver supplies its own collections and blob store; only the
  // local JSON driver needs directories on disk.
  if (!adapters) {
    await fs.mkdir(chunksDir, { recursive: true });
    await fs.mkdir(rawDir, { recursive: true });
    await fs.mkdir(figuresDir, { recursive: true });
  }
  const collection = (name, defaultValue) =>
    adapters?.collections ? adapters.collections(name) : new JsonCollection(path.join(dataDir, `${name}.json`), defaultValue);

  const materials = collection('materials', []);
  const sessions = collection('sessions', []);
  // Summaries the student chose to keep. One record per learner and material:
  // regenerating replaces it, so a material always has exactly one current
  // summary and never a pile of stale copies.
  const summaries = collection('saved-summaries', []);
  const quizzes = collection('quizzes', []);
  const attempts = collection('attempts', []);
  const decks = collection('flashcard-decks', []);
  const reviews = collection('flashcard-reviews', []);
  const visuals = collection('studio-visuals', []);
  const paths = collection('learning-paths', []);
  // Accounts and their sessions. Sessions store only a SHA-256 digest of the
  // cookie token, so a copy of this file cannot be replayed as a login.
  const users = collection('users', []);
  const authSessions = collection('auth-sessions', []);
  // Single-use password-reset tokens. Only the digest is stored, and a token
  // is deleted as soon as it is used or when the password changes.
  const passwordResets = collection('password-resets', []);
  const plans = collection('study-plans', []);
  /**
   * Monthly plan usage per learner. One row per learner per UTC month, so a
   * quota cannot be reset by deleting a chat session. Exported and deleted
   * with the rest of the learner's data.
   */
  const usage = collection('usage', []);
  /** Lightweight database-backed jobs for long reprocessing/OCR work. */
  const jobs = collection('jobs', []);
  /** Real pilot feedback submitted from Settings; exported and deleted with the learner. */
  const feedback = collection('feedback', []);
  let claimRpcWarned = false;
  // One learning profile per learner: goals, subjects, exam date, study
  // preferences and topics the learner marked for revision. It never stores
  // derived progress; that is always read from attempts and ratings.
  const profiles = collection('learner-profiles', []);
  /**
   * Accounts from before Firebase sign-in, and the learning data that belongs
   * to them, keyed by verified email. A row holds the data rather than pointing
   * at an account id because the account row has to go: the database allows one
   * account per address, and the columns added after this feature shipped are
   * not available for a custom update. See `recoverLegacyAccounts`.
   */
  const legacyHolds = collection('legacy-hold', []);
  /**
   * One record per extracted figure. The image bytes are a blob, never part of
   * this record: a JSONB row must not carry an image. Learner-scoped like
   * every other collection.
   */
  const figures = collection('figures', []);

  // ---- passages ------------------------------------------------------------
  // Passages and uploaded originals are the only large blobs in the system. A
  // database driver can keep them in object storage; the default keeps them as
  // files next to the JSON collections.
  const blobs = adapters?.blobs ?? null;

  const chunkFile = (materialId) => path.join(chunksDir, `${assertSafeId(materialId, 'material id')}.json`);

  async function savePassages(materialId, passages) {
    if (blobs) return blobs.savePassages(materialId, passages);
    const file = chunkFile(materialId);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(passages), 'utf8');
    await fs.rename(tmp, file);
  }

  async function readPassages(materialId) {
    let passages;
    if (blobs) {
      passages = await blobs.readPassages(materialId);
    } else {
      try {
        passages = JSON.parse(await fs.readFile(chunkFile(materialId), 'utf8'));
      } catch {
        return [];
      }
    }
    if (!Array.isArray(passages)) return [];
    // A passage written before the multipart filename fix carries the mangled
    // name in every citation. The name is repaired on read, so old documents
    // show their real name without rewriting (or losing) a single record.
    return passages.map((passage) =>
      typeof passage?.documentName === 'string'
        ? { ...passage, documentName: repairDisplayName(passage.documentName) }
        : passage,
    );
  }

  async function deletePassages(materialId) {
    if (blobs) return blobs.deletePassages(materialId);
    await fs.rm(chunkFile(materialId), { force: true });
  }

  /**
   * Add vectors to existing passages without rewriting their text.
   *
   * Lazy backfill must never delete and re-insert a passage set: on Supabase
   * that is a visible empty window and a crash mid-write loses the document's
   * text. The local file is re-read and written atomically; the database updates
   * only the rows that gained a vector. A passage that already has a vector is
   * left alone.
   *
   * @param {string} materialId
   * @param {{passageId:string, position:number, passage:object}[]} entries
   */
  async function savePassageVectors(materialId, entries) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    if (blobs?.savePassageVectors) return blobs.savePassageVectors(materialId, entries);

    const current = await readPassages(materialId);
    const wanted = new Map(entries.map((entry) => [entry.passageId, entry.passage?.embedding]));
    let changed = false;
    for (const passage of current) {
      const vector = wanted.get(passage?.id);
      if (Array.isArray(vector) && vector.length > 0) {
        passage.embedding = vector;
        changed = true;
      }
    }
    if (!changed) return;
    const file = chunkFile(materialId);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(current), 'utf8');
    await fs.rename(tmp, file);
  }

  // ---- raw uploads ---------------------------------------------------------
  function rawPath(materialId, ext) {
    const safeExt = ALLOWED_RAW_EXT.has(String(ext).toLowerCase()) ? String(ext).toLowerCase() : '.bin';
    return path.join(rawDir, `${assertSafeId(materialId, 'material id')}${safeExt}`);
  }

  async function saveRaw(materialId, ext, buffer) {
    if (blobs) return blobs.saveRaw(materialId, ext, buffer);
    const file = rawPath(materialId, ext);
    await fs.writeFile(file, buffer);
    return file;
  }

  async function readRaw(materialId, ext) {
    if (blobs) return blobs.readRaw(materialId, ext);
    return fs.readFile(rawPath(materialId, ext));
  }

  async function deleteRaw(materialId, ext) {
    if (blobs) return blobs.deleteRaw(materialId, ext);
    await fs.rm(rawPath(materialId, ext), { force: true });
  }

  // ---- figure crops --------------------------------------------------------
  // A crop is not the original file, so it gets its own blob key. Reusing the
  // raw key would make the citation route and cleanup logic guess at shapes.
  const FIGURE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg' };

  function figurePath(materialId, figureId, mimeType = 'image/png') {
    const ext = FIGURE_EXT[mimeType] ?? '.png';
    return path.join(figuresDir, assertSafeId(materialId, 'material id'), `${assertSafeFigureId(figureId)}${ext}`);
  }

  async function saveFigure(materialId, figureId, buffer, mimeType = 'image/png') {
    assertSafeId(materialId, 'material id');
    assertSafeFigureId(figureId);
    if (blobs?.saveFigure) return blobs.saveFigure(materialId, figureId, buffer, mimeType);
    const file = figurePath(materialId, figureId, mimeType);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buffer);
    return file;
  }

  async function readFigure(materialId, figureId, mimeType = 'image/png') {
    assertSafeId(materialId, 'material id');
    assertSafeFigureId(figureId);
    if (blobs?.readFigure) return blobs.readFigure(materialId, figureId, mimeType);
    return fs.readFile(figurePath(materialId, figureId, mimeType));
  }

  async function deleteFigure(materialId, figureId) {
    if (blobs?.deleteFigure) return blobs.deleteFigure(materialId, figureId);
    await Promise.all(
      Object.values(FIGURE_EXT).map((ext) =>
        fs
          .rm(path.join(figuresDir, assertSafeId(materialId, 'material id'), `${assertSafeFigureId(figureId)}${ext}`), {
            force: true,
          })
          .catch(() => {}),
      ),
    );
  }

  /** Remove every figure row and crop of one material, for this learner only. */
  async function deleteFiguresForMaterial(materialId, learnerId) {
    let owned = [];
    await figures.update((list) => {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (list[i].materialId === materialId && list[i].learnerId === learnerId) {
          owned.push(list[i]);
          list.splice(i, 1);
        }
      }
    });
    if (blobs?.deleteFiguresForMaterial && owned.length > 0) {
      await blobs.deleteFiguresForMaterial(materialId).catch(() => {});
    } else {
      await Promise.all(owned.map((figure) => deleteFigure(materialId, figure.id).catch(() => {})));
    }
    return owned.length;
  }

  // ---- materials -----------------------------------------------------------
  const publicMaterial = (m) => ({
    id: m.id,
    // Repaired on read, so a name stored before the UTF-8 fix is shown and
    // cited correctly until the repair script rewrites it.
    name: repairDisplayName(m.name),
    sizeBytes: m.sizeBytes,
    kind: m.kind,
    // The extension is what the library UI groups files by; sending it avoids
    // the client re-deriving it (and getting it wrong for "notes.final.md").
    ext: m.ext ?? null,
    // Dominant language detected from the extracted text. Used to default the
    // quiz and summary language to the language of the material.
    language: m.language ?? null,
    status: m.status,
    error: m.error ?? null,
    warnings: m.warnings ?? [],
    // Live read/index progress while status is 'processing'. Null at rest.
    progress: m.progress ?? null,
    pageCount: m.pageCount ?? 0,
    passageCount: m.passageCount ?? 0,
    charCount: m.charCount ?? 0,
    // Document intelligence: whether OCR read the file, how many tables were
    // extracted, and on which pages images were detected. Counts and page
    // numbers only; no generated image description is stored.
    ocr: m.ocr ?? null,
    tables: m.tables ?? { count: 0, pages: [] },
    images: m.images ?? { count: 0, pages: [] },
    // Extracted figures: counts, pages and how their bytes are stored. The
    // records themselves live in their own collection and are listed by
    // GET /api/materials/:id/figures.
    figures: m.figures ?? null,
    sha256: m.sha256,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    source: m.source ?? 'upload',
    // Learner-set organisation. `subject` is null (not a placeholder string)
    // so the UI can offer a real "Unsorted" bucket instead of inventing one.
    subject: m.subject ?? null,
    // Optional class tag: class-1 … class-12, hsc or university. Null means the
    // document is not tagged, and untagged documents stay visible everywhere.
    levelId: m.levelId ?? null,
    tags: Array.isArray(m.tags) ? m.tags : [],
    pinned: m.pinned === true,
    // Pages a student typed over, by number. The text itself lives with the
    // page's passages, so a library list stays small.
    correctedPages: Array.isArray(m.correctedPages) ? m.correctedPages : [],
  });

  const store = {
    dataDir,
    materials,
    sessions,
    summaries,
    quizzes,
    attempts,
    decks,
    reviews,
    visuals,
    paths,
    users,
    authSessions,
    passwordResets,
    plans,
    legacyHolds,
    figures,
    // What kind of storage figure crops get on this driver. `durable` is true
    // only when a blob adapter backs it, so a restart cannot lose a picture.
    figureStorage: adapters?.blobs ? { mode: 'object', durable: true } : { mode: 'disk', durable: false },

    /** Persist figure records (one per extracted figure). */
    async saveFigureRecords(records) {
      if (!Array.isArray(records) || records.length === 0) return 0;
      await figures.update((list) => {
        for (const record of records) {
          const index = list.findIndex((row) => row.id === record.id);
          if (index === -1) list.push(record);
          else list[index] = { ...list[index], ...record };
        }
      });
      return records.length;
    },

    async listFigures(materialId, learnerId) {
      const all = await figures.read();
      return all
        .filter((row) => row.materialId === materialId && row.learnerId === learnerId)
        .sort((a, b) => a.pageNumber - b.pageNumber || a.figureNumber - b.figureNumber);
    },

    async getFigure(materialId, figureId, learnerId) {
      if (!FIGURE_ID_RE.test(String(figureId ?? ''))) return null;
      const all = await figures.read();
      return (
        all.find((row) => row.id === figureId && row.materialId === materialId && row.learnerId === learnerId) ??
        null
      );
    },

    saveFigure,
    readFigure,
    deleteFigure,
    deleteFiguresForMaterial,

    // --- accounts -----------------------------------------------------------
    /** Internal record, including the password hash. Never send this out. */
    async createUserRecord({ email, emailKey, displayName, passwordHash, mustChangePassword = false }) {
      const record = {
        id: crypto.randomUUID(),
        email,
        emailKey,
        displayName,
        passwordHash,
        // Learner-chosen preferences. Optional everywhere; `auto` follows the
        // language of the material.
        profile: {
          language: 'auto',
          level: null,
          subjects: [],
          examDate: null,
          minutesPerDay: null,
          daysPerWeek: null,
        },
        onboardingCompleted: false,
        // Set for a server-provisioned bootstrap password; the API blocks every
        // learning route until the owner sets a real one.
        mustChangePassword: mustChangePassword === true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await users.update((list) => {
        if (list.some((u) => u.emailKey === emailKey)) {
          throw AppError.conflict('An account with this email already exists. Sign in instead.');
        }
        list.push(record);
      });
      return record;
    },

    /**
     * Bind a verified Firebase identity to an account row.
     *
     * A row is found by its Firebase uid first, and a brand-new account is keyed
     * by that uid directly. Two cases reuse an existing row instead of inserting
     * a second one for the same person:
     *
     *  - a row written before Firebase became the identity provider: same
     *    address, no `firebaseUid`;
     *  - a row already bound to a *different* Firebase uid for the same
     *    address. Firebase issues a separate uid per sign-in method (Google vs
     *    email/password) and per re-created account, so the same verified
     *    address can arrive with a new uid at any time. The unique index on the
     *    email column forbids a second row for that address, so the new uid is
     *    bound to the existing account - which is also what keeps the material
     *    already stored under it.
     *
     * Every uid an account has signed in with is remembered in `firebaseUids`,
     * so switching sign-in method later still lands on the same library instead
     * of a new, empty account (or a rejected insert).
     */
    async upsertFirebaseUser(claims) {
      const { uid, email, displayName, emailVerified = false } = claims ?? {};
      if (typeof uid !== 'string' || uid.length === 0) throw AppError.badRequest('A verified Firebase uid is required.');
      const emailKey = String(email ?? '').trim().toLowerCase();
      const verified = emailVerified === true;

      const matchesUid = (row) =>
        row?.firebaseUid === uid || (Array.isArray(row?.firebaseUids) && row.firebaseUids.includes(uid));

      // Fast path: this identity is already bound exactly as the token says, so
      // there is nothing to write. Without it every authenticated API request
      // would rewrite the account row (a whole-collection read plus a write).
      const known = await users.read();
      const bound = known.find(matchesUid) ?? null;
      if (
        bound &&
        bound.firebaseUid === uid &&
        bound.authProvider === 'firebase' &&
        bound.emailVerified === verified &&
        bound.mustChangePassword !== true
      ) {
        return bound;
      }

      let record = null;

      const bind = async (retried) => {
        await users.update((list) => {
          let idx = list.findIndex(matchesUid);
          if (idx === -1 && emailKey && verified) {
            // The same verified address: either a password-era row or one bound
            // to another Firebase uid (see the note above).
            idx = list.findIndex((u) => String(u.emailKey ?? '').toLowerCase() === emailKey);
          }
          const stamp = nowIso();
          if (idx === -1) {
            // On a retry the row that won the race is the one to use; inserting
            // again would just hit the same constraint.
            if (retried) return;
            record = {
              id: uid,
              firebaseUid: uid,
              email: email ?? null,
              emailKey: emailKey || null,
              displayName: displayName || (email ? email.split('@')[0] : 'Learner'),
              passwordHash: null,
              authProvider: 'firebase',
              emailVerified: verified,
              profile: {
                language: 'auto',
                level: null,
                subjects: [],
                examDate: null,
                minutesPerDay: null,
                daysPerWeek: null,
              },
              onboardingCompleted: false,
              mustChangePassword: false,
              createdAt: stamp,
              updatedAt: stamp,
            };
            list.push(record);
            return;
          }

          const current = list[idx];
          const previousUids = new Set(
            [current.firebaseUid, ...(Array.isArray(current.firebaseUids) ? current.firebaseUids : [])].filter(
              (value) => typeof value === 'string' && value.length > 0 && value !== uid,
            ),
          );
          const next = {
            ...current,
            firebaseUid: uid,
            authProvider: 'firebase',
            emailVerified: verified,
            updatedAt: stamp,
          };
          if (previousUids.size > 0) next.firebaseUids = [...previousUids];
          // Never overwrite an address or name the account already has: the
          // token is the authority for the uid, not for the profile.
          if (!next.email && email) next.email = email;
          if (!next.emailKey && emailKey) next.emailKey = emailKey;
          if (!next.displayName && displayName) next.displayName = displayName;
          next.mustChangePassword = false;
          list[idx] = next;
          record = next;
        });
      };

      try {
        await bind(false);
      } catch (err) {
        // Two sign-ins can race and lose against the one-row-per-address or
        // one-row-per-uid constraint. Re-read and bind to whatever won instead
        // of failing the whole session with a database error.
        if (!isUniqueViolation(err)) throw err;
        record = null;
        await bind(true);
        if (!record) throw err;
      }

      return record;
    },

    /**
     * Give a verified Firebase sign-in the data its address already owns.
     *
     * Two sources, both keyed by the verified email so neither can be reached
     * from a client-supplied value:
     *
     *  - a password-era account row for the same address (its id becomes this
     *    account's id, so every existing owner column follows);
     *  - a hold row written by the one-off migration that moved those accounts
     *    aside, whose learning rows are re-owned by `accountId` and passed to
     *    `fn` to be written again with the new learner id.
     */
    async recoverLegacyAccounts(claims, accountId, fn) {
      const { uid, email, emailVerified = false } = claims ?? {};
      const emailKey = String(email ?? '').trim().toLowerCase();
      if (emailVerified !== true || !emailKey) return false;
      if (typeof accountId !== 'string' || accountId.length === 0) return false;

      let adopted = null;
      await users.update((list) => {
        if (list.some((u) => u.firebaseUid === uid || (Array.isArray(u.firebaseUids) && u.firebaseUids.includes(uid)))) return;
        if (list.some((u) => u.id === accountId)) return;
        const idx = list.findIndex((u) => !u.firebaseUid && String(u.emailKey ?? '').toLowerCase() === emailKey);
        if (idx === -1) return;
        const next = {
          ...list[idx],
          firebaseUid: uid,
          authProvider: 'firebase',
          emailVerified: true,
          mustChangePassword: false,
          updatedAt: nowIso(),
        };
        list[idx] = next;
        adopted = next;
      });
      if (adopted) return 'adopted';

      // Read the hold without touching it: a write callback captures whatever
      // is in flight at the moment the collection commits, so the rows are taken
      // from a plain read and the hold is removed only after every row landed.
      const hold = (await legacyHolds.read()).find((entry) => String(entry.emailKey ?? '') === emailKey);
      const heldRows = hold?.rows ?? [];
      if (heldRows.length === 0) {
        await legacyHolds.update((list) => {
          const index = list.findIndex((entry) => String(entry.emailKey ?? '') === emailKey);
          if (index !== -1) list.splice(index, 1);
        });
        return 'none';
      }
      for (const row of heldRows) {
        // The record's own learner id is what the library filters on; the owner
        // column only follows once the row is written for this account.
        await fn?.({ collection: row.collection, row: { ...row.data, learnerId: accountId } });
      }
      await legacyHolds.update((list) => {
        const index = list.findIndex((entry) => String(entry.emailKey ?? '') === emailKey);
        if (index !== -1) list.splice(index, 1);
      });
      return 'recovered';
    },

    /**
     * Re-key one stored row to an account without rewriting its data.
     *
     * Recovery from a password-era hold only needs the ownership column to
     * follow the record (a read is never filtered by it); going through rows
     * by id keeps a material whose data predates the current schema intact.
     */
    async setMaterialOwner({ ids, learnerId }) {
      await rekey(materials, ids, learnerId);
    },
    async setSessionOwner({ ids, learnerId }) {
      await rekey(sessions, ids, learnerId);
    },
    async setVisualOwner({ ids, learnerId }) {
      await rekey(visuals, ids, learnerId);
    },
    async setPathOwner({ ids, learnerId }) {
      await rekey(paths, ids, learnerId);
    },

    async findUserByEmailKey(emailKey) {
      const all = await users.read();
      return all.find((u) => u.emailKey === emailKey) ?? null;
    },

    async getUserById(id) {
      // Account ids are either a UUID (built-in password accounts) or a
      // Firebase UID (alphanumeric, 28 characters). Both are opaque server-side
      // values; neither is ever taken from a request body.
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
      const all = await users.read();
      return all.find((u) => u.id === id) ?? null;
    },

    async updateUserProfile(userId, patch, { onboardingCompleted } = {}) {
      let updated = null;
      await users.update((list) => {
        const idx = list.findIndex((u) => u.id === userId);
        if (idx === -1) return;
        const next = { ...list[idx], profile: { ...(list[idx].profile ?? {}), ...(patch ?? {}) } };
        if (typeof onboardingCompleted === 'boolean') next.onboardingCompleted = onboardingCompleted;
        next.updatedAt = nowIso();
        list[idx] = next;
        updated = next;
      });
      return updated;
    },

    async setUserPassword(userId, passwordHash, { mustChangePassword } = {}) {
      let updated = null;
      await users.update((list) => {
        const idx = list.findIndex((u) => u.id === userId);
        if (idx === -1) return;
        const next = { ...list[idx], passwordHash, updatedAt: nowIso() };
        if (typeof mustChangePassword === 'boolean') next.mustChangePassword = mustChangePassword;
        list[idx] = next;
        updated = next;
      });
      return updated;
    },

    async createAuthSession({ tokenHash, csrfHash = null, userId, expiresAt }) {
      await authSessions.update((list) => {
        const now = Date.now();
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (Date.parse(list[i].expiresAt) <= now) list.splice(i, 1);
        }
        // `id` is required by the database driver, which keys every row on it:
        // a row without an id is silently dropped, and the session would never
        // be readable again. The JSON driver ignores the extra field.
        list.push({ id: crypto.randomUUID(), tokenHash, csrfHash, userId, expiresAt, createdAt: nowIso() });
      });
    },

    async findAuthSession(tokenHash) {
      const all = await authSessions.read();
      return all.find((s) => s.tokenHash === tokenHash) ?? null;
    },

    async deleteAuthSession(tokenHash) {
      if (typeof tokenHash !== 'string') return false;
      let removed = false;
      await authSessions.update((list) => {
        const idx = list.findIndex((s) => s.tokenHash === tokenHash);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      return removed;
    },

    async deleteAuthSessionsForUser(userId) {
      await authSessions.update((list) => {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].userId === userId) list.splice(i, 1);
        }
      });
    },

    /** Replace a reset token for this user; older ones stop working. */
    async createPasswordReset({ tokenHash, userId, expiresAt }) {
      await passwordResets.update((list) => {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].userId === userId || Date.parse(list[i].expiresAt) <= Date.now()) list.splice(i, 1);
        }
        // See createAuthSession: a reset row needs an id to be stored at all.
        list.push({ id: crypto.randomUUID(), tokenHash, userId, expiresAt, createdAt: nowIso() });
      });
    },

    async findPasswordReset(tokenHash) {
      if (typeof tokenHash !== 'string' || tokenHash.length === 0) return null;
      const all = await passwordResets.read();
      return all.find((row) => row.tokenHash === tokenHash) ?? null;
    },

    async deletePasswordResetsForUser(userId) {
      await passwordResets.update((list) => {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].userId === userId) list.splice(i, 1);
        }
      });
    },

    /**
     * Everything one learner owns, for an export or a deletion.
     * Scoped by learnerId like every other method; the caller never supplies a
     * row id. Password hashes are removed before a record ever leaves here.
     */
    async collectLearnerData(learnerId) {
      const [mats, sess, quizRows, attemptRows, deckRows, reviewRows, visualRows, pathRows, planRows, profileRows, figureRows, usageRows, jobRows, feedbackRows] =
        await Promise.all([
          materials.read(),
          sessions.read(),
          quizzes.read(),
          attempts.read(),
          decks.read(),
          reviews.read(),
          visuals.read(),
          paths.read(),
          plans.read(),
          profiles.read(),
          figures.read(),
          usage.read(),
          jobs.read(),
          feedback.read(),
        ]);
      const mine = (rows) => rows.filter((row) => row.learnerId === learnerId);
      const ownedMaterials = mine(mats);
      const passages = {};
      for (const material of ownedMaterials) {
        passages[material.id] = await readPassages(material.id);
      }
      return {
        exportedAt: nowIso(),
        learnerId,
        materials: ownedMaterials.map(({ learnerId: _owner, ...rest }) => rest),
        passages,
        sessions: mine(sess),
        quizzes: mine(quizRows),
        attempts: mine(attemptRows),
        flashcardDecks: mine(deckRows),
        flashcardReviews: mine(reviewRows),
        visuals: mine(visualRows),
        figures: mine(figureRows),
        learningPaths: mine(pathRows),
        studyPlans: mine(planRows),
        usage: mine(usageRows),
        jobs: mine(jobRows),
        feedback: mine(feedbackRows),
        savedSummaries: mine(await summaries.read()),
        learningProfile: mine(profileRows)[0] ?? null,
      };
    },

    /** Remove every row and file owned by one learner. Returns what was removed. */
    async deleteLearnerData(learnerId) {
      const owned = (await materials.read()).filter((m) => m.learnerId === learnerId);
      for (const material of owned) {
        await deletePassages(material.id);
        await deleteRaw(material.id, material.ext);
        await deleteFiguresForMaterial(material.id, learnerId);
      }
      const removed = {};
      const purge = async (collection, key) => {
        let count = 0;
        await collection.update((list) => {
          for (let i = list.length - 1; i >= 0; i -= 1) {
            if (list[i].learnerId === learnerId) {
              list.splice(i, 1);
              count += 1;
            }
          }
        });
        removed[key] = count;
      };
      await purge(materials, 'materials');
      await purge(sessions, 'sessions');
      await purge(quizzes, 'quizzes');
      await purge(attempts, 'attempts');
      await purge(decks, 'decks');
      await purge(reviews, 'reviews');
      await purge(visuals, 'visuals');
      await purge(figures, 'figures');
      await purge(paths, 'paths');
      await purge(plans, 'plans');
      await purge(summaries, 'savedSummaries');
      await purge(profiles, 'profiles');
      await purge(usage, 'usage');
      await purge(jobs, 'jobs');
      await purge(feedback, 'feedback');
      return removed;
    },

    async deleteUserRecord(userId) {
      let removed = false;
      await users.update((list) => {
        const idx = list.findIndex((u) => u.id === userId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      await authSessions.update((list) => {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].userId === userId) list.splice(i, 1);
        }
      });
      await passwordResets.update((list) => {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].userId === userId) list.splice(i, 1);
        }
      });
      return removed;
    },

    // --- study plans --------------------------------------------------------
    async savePlan(record) {
      await plans.update((list) => {
        list.push(record);
        if (list.length > 50) {
          list.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));
          list.splice(0, list.length - 50);
        }
      });
      return record;
    },

    async getPlan(id, learnerId) {
      assertSafeId(id, 'plan id');
      const all = await plans.read();
      return all.find((p) => p.id === id && p.learnerId === learnerId) ?? null;
    },

    async listPlans(learnerId, { limit = 20 } = {}) {
      const all = await plans.read();
      return all
        .filter((p) => p.learnerId === learnerId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .slice(0, limit);
    },

    /** Mutate one plan in place; returns null when it does not belong to the learner. */
    async updatePlan(id, learnerId, mutator) {
      assertSafeId(id, 'plan id');
      let updated = null;
      await plans.update((list) => {
        const idx = list.findIndex((p) => p.id === id && p.learnerId === learnerId);
        if (idx === -1) return;
        const draft = { ...list[idx] };
        mutator(draft);
        draft.updatedAt = nowIso();
        list[idx] = draft;
        updated = draft;
      });
      return updated;
    },

    async deletePlan(id, learnerId) {
      assertSafeId(id, 'plan id');
      let removed = false;
      await plans.update((list) => {
        const idx = list.findIndex((p) => p.id === id && p.learnerId === learnerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      return removed;
    },

    // --- learning profile ---------------------------------------------------
    async getLearningProfile(learnerId) {
      const all = await profiles.read();
      return all.find((profile) => profile.learnerId === learnerId) ?? null;
    },

    /** Create or replace the single profile row for this learner. */
    async saveLearningProfile(profile) {
      let saved = null;
      await profiles.update((list) => {
        const index = list.findIndex((entry) => entry.learnerId === profile.learnerId);
        if (index === -1) {
          list.push(profile);
          saved = profile;
        } else {
          list[index] = { ...list[index], ...profile, updatedAt: nowIso() };
          saved = list[index];
        }
      });
      return saved;
    },

    // --- materials ----------------------------------------------------------
    async listMaterials(learnerId) {
      const all = await materials.read();
      return all
        .filter((m) => m.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map(publicMaterial);
    },

    async getMaterial(id, learnerId) {
      assertSafeId(id, 'material id');
      const all = await materials.read();
      const found = all.find((m) => m.id === id && m.learnerId === learnerId);
      return found ? publicMaterial(found) : null;
    },

    /**
     * Maintenance only: every material record across all learners.
     * Used by scripts/repair-filenames.mjs; no route calls it.
     */
    async listAllMaterialsForRepair() {
      return (await materials.read()).map((m) => ({ ...m }));
    },

    /**
     * Maintenance only: a copy of every record in one collection, across all
     * learners. Used by the repair script's dry run.
     */
    async readCollectionForRepair(collectionName) {
      const collection = { materials, sessions, quizzes, attempts, decks, visuals, paths, plans, profiles }[
        collectionName
      ];
      if (!collection) throw new Error(`Unknown collection "${collectionName}".`);
      return (await collection.read()).map((record) => structuredClone(record));
    },

    /**
     * Maintenance only: rewrite records of one collection with `mutator`.
     *
     * The mutator edits a copy and returns true when it changed something. A
     * record is only ever replaced by its repaired copy - nothing is removed,
     * and an unchanged record is not touched at all.
     */
    async rewriteCollectionForRepair(collectionName, mutator) {
      const collection = { materials, sessions, quizzes, attempts, decks, visuals, paths, plans, profiles }[
        collectionName
      ];
      if (!collection) throw new Error(`Unknown collection "${collectionName}".`);
      let changed = 0;
      await collection.update((list) => {
        for (let i = 0; i < list.length; i += 1) {
          const draft = structuredClone(list[i]);
          if (mutator(draft) === true) {
            list[i] = draft;
            changed += 1;
          }
        }
      });
      return changed;
    },

    async countMaterials(learnerId) {
      const all = await materials.read();
      return all.filter((m) => m.learnerId === learnerId).length;
    },

    /**
     * Recover uploads that never finished.
     *
     * A record is created as "processing" before the file is read. If the
     * process stops mid-read (a restart, a deploy, an out-of-memory kill), that
     * record would say "Processing" forever and the student would have no way
     * to retry it. Only records older than `olderThanMs` are touched, so an
     * upload that is genuinely running (on this instance or another) is left
     * alone.
     */
    async failStaleProcessing({ olderThanMs = 10 * 60 * 1000 } = {}) {
      const cutoff = Date.now() - Math.max(0, Number(olderThanMs) || 0);
      let changed = 0;
      await materials.update((list) => {
        for (let index = 0; index < list.length; index += 1) {
          const material = list[index];
          if (material.status !== 'processing') continue;
          const stamp = Date.parse(material.updatedAt ?? material.createdAt ?? '');
          if (Number.isFinite(stamp) && stamp > cutoff) continue;
          list[index] = {
            ...material,
            status: 'failed',
            error:
              'The server stopped before this file was read. Open the document and choose “Read again” to retry.',
            progress: null,
            updatedAt: nowIso(),
          };
          changed += 1;
        }
      });
      return changed;
    },

    async createMaterial({
      learnerId,
      name,
      sizeBytes,
      kind,
      ext,
      mimeType,
      hash,
      status = 'processing',
      source = 'upload',
      language = null,
      subject = null,
      tags = [],
      pinned = false,
    }) {
      const material = {
        id: crypto.randomUUID(),
        learnerId,
        name,
        sizeBytes,
        kind,
        ext,
        mimeType,
        sha256: hash,
        status,
        language,
        error: null,
        warnings: [],
        pageCount: 0,
        passageCount: 0,
        charCount: 0,
        source,
        subject,
        tags,
        pinned,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await materials.update((list) => {
        list.push(material);
      });
      return publicMaterial(material);
    },

    /** Internal (non-public) record, e.g. to learn the file extension. */
    async getRawMaterialRecord(id, learnerId) {
      const all = await materials.read();
      return all.find((m) => m.id === id && m.learnerId === learnerId) ?? null;
    },

    async findMaterialByHash(learnerId, hash) {
      const all = await materials.read();
      // A file that is still being read is already in the library, so uploading
      // it a second time (a double click, a retried request) must not create a
      // second record. Failed and empty files are deliberately not matched, so
      // the same file can be uploaded again after a fix.
      const found = all.find(
        (m) =>
          m.learnerId === learnerId &&
          m.sha256 === hash &&
          (m.status === 'ready' || m.status === 'processing'),
      );
      return found ? publicMaterial(found) : null;
    },

    /**
     * Patch learner-set organisation fields (subject, tags, pinned).
     * Separated from `updateMaterial` so an index/status update can never
     * clobber the learner's own labelling, and vice versa.
     */
    async organiseMaterial(id, learnerId, patch) {
      assertSafeId(id, 'material id');
      let updated = null;
      await materials.update((list) => {
        const idx = list.findIndex((m) => m.id === id && m.learnerId === learnerId);
        if (idx === -1) return;
        const next = { ...list[idx] };
        if ('subject' in patch) next.subject = patch.subject;
        if ('levelId' in patch) next.levelId = patch.levelId;
        if ('tags' in patch) next.tags = patch.tags;
        if ('pinned' in patch) next.pinned = patch.pinned;
        list[idx] = { ...next, updatedAt: nowIso() };
        updated = publicMaterial(list[idx]);
      });
      return updated;
    },

    async updateMaterial(id, learnerId, patch) {
      assertSafeId(id, 'material id');
      let updated = null;
      await materials.update((list) => {
        const idx = list.findIndex((m) => m.id === id && m.learnerId === learnerId);
        if (idx === -1) return;
        list[idx] = { ...list[idx], ...patch, updatedAt: nowIso() };
        updated = publicMaterial(list[idx]);
      });
      return updated;
    },

    async deleteMaterial(id, learnerId) {
      assertSafeId(id, 'material id');
      const record = await store.getRawMaterialRecord(id, learnerId);
      if (!record) return false;
      await materials.update((list) => {
        const idx = list.findIndex((m) => m.id === id && m.learnerId === learnerId);
        if (idx !== -1) list.splice(idx, 1);
      });
      await Promise.all([deletePassages(id), deleteRaw(id, record.ext), deleteFiguresForMaterial(id, learnerId)]);
      return true;
    },

    savePassages,
    savePassageVectors,
    readPassages,
    saveRaw,
    readRaw,

    /** Every passage belonging to one learner (used to build the search index). */
    async allPassagesForLearner(learnerId) {
      const all = await materials.read();
      const owned = all.filter((m) => m.learnerId === learnerId && m.status === 'ready');
      const groups = await Promise.all(
        owned.map(async (m) => ({
          material: publicMaterial(m),
          passages: await readPassages(m.id),
        })),
      );
      return groups;
    },

    // --- chat sessions ------------------------------------------------------
    /**
     * Count AI Teacher questions in a time window for server-side plan quotas.
     * Reads the stored chat transcripts so no separate usage schema is needed.
     */
    async countMonthlyQuestions(learnerId, startIso, endIso) {
      const all = await sessions.read();
      let count = 0;
      for (const s of all) {
        if (s.learnerId !== learnerId) continue;
        for (const message of s.messages ?? []) {
          if (message.role !== 'user') continue;
          const stamp = message.createdAt;
          if (typeof stamp === 'string' && stamp >= startIso && stamp < endIso) count += 1;
        }
      }
      return count;
    },

    async createJob({ learnerId, type, payload = {}, maxAttempts = 2 }) {
      const stamp = nowIso();
      const job = {
        id: crypto.randomUUID(),
        learnerId,
        type,
        payload,
        status: 'queued',
        attempts: 0,
        maxAttempts: Math.max(1, Math.floor(maxAttempts) || 1),
        result: null,
        error: null,
        createdAt: stamp,
        updatedAt: stamp,
        startedAt: null,
        finishedAt: null,
      };
      await jobs.update((list) => {
        list.push(job);
      });
      return { ...job };
    },

    async getJob(id, learnerId) {
      const all = await jobs.read();
      const job = all.find((entry) => entry.id === id && entry.learnerId === learnerId);
      return job ? { ...job } : null;
    },

    async listJobs(learnerId, { limit = 20 } = {}) {
      const all = await jobs.read();
      return all
        .filter((entry) => entry.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit)
        .map((entry) => ({ ...entry }));
    },

    /** Store one pilot feedback response. */
    async createFeedback({ learnerId, ...fields }) {
      const row = {
        id: crypto.randomUUID(),
        learnerId,
        ...fields,
        createdAt: nowIso(),
      };
      await feedback.update((list) => {
        list.push(row);
      });
      return { ...row };
    },

    /** All pilot feedback for the owner's export script (not an API route). */
    async listFeedback({ limit = 500 } = {}) {
      const all = await feedback.read();
      return all
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit)
        .map((entry) => ({ ...entry }));
    },

    /**
     * Atomically move one queued job to running. A running job whose worker has
     * been silent longer than `staleMs` is returned to the queue first, so a
     * crashed instance does not strand work forever.
     */
    async claimNextJob(workerId, { staleMs = 10 * 60 * 1000 } = {}) {
      // With Supabase, claim through an atomic SQL function (FOR UPDATE SKIP
      // LOCKED) so two instances cannot take the same job. The migration is
      // additive; if it is missing, fall back to the collection claim once.
      if (adapters?.client?.rpc) {
        try {
          const result = await adapters.client.rpc('claim_next_job', {
            p_worker_id: workerId,
            p_stale_ms: Math.max(1000, Math.floor(staleMs)),
          });
          const job = Array.isArray(result) ? result[0] : result;
          if (!job || typeof job !== 'object') return null;
          return { ...job };
        } catch (err) {
          if (!claimRpcWarned) {
            claimRpcWarned = true;
            logger?.warn?.('Shared job claim RPC unavailable; using the collection claim', {
              message: err?.message ?? null,
              fix: 'Apply supabase/migrations/0003_shared_jobs.sql for atomic multi-instance job claims.',
            });
          }
        }
      }
      let claimed = null;
      await jobs.update((list) => {
        const now = Date.now();
        for (const job of list) {
          if (job.status !== 'running') continue;
          const last = Date.parse(job.updatedAt || job.startedAt || job.createdAt || 0);
          if (Number.isFinite(last) && now - last >= staleMs) {
            job.status = 'queued';
            job.error = 'worker_timeout';
            job.updatedAt = nowIso();
          }
        }
        const next = list
          .filter((job) => job.status === 'queued')
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))[0];
        if (next) {
          next.status = 'running';
          next.attempts = (Number(next.attempts) || 0) + 1;
          next.workerId = workerId;
          next.startedAt = nowIso();
          next.updatedAt = nowIso();
          claimed = { ...next };
        }
      });
      return claimed;
    },

    async finishJob(id, { status = 'done', result = null, error = null } = {}) {
      let updated = null;
      await jobs.update((list) => {
        const job = list.find((entry) => entry.id === id);
        if (!job) return;
        job.status = status;
        job.result = result;
        job.error = error;
        job.updatedAt = nowIso();
        if (status === 'done' || status === 'failed') job.finishedAt = nowIso();
        updated = { ...job };
      });
      return updated;
    },

    /** Mark a failed attempt; retry until maxAttempts, then fail permanently. */
    async failJob(id, { error = 'job failed' } = {}) {
      let updated = null;
      await jobs.update((list) => {
        const job = list.find((entry) => entry.id === id);
        if (!job) return;
        job.error = String(error).slice(0, 500);
        job.updatedAt = nowIso();
        if ((Number(job.attempts) || 0) < (Number(job.maxAttempts) || 1)) {
          job.status = 'queued';
        } else {
          job.status = 'failed';
          job.finishedAt = nowIso();
        }
        updated = { ...job };
      });
      return updated;
    },

    async getMonthlyUsage(learnerId, monthKey) {
      const all = await usage.read();
      const row = all.find((entry) => entry.learnerId === learnerId && entry.month === monthKey);
      return row ? { ...row } : null;
    },

    /**
     * Increment a monthly usage counter. When no ledger row exists yet, `seed`
     * carries the month's already-counted questions so a feature introduced
     * mid-month keeps its history. The read-modify-write runs inside the
     * collection's update queue, so concurrent requests cannot lose a count.
     */
    async incrementMonthlyUsage(learnerId, monthKey, { field = 'aiQuestions', seed = 0 } = {}) {
      if (!['aiQuestions'].includes(field)) throw new Error(`Unknown usage field: ${field}`);
      let result = null;
      await usage.update((list) => {
        const stamp = nowIso();
        let row = list.find((entry) => entry.learnerId === learnerId && entry.month === monthKey);
        if (!row) {
          row = {
            id: crypto.randomUUID(),
            learnerId,
            month: monthKey,
            aiQuestions: Math.max(0, Math.floor(Number(seed) || 0)),
            createdAt: stamp,
            updatedAt: stamp,
          };
          list.push(row);
        }
        row[field] = (Number(row[field]) || 0) + 1;
        row.updatedAt = nowIso();
        result = { ...row };
      });
      return result;
    },

    async listSessions(learnerId, { limit = 20 } = {}) {
      const all = await sessions.read();
      return all
        .filter((s) => s.learnerId === learnerId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .slice(0, limit)
        .map((s) => ({
          id: s.id,
          title: s.title,
          messageCount: s.messages.length,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          lastQuestion: [...s.messages].reverse().find((m) => m.role === 'user')?.content ?? null,
        }));
    },

    async getSession(id, learnerId) {
      assertSafeId(id, 'session id');
      const all = await sessions.read();
      return all.find((s) => s.id === id && s.learnerId === learnerId) ?? null;
    },

    async createSession(learnerId, title = 'New study session') {
      const session = {
        id: crypto.randomUUID(),
        learnerId,
        title,
        messages: [],
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      await sessions.update((list) => {
        list.push(session);
      });
      return session;
    },

    /** Append messages, enforcing a per-session cap so a file cannot grow forever. */
    async appendMessages(id, learnerId, newMessages, { maxMessages = 200 } = {}) {
      assertSafeId(id, 'session id');
      let result = null;
      await sessions.update((list) => {
        const idx = list.findIndex((s) => s.id === id && s.learnerId === learnerId);
        if (idx === -1) return;
        const joined = [...list[idx].messages, ...newMessages];
        list[idx].messages = joined.slice(-maxMessages);
        list[idx].updatedAt = nowIso();
        const firstQuestion = joined.find((m) => m.role === 'user');
        if (firstQuestion && (list[idx].title === 'New study session' || !list[idx].title)) {
          list[idx].title = firstQuestion.content.slice(0, 70);
        }
        result = list[idx];
      });
      return result;
    },

    /** Rename one conversation. Scoped to its owner, like every session read. */
    async updateSessionTitle(id, learnerId, title) {
      assertSafeId(id, 'session id');
      const clean = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (clean.length < 1) return null;
      let updated = null;
      await sessions.update((list) => {
        const row = list.find((s) => s.id === id && s.learnerId === learnerId);
        if (!row) return;
        row.title = clean;
        row.updatedAt = nowIso();
        updated = { ...row };
      });
      return updated;
    },

    async deleteSession(id, learnerId) {
      assertSafeId(id, 'session id');
      let removed = false;
      await sessions.update((list) => {
        const idx = list.findIndex((s) => s.id === id && s.learnerId === learnerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      return removed;
    },

    // --- saved summaries ----------------------------------------------------
    /**
     * Store the summary of one material, replacing any earlier one for the same
     * learner and material. The id and creation time stay, so a bookmark on an
     * opened summary keeps working after a regeneration.
     */
    async saveSummary(record) {
      let saved = null;
      await summaries.update((list) => {
        const index = list.findIndex(
          (row) => row.learnerId === record.learnerId && row.materialId === record.materialId,
        );
        if (index !== -1) {
          saved = {
            ...list[index],
            ...record,
            id: list[index].id,
            createdAt: list[index].createdAt,
            updatedAt: nowIso(),
          };
          list[index] = saved;
          return;
        }
        saved = {
          ...record,
          id: crypto.randomUUID(),
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        list.push(saved);
      });
      return saved;
    },

    /** One learner's saved summaries, newest first, without the long text. */
    async listSavedSummaries(learnerId) {
      const all = await summaries.read();
      return all
        .filter((row) => row.learnerId === learnerId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .map((row) => ({
          id: row.id,
          materialId: row.materialId ?? null,
          materialName: row.materialName ?? null,
          title: row.title ?? '',
          length: row.length ?? null,
          style: row.style ?? null,
          language: row.language ?? null,
          generationMode: row.generationMode ?? 'demo',
          citationCount: Array.isArray(row.citations) ? row.citations.length : 0,
          summaryPageCount: Array.isArray(row.pages) ? row.pages.length : 1,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        }));
    },

    /** The full saved summary, scoped to its owner like every other read. */
    async getSavedSummary(id, learnerId) {
      assertSafeId(id, 'summary id');
      const all = await summaries.read();
      return all.find((row) => row.id === id && row.learnerId === learnerId) ?? null;
    },

    async deleteSavedSummary(id, learnerId) {
      assertSafeId(id, 'summary id');
      let removed = false;
      await summaries.update((list) => {
        const index = list.findIndex((row) => row.id === id && row.learnerId === learnerId);
        if (index !== -1) {
          list.splice(index, 1);
          removed = true;
        }
      });
      return removed;
    },

    // --- quizzes ------------------------------------------------------------
    async saveQuiz(quiz) {
      await quizzes.update((list) => {
        list.push(quiz);
      });
      return quiz;
    },

    async getQuiz(id, learnerId) {
      assertSafeId(id, 'quiz id');
      const all = await quizzes.read();
      return all.find((q) => q.id === id && q.learnerId === learnerId) ?? null;
    },

    async listQuizzes(learnerId, { limit = 50 } = {}) {
      const all = await quizzes.read();
      return all
        .filter((q) => q.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    async saveAttempt(attempt) {
      await attempts.update((list) => {
        list.push(attempt);
      });
      return attempt;
    },

    // --- flashcards ---------------------------------------------------------
    async saveDeck(deck) {
      await decks.update((list) => {
        list.push(deck);
      });
      return deck;
    },

    async getDeck(id, learnerId) {
      assertSafeId(id, 'deck id');
      const all = await decks.read();
      return all.find((d) => d.id === id && d.learnerId === learnerId) ?? null;
    },

    async listDecks(learnerId, { limit = 50 } = {}) {
      const all = await decks.read();
      return all
        .filter((d) => d.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    /** Mutate a deck in place via `mutator`; returns the updated record. */
    async updateDeck(id, learnerId, mutator) {
      assertSafeId(id, 'deck id');
      let updated = null;
      await decks.update((list) => {
        const idx = list.findIndex((d) => d.id === id && d.learnerId === learnerId);
        if (idx === -1) return;
        const draft = { ...list[idx] };
        mutator(draft);
        list[idx] = draft;
        updated = draft;
      });
      return updated;
    },

    async deleteDeck(id, learnerId) {
      assertSafeId(id, 'deck id');
      let removed = false;
      await decks.update((list) => {
        const idx = list.findIndex((d) => d.id === id && d.learnerId === learnerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      // Review history describes a deck that no longer exists; keep the store
      // free of orphans rather than leaving rows nothing can ever show.
      if (removed) {
        await reviews.update((list) => {
          for (let i = list.length - 1; i >= 0; i -= 1) {
            if (list[i].deckId === id && list[i].learnerId === learnerId) list.splice(i, 1);
          }
        });
      }
      return removed;
    },

    async saveReview(review) {
      await reviews.update((list) => {
        list.push(review);
      });
      return review;
    },

    async listReviews(learnerId, { deckId = null, limit = 200 } = {}) {
      const all = await reviews.read();
      return all
        .filter((r) => r.learnerId === learnerId && (!deckId || r.deckId === deckId))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    async listAttempts(learnerId, { limit = 200 } = {}) {
      const all = await attempts.read();
      return all
        .filter((a) => a.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    // --- Visual Study Studio ------------------------------------------------
    /**
     * Save a studio visual, keeping the collection bounded: a picture's value
     * is in its citations, and an ever-growing file would eventually outweigh
     * any one of them. The oldest beyond the cap are pruned.
     */
    async saveVisual(visual, { maxSaved = 30 } = {}) {
      await visuals.update((list) => {
        list.push(visual);
        if (list.length > maxSaved) {
          list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
          list.splice(0, list.length - maxSaved);
        }
      });
      return visual;
    },

    async getVisual(id, learnerId) {
      assertSafeId(id, 'visual id');
      const all = await visuals.read();
      return all.find((v) => v.id === id && v.learnerId === learnerId) ?? null;
    },

    async listVisuals(learnerId, { limit = 50 } = {}) {
      const all = await visuals.read();
      return all
        .filter((v) => v.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    async deleteVisual(id, learnerId) {
      assertSafeId(id, 'visual id');
      let removed = false;
      await visuals.update((list) => {
        const idx = list.findIndex((v) => v.id === id && v.learnerId === learnerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      return removed;
    },

    // --- guided learning path ----------------------------------------------
    async savePath(record) {
      await paths.update((list) => {
        list.push(record);
        // Same ceiling logic as visuals: a path's worth is in its citations,
        // and an unbounded file would eventually outweigh any one of them.
        if (list.length > 30) {
          list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
          list.splice(0, list.length - 30);
        }
      });
      return record;
    },

    async getPath(id, learnerId) {
      assertSafeId(id, 'learning path id');
      const all = await paths.read();
      return all.find((p) => p.id === id && p.learnerId === learnerId) ?? null;
    },

    async listPaths(learnerId, { limit = 50 } = {}) {
      const all = await paths.read();
      return all
        .filter((p) => p.learnerId === learnerId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, limit);
    },

    /** Mutate a saved path in place via `mutator`; returns the updated record. */
    async updatePath(id, learnerId, mutator) {
      assertSafeId(id, 'learning path id');
      let updated = null;
      await paths.update((list) => {
        const idx = list.findIndex((p) => p.id === id && p.learnerId === learnerId);
        if (idx === -1) return;
        const draft = { ...list[idx] };
        mutator(draft);
        draft.updatedAt = nowIso();
        list[idx] = draft;
        updated = draft;
      });
      return updated;
    },

    async deletePath(id, learnerId) {
      assertSafeId(id, 'learning path id');
      let removed = false;
      await paths.update((list) => {
        const idx = list.findIndex((p) => p.id === id && p.learnerId === learnerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          removed = true;
        }
      });
      return removed;
    },

    // --- maintenance --------------------------------------------------------
    /** Used only by tests and the sample seeder. */
    async reset() {
      for (const collection of [
        materials,
        sessions,
        quizzes,
        attempts,
        decks,
        reviews,
        visuals,
        paths,
        users,
        authSessions,
        plans,
        figures,
      ]) {
        await collection.update((data) => {
          if (Array.isArray(data)) data.length = 0;
        });
      }
      await passwordResets.update((data) => {
        if (Array.isArray(data)) data.length = 0;
      });
      await fs.rm(chunksDir, { recursive: true, force: true });
      await fs.rm(rawDir, { recursive: true, force: true });
      await fs.rm(figuresDir, { recursive: true, force: true });
      await fs.mkdir(chunksDir, { recursive: true });
      await fs.mkdir(rawDir, { recursive: true });
      await fs.mkdir(figuresDir, { recursive: true });
    },

    async stats(learnerId) {
      const [mats, sess, quizzesAll, attemptsAll, decksAll] = await Promise.all([
        store.listMaterials(learnerId),
        store.listSessions(learnerId, { limit: 1000 }),
        store.listQuizzes(learnerId, { limit: 1000 }),
        store.listAttempts(learnerId, { limit: 1000 }),
        store.listDecks(learnerId, { limit: 1000 }),
      ]);
      return {
        materials: mats.length,
        readyMaterials: mats.filter((m) => m.status === 'ready').length,
        passages: mats.reduce((sum, m) => sum + (m.passageCount || 0), 0),
        sessions: sess.length,
        quizzes: quizzesAll.length,
        attempts: attemptsAll.length,
        flashcardDecks: decksAll.length,
      };
    },
  };

  logger?.info('store ready', { dataDir });
  return store;
}

export default createStore;
