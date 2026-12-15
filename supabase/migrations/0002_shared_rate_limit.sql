-- Shared fixed-window rate limiting for multi-instance deployments.
-- Additive only: does not alter existing tables, policies or grants.
-- Run this migration before enabling a Supabase-backed deployment on more than
-- one instance. The app falls back to in-memory limits if the function is
-- missing, and logs that fallback once.

create table if not exists public.rate_limit_windows (
  bucket text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (bucket, window_start)
);

alter table public.rate_limit_windows enable row level security;
revoke all on table public.rate_limit_windows from public, anon, authenticated;
grant select, insert, update, delete on table public.rate_limit_windows to service_role;

create or replace function public.consume_rate_limit(
  p_bucket text,
  p_window_ms integer,
  p_max integer
)
returns table (count integer, reset_at bigint, allowed boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  if p_bucket is null or length(p_bucket) = 0 or p_window_ms < 1 then
    raise exception 'invalid rate-limit arguments';
  end if;

  -- Align windows to the fixed boundary, using the database clock so all
  -- instances share one timeline.
  v_window := to_timestamp(floor(extract(epoch from clock_timestamp()) * 1000 / p_window_ms) * p_window_ms / 1000);

  insert into public.rate_limit_windows (bucket, window_start, count)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start)
  do update set count = public.rate_limit_windows.count + 1
  returning public.rate_limit_windows.count, public.rate_limit_windows.window_start
    into v_count, v_window;

  -- Opportunistic cleanup keeps the table small; one day is far beyond any
  -- configured rate-limit window.
  delete from public.rate_limit_windows
  where window_start < clock_timestamp() - interval '1 day';

  return query
    select v_count, (extract(epoch from v_window) * 1000 + p_window_ms)::bigint,
           (v_count <= greatest(1, p_max));
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
