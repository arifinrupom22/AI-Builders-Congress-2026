/**
 * Supabase (PostgreSQL + Storage) adapters.
 *
 * The application's storage contract is tiny: a "collection" exposes
 * `read()` and `update(mutator)`, and uploaded files/passages are addressed by
 * material id. `createSupabaseStore` implements exactly those two things over
 * Supabase's REST API (PostgREST + Storage) and then reuses the existing store
 * implementation, so no learning feature changes when the database changes.
 *
 * Only the **service-role key** is used, and only on the server. Requests go
 * out with the key in an `apikey`/`Authorization` header and are never proxied
 * to the browser. Because a service-role request bypasses Row Level Security,
 * every query here is additionally scoped by owner id: the identity always
 * comes from a verified Firebase ID token, never from the request body.
 *
 * Schema: see `supabase/migrations/0001_init.sql`.
 *   records(collection, id, owner_id, data jsonb, created_at, updated_at)
 *   material_passages(material_id, position, data jsonb)
 *   storage bucket "materials" (private)
 */

const PAGE_SIZE = 1000;

function normaliseBaseUrl(raw) {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    // A copied "REST endpoint" (`…/rest/v1`) is the same project. Accepting it
    // here avoids building `…/rest/v1/rest/v1/records`, which answers every
    // read with a 404.
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  } catch {
    return '';
  }
}

/** Minimal REST client. Throws on a non-2xx so callers never see partial data. */
export function createSupabaseClient({ url, serviceRoleKey, fetchImpl = globalThis.fetch, storageBucket = 'materials' } = {}) {
  const baseUrl = normaliseBaseUrl(url);
  const key = String(serviceRoleKey ?? '').trim();
  const configured = Boolean(baseUrl && key);

  const headers = (extra = {}) => ({
    apikey: key,
    Authorization: `Bearer ${key}`,
    ...extra,
  });

  async function request(path, { method = 'GET', body, prefer, headers: extraHeaders } = {}) {
    if (!configured) throw new Error('Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: headers({
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(prefer ? { Prefer: prefer } : {}),
        ...(extraHeaders ?? {}),
      }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Supabase ${method} ${path} failed (${response.status}): ${text.slice(0, 300)}`);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /** Call a PostgreSQL function exposed through PostgREST. */
  async function rpc(fn, args = {}) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(String(fn ?? ''))) throw new Error('Invalid RPC name.');
    return request(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args });
  }

  /** Read every row matching the filter, following `Range` pagination. */
  async function selectAll(table, { filters = {}, order = 'created_at.asc', columns = '*' } = {}) {
    const out = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const query = new URLSearchParams({ select: columns, order });
      for (const [column, value] of Object.entries(filters)) {
        query.set(column, value === null ? 'is.null' : `eq.${value}`);
      }
      const page = await request(`/rest/v1/${table}?${query.toString()}`, {
        headers: { Range: `${offset}-${offset + PAGE_SIZE - 1}`, 'Range-Unit': 'items' },
      });
      if (!Array.isArray(page) || page.length === 0) break;
      out.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    return out;
  }

  async function upsertRows(table, rows, onConflict) {
    if (!Array.isArray(rows) || rows.length === 0) return;
    const query = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
    await request(`/rest/v1/${table}${query}`, {
      method: 'POST',
      body: rows,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }

  async function patchRows(table, filters, patch) {
    const query = new URLSearchParams();
    for (const [column, value] of Object.entries(filters)) query.set(column, `eq.${value}`);
    await request(`/rest/v1/${table}?${query.toString()}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=minimal',
    });
  }

  async function deleteRows(table, filters) {
    const query = new URLSearchParams();
    for (const [column, value] of Object.entries(filters)) query.set(column, `eq.${value}`);
    await request(`/rest/v1/${table}?${query.toString()}`, { method: 'DELETE', prefer: 'return=minimal' });
  }

  // --- object storage ------------------------------------------------------
  async function uploadObject(path, buffer, contentType = 'application/octet-stream') {
    const response = await fetchImpl(`${baseUrl}/storage/v1/object/${storageBucket}/${encodeURI(path)}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': contentType, 'x-upsert': 'true' }),
      body: buffer,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 200);
      const tooLarge = response.status === 413 || /EntityTooLarge|Payload too large/i.test(detail);
      const error = new Error(
        tooLarge
          ? `The storage bucket refused a ${(buffer.length / 1024 / 1024).toFixed(1)} MB object: ${detail}`
          : `Supabase storage upload failed (${response.status}): ${detail}`,
      );
      // Named so the upload path can answer with a readable message instead of
      // a 500 when the bucket's own size limit is lower than the app's.
      if (tooLarge) error.code = 'storage_payload_too_large';
      error.storageStatus = response.status;
      throw error;
    }
  }

  async function downloadObject(path) {
    const response = await fetchImpl(`${baseUrl}/storage/v1/object/${storageBucket}/${encodeURI(path)}`, {
      headers: headers(),
    });
    if (!response.ok) throw new Error(`Supabase storage download failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }

  async function removeObject(path) {
    await fetchImpl(`${baseUrl}/storage/v1/object/${storageBucket}/${encodeURI(path)}`, {
      method: 'DELETE',
      headers: headers(),
    }).catch(() => {});
  }

  /** Names directly under `prefix` (one folder level), for bulk cleanup. */
  async function listObjects(prefix) {
    const response = await fetchImpl(`${baseUrl}/storage/v1/object/list/${storageBucket}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefix, limit: 1000, offset: 0, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!response.ok) return [];
    const items = await response.json().catch(() => []);
    return Array.isArray(items) ? items.map((item) => item?.name).filter(Boolean) : [];
  }

  return {
    /** The bucket's own per-object size limit, in bytes, or null when unknown. */
    async bucketFileSizeLimit() {
      if (!configured) return null;
      try {
        const response = await fetchImpl(`${baseUrl}/storage/v1/bucket/${encodeURIComponent(storageBucket)}`, {
          headers: headers(),
        });
        if (!response.ok) return null;
        const body = await response.json().catch(() => null);
        const limit = Number(body?.file_size_limit);
        return Number.isFinite(limit) && limit > 0 ? limit : null;
      } catch {
        return null;
      }
    },
    configured,
    baseUrl,
    storageBucket,
    rpc,
    selectAll,
    upsertRows,
    patchRows,
    deleteRows,
    uploadObject,
    downloadObject,
    removeObject,
    listObjects,
  };
}

const rowId = (row) => (row && typeof row.id === 'string' ? row.id : null);

/**
 * A collection backed by the `records` table.
 *
 * `read()`/`update(mutator)` match the JSON file collection the rest of the
 * server already uses. `update` loads the rows, runs the mutator on a copy, and
 * writes only the difference (insert / patch / delete), so the call sites and
 * their validation stay unchanged.
 */
export function createSupabaseCollection({ client, collection, scope = null, logger = null }) {
  // `client.selectAll` adds the `eq.` operator itself, so these are raw values.
  const filters = () => (scope ? { collection, owner_id: scope } : { collection });

  /**
   * Reads every row of the collection. Owner filtering happens in the store,
   * which is what keeps one account's traversal from claiming another's rows.
   */
  async function readRows() {
    const rows = await client.selectAll('records', { filters: filters(), order: 'created_at.asc' });
    return rows.map((row) => row.data ?? {});
  }

  async function writeDiff(before, after) {
    const beforeById = new Map(before.map((row) => [rowId(row), row]).filter(([id]) => id));
    const afterById = new Map(after.map((row) => [rowId(row), row]).filter(([id]) => id));

    const inserts = [];
    const updates = [];
    for (const [id, row] of afterById) {
      const previous = beforeById.get(id);
      if (!previous) inserts.push(row);
      else if (JSON.stringify(previous) !== JSON.stringify(row)) updates.push(row);
    }
    const deletes = [...beforeById.keys()].filter((id) => !afterById.has(id));

    const stamp = new Date().toISOString();
    await client.upsertRows(
      'records',
      inserts.map((row) => ({
        collection,
        id: rowId(row),
        owner_id: scope ?? row.learnerId ?? null,
        data: row,
        created_at: stamp,
        updated_at: stamp,
      })),
      'collection,id',
    );

    for (const row of updates) {
      // PostgREST answers a PATCH that matches no row with a 2xx and an empty
      // body, so an update sent as a PATCH alone could silently do nothing and
      // the change would never be stored. The row is written back in full
      // instead: `id` is part of the primary key, so the row is matched
      // exactly. `created_at` is left out on purpose - a merge keeps the value
      // already stored, and ordering still follows when the row was created.
      await client.upsertRows(
        'records',
        [
          {
            collection,
            id: rowId(row),
            owner_id: scope ?? row.learnerId ?? null,
            data: row,
            updated_at: stamp,
          },
        ],
        'collection,id',
      );
    }
    for (const id of deletes) {
      await client.deleteRows('records', { collection, id });
    }
    if (logger && (inserts.length || updates.length || deletes.length)) {
      logger.debug?.('supabase collection written', {
        collection,
        inserted: inserts.length,
        updated: updates.length,
        deleted: deletes.length,
      });
    }
  }

  return {
    async read() {
      return readRows();
    },
    /** Read the rows without writing anything (used to decide what to do next). */
    async peek() {
      return readRows();
    },
    /**
     * Apply `transform` to every row as it is stored. No callback is involved,
     * so the change always reaches the database.
     */
    async reassign(transform) {
      const before = await readRows();
      const draft = structuredClone(transform(before));
      await writeDiff(before, draft);
      return draft;
    },
    /**
     * Re-key the rows in `ids` (all rows when omitted) to `learnId`, writing
     * only the rows that changed. Rows outside `ids` are never touched: one
     * account's recovery must not take over another account's data.
     */
    async setOwner(learnId, ids = null) {
      const wanted = Array.isArray(ids) ? new Set(ids) : null;
      const before = await readRows();
      const draft = before.map((row) =>
        wanted === null || wanted.has(rowId(row)) ? { ...row, learnerId: learnId } : row,
      );
      await writeDiff(before, draft);
      return draft;
    },
    async update(mutator) {
      const before = await readRows();
      const draft = structuredClone(before);
      const result = await mutator(draft);
      await writeDiff(before, draft);
      return result;
    },
  };
}

/**
 * File + passage storage backed by Supabase Storage and `material_passages`.
 * Implements the same six functions the modular store expects.
 */
export function createSupabaseBlobs({ client }) {
  const objectPath = (materialId, ext) => `${materialId}${String(ext || '.bin').toLowerCase()}`;
  const figureExt = (mimeType) => (mimeType === 'image/jpeg' ? '.jpg' : '.png');
  const figureFolder = (materialId) => `${materialId}/figures`;
  const figurePath = (materialId, figureId, mimeType) => `${figureFolder(materialId)}/${figureId}${figureExt(mimeType)}`;

  return {
    async savePassages(materialId, passages) {
      await client.deleteRows('material_passages', { material_id: materialId });
      const rows = (passages ?? []).map((passage, position) => ({ material_id: materialId, position, data: passage }));
      // Chunked so a large document cannot exceed a single request body limit.
      for (let i = 0; i < rows.length; i += 200) {
        await client.upsertRows('material_passages', rows.slice(i, i + 200), 'material_id,position');
      }
    },
    /**
     * Upsert only the rows that gained a vector. Unlike savePassages this does
     * not delete the set first, so a backfill cannot open an empty window or
     * lose text if the request fails halfway.
     */
    async savePassageVectors(materialId, entries) {
      const rows = (entries ?? []).map((entry) => ({
        material_id: materialId,
        position: entry.position,
        data: entry.passage,
      }));
      for (let i = 0; i < rows.length; i += 200) {
        await client.upsertRows('material_passages', rows.slice(i, i + 200), 'material_id,position');
      }
    },
    async readPassages(materialId) {
      try {
        const rows = await client.selectAll('material_passages', {
          filters: { material_id: materialId },
          order: 'position.asc',
        });
        return rows.map((row) => row.data ?? {});
      } catch {
        return [];
      }
    },
    async deletePassages(materialId) {
      await client.deleteRows('material_passages', { material_id: materialId }).catch(() => {});
    },
    async saveRaw(materialId, ext, buffer) {
      await client.uploadObject(objectPath(materialId, ext), buffer);
      return objectPath(materialId, ext);
    },
    async readRaw(materialId, ext) {
      return client.downloadObject(objectPath(materialId, ext));
    },
    async deleteRaw(materialId, ext) {
      await client.removeObject(objectPath(materialId, ext));
    },
    // Figure crops: durable object storage, never the local disk.
    async saveFigure(materialId, figureId, buffer, mimeType) {
      const path = figurePath(materialId, figureId, mimeType);
      await client.uploadObject(path, buffer, mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png');
      return path;
    },
    async readFigure(materialId, figureId, mimeType) {
      return client.downloadObject(figurePath(materialId, figureId, mimeType));
    },
    async deleteFigure(materialId, figureId) {
      for (const ext of ['.png', '.jpg']) {
        await client.removeObject(`${figureFolder(materialId)}/${figureId}${ext}`);
      }
    },
    async deleteFiguresForMaterial(materialId) {
      const names = await client.listObjects(figureFolder(materialId));
      for (const name of names) {
        await client.removeObject(`${figureFolder(materialId)}/${name}`);
      }
    },
  };
}

/** Adapters for `createStore({ adapters })`. */
export function createSupabaseAdapters({ url, serviceRoleKey, logger, fetchImpl, storageBucket }) {
  const client = createSupabaseClient({ url, serviceRoleKey, fetchImpl, storageBucket });
  return {
    client,
    configured: client.configured,
    collections: (name) => createSupabaseCollection({ client, collection: name, logger }),
    blobs: createSupabaseBlobs({ client }),
  };
}

export default createSupabaseAdapters;
