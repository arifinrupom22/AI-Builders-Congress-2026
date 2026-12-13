-- ============================================================================
-- LearnSphere AI - 0002: covering index for the store's hot list query
-- ----------------------------------------------------------------------------
-- The store reads one collection for one owner, newest first:
--   where collection = $1 and owner_id = $2 order by updated_at desc
-- 0001 has separate (collection, owner_id) and (collection, updated_at) indexes,
-- so Postgres still sorts the result. This composite index serves the filter and
-- the order in one pass. It is additive and safe to re-run: it creates no table,
-- changes no row and drops nothing.
--
-- Apply after 0001:
--   supabase db push   (or paste into the SQL editor)
-- ============================================================================

create index if not exists records_collection_owner_updated_idx
  on public.records (collection, owner_id, updated_at desc);
