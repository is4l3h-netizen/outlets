/** Small in-memory fixed-window limiter (per process). Enough for one web instance; move to Valkey with a second. */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size > 50_000) buckets.clear();
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

/** For failure counters: true while `key` has reached `limit` hits in its window (does not count). */
export function blocked(key: string, limit: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  return !!b && b.resetAt > now && b.count >= limit;
}

/** Records one failure for `key`. */
export function hit(key: string, windowMs: number, now = Date.now()) {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size > 50_000) buckets.clear();
    buckets.set(key, { count: 1, resetAt: now + windowMs });
  } else b.count++;
}

/** Test hook. */
export const resetRateLimits = () => buckets.clear();
