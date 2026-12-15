-- Atomic multi-instance job claim for the database-backed job queue.
-- Additive only: adds one function; does not alter tables, policies or grants.
-- Run after 0001_init.sql. The app falls back to its collection update when
-- this function is missing and logs that fallback once.

create or replace function public.claim_next_job(
  p_worker_id text,
  p_stale_ms integer default 600000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.records%rowtype;
  v_job jsonb;
  v_now timestamptz := now();
  v_stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_stale interval := make_interval(secs => greatest(0, coalesce(p_stale_ms, 600000)) / 1000.0);
begin
  if p_worker_id is null or length(p_worker_id) = 0 then
    raise exception 'invalid worker id';
  end if;

  -- A running job whose worker has been silent longer than p_stale_ms goes
  -- back to the queue, so a crashed instance cannot strand work forever.
  update public.records r
     set data = jsonb_set(
                  jsonb_set(coalesce(r.data, '{}'::jsonb), '{status}', '"queued"', true),
                  '{error}', '"worker_timeout"', true
                ) || jsonb_build_object('updatedAt', v_stamp),
         updated_at = v_now
   where r.collection = 'jobs'
     and r.data ->> 'status' = 'running'
     and coalesce(
           (r.data ->> 'updatedAt')::timestamptz,
           (r.data ->> 'startedAt')::timestamptz,
           (r.data ->> 'createdAt')::timestamptz,
           to_timestamp(0)
         ) <= v_now - v_stale;

  -- Lock one queued row and skip rows another instance is claiming.
  select * into v_row
    from public.records r
   where r.collection = 'jobs'
     and r.data ->> 'status' = 'queued'
   order by (r.data ->> 'createdAt') asc nulls last, r.id asc
   for update skip locked
   limit 1;

  if not found then
    return null;
  end if;

  v_job := coalesce(v_row.data, '{}'::jsonb) || jsonb_build_object(
    'status', 'running',
    'attempts', coalesce((v_row.data ->> 'attempts')::integer, 0) + 1,
    'workerId', p_worker_id,
    'startedAt', v_stamp,
    'updatedAt', v_stamp
  );

  update public.records
     set data = v_job,
         updated_at = v_now
   where collection = 'jobs'
     and id = v_row.id;

  return v_job;
end;
$$;

revoke all on function public.claim_next_job(text, integer) from public, anon, authenticated;
grant execute on function public.claim_next_job(text, integer) to service_role;
