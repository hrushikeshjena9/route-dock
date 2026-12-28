/** Counts requests in a sliding minute. Kept in memory, so the limit applies to each server process. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly windowMs = 60_000) {}

  /** Returns the seconds to wait, or 0 when the request is allowed. */
  take(key: string, limit: number, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil(((recent[0] ?? now) + this.windowMs - now) / 1000));
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if ((v.at(-1) ?? 0) <= now - this.windowMs) this.hits.delete(k);
    return 0;
  }
}
