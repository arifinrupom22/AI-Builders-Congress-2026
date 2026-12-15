-- ============================================================================
-- LearnSphere AI - production read-only security checks
-- ----------------------------------------------------------------------------
-- Run these statements in the Supabase SQL editor (or psql) against the
-- production project. They are ALL read-only: SELECT only, no INSERT/UPDATE/
-- DELETE/ALTER/GRANT/REVOKE. They do not print user text, emails or document
-- content; only counts and catalog metadata.
--
-- Expected results are listed beside each check. Any mismatch is a finding to
-- review before launch; do not change grants or policies without approval.
-- ============================================================================

-- 1. Row Level Security must be enabled on both application tables.
--    Expected: records = true, material_passages = true.
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('records', 'material_passages')
order by c.relname;

-- 2. Policies on the application tables.
--    Expected: no permissive policy for anon/authenticated on records; on
--    material_passages only a deny-all policy (qual = false, with_check = false).
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('records', 'material_passages')
order by tablename, policyname;

-- 3. Table privileges for client roles.
--    Expected: zero rows for anon/authenticated on records, material_passages
--    and profiles. (The service_role key is server-only and is never shipped
--    to the browser.)
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('records', 'material_passages', 'profiles')
  and grantee in ('anon', 'authenticated')
order by table_name, grantee, privilege_type;

-- 4. Service-role privileges.
--    Expected: service_role has SELECT/INSERT/UPDATE/DELETE on records and
--    material_passages, and SELECT only on profiles.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('records', 'material_passages', 'profiles')
  and grantee = 'service_role'
order by table_name, privilege_type;

-- 5. The profiles view must not run as its owner (security_invoker = true),
--    or a caller with access could bypass RLS on records.
--    Expected: security_invoker = true (or 'on' / true depending on version).
select c.relname as view_name,
       coalesce(c.reloptions::text, '') as reloptions
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'profiles';

-- 6. Storage bucket for uploaded originals.
--    Expected: public = false. file_size_limit is lower than the app upload
--    cap when it is 20971520 (20 MB): the deployed app then caps uploads at the
--    bucket limit and reports uploadLimitedByStorage until the bucket is raised
--    (requires approval; see docs/DEPLOYMENT-CHECKLIST.md).
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'materials';

-- 7. Storage policies on objects for the materials bucket.
--    Expected: only a deny-only policy for client roles; no policy that grants
--    public/client reads. Service role bypasses RLS and is server-only.
select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and (qual ilike '%materials%' or with_check ilike '%materials%'
       or policyname ilike '%material%');

-- 8. Aggregate data inventory (no row content).
--    Expected: every collection has at least its expected rows; owner_id is
--    null only for account-level collections (users, auth-sessions,
--    password-resets). material_passages rows should have a matching material
--    record owned by the same account (orphan_passages = 0).
select collection,
       count(*) as rows,
       count(owner_id) as owned_rows,
       count(*) - count(owner_id) as unowned_rows
from public.records
group by collection
order by collection;

select count(*) as orphan_passages
from public.material_passages p
left join public.records r
  on r.collection = 'materials'
 and r.data ->> 'id' = p.material_id
where r.id is null;

-- 9. Index presence for the hot queries.
--    Expected: records_collection_owner_updated_idx and
--    records_collection_owner_idx exist.
select indexname
from pg_indexes
where schemaname = 'public'
  and tablename = 'records'
order by indexname;

-- 10. Shared rate limiter (migration 0002).
--    Expected: rate_limit_windows has RLS enabled, no policies, and no grants
--    to anon/authenticated. (Any row here is a finding.)
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'rate_limit_windows';

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'rate_limit_windows'
  and grantee in ('anon', 'authenticated')
order by grantee, privilege_type;

select policyname, roles, cmd
from pg_policies
where schemaname = 'public' and tablename = 'rate_limit_windows'
order by policyname;

-- 11. RPC functions for shared state (migrations 0002 and 0003).
--    Expected: both functions exist, are SECURITY DEFINER with a fixed
--    search_path of public, and only service_role can execute them.
select p.proname,
       p.prosecdef as security_definer,
       p.proconfig as function_config,
       pg_get_function_identity_arguments(p.oid) as arguments
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('consume_rate_limit', 'claim_next_job')
order by p.proname;

select p.proname as function_name, r.rolname as grantee, has_function_privilege(r.oid, p.oid, 'execute') as can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join (select rolname, oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role')) r
where n.nspname = 'public'
  and p.proname in ('consume_rate_limit', 'claim_next_job')
order by p.proname, r.rolname;

-- 12. Background job rows in the shared collection.
--    Expected: a small number of recent rows; no secrets or document text.
select count(*) as jobs_total,
       count(*) filter (where data ->> 'status' = 'queued') as jobs_queued,
       count(*) filter (where data ->> 'status' = 'running') as jobs_running,
       count(*) filter (where data ->> 'status' = 'failed') as jobs_failed
from public.records
where collection = 'jobs';
