/**
 * Shared fixed-window rate limiter backed by a Supabase PostgreSQL function.
 *
 * Requires `supabase/migrations/0002_shared_rate_limit.sql`. When the function
 * is missing or Supabase is unreachable, `consume` returns null and the caller
 * falls back to its in-memory limiter, so a single instance keeps working while
 * the failure is logged once. The RPC increments the window atomically in one
 * SQL statement, which is what makes the limit shared across instances.
 */
export function createSupabaseRateLimitStore({ url, serviceRoleKey, fetchImpl = globalThis.fetch, logger = null } = {}) {
  if (!url || !serviceRoleKey) return null;
  const base = String(url).trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  let warned = false;

  function warnOnce(message, err) {
    if (warned) return;
    warned = true;
    logger?.warn?.('Shared rate limiter unavailable; falling back to in-memory limits', {
      message,
      error: err?.message ?? null,
      fix: 'Apply supabase/migrations/0002_shared_rate_limit.sql and check SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY.',
    });
  }

  return {
    async consume(bucket, windowMs, max) {
      try {
        const response = await fetchImpl(`${base}/rest/v1/rpc/consume_rate_limit`, {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            p_bucket: bucket,
            p_window_ms: Math.max(1, Math.floor(windowMs)),
            p_max: Math.max(1, Math.floor(max)),
          }),
        });
        const text = await response.text();
        if (!response.ok) {
          warnOnce(`Supabase RPC failed (${response.status})`, new Error(text.slice(0, 200)));
          return null;
        }
        let payload = null;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = null;
        }
        const row = Array.isArray(payload) ? payload[0] : payload;
        const count = Number(row?.count);
        if (!row || !Number.isFinite(count)) {
          warnOnce('Supabase rate-limit RPC returned no count');
          return null;
        }
        const resetAt = Number(row.reset_at);
        return { count, resetAt: Number.isFinite(resetAt) ? resetAt : Date.now() + windowMs };
      } catch (err) {
        warnOnce('Supabase rate-limit request failed', err);
        return null;
      }
    },
  };
}
