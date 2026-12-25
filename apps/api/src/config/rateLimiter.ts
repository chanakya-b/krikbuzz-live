import type { Redis } from 'ioredis';
import { logger } from './logger';

export interface RateLimiter {
  /** Records the hit if allowed. Refused hits do not extend the window. */
  hit(key: string): Promise<{ allowed: boolean; retryAfterMs: number }>;
}

export class MemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number, private now = Date.now) {
    setInterval(() => this.sweep(), Math.max(windowMs, 30_000)).unref();
  }
  async hit(key: string) {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    this.hits.set(key, recent);
    if (recent.length >= this.limit) return { allowed: false, retryAfterMs: recent[0]! + this.windowMs - now };
    recent.push(now);
    return { allowed: true, retryAfterMs: 0 };
  }
  private sweep() {
    const cutoff = this.now() - this.windowMs;
    for (const [k, v] of this.hits) if ((v.at(-1) ?? 0) <= cutoff) this.hits.delete(k);
  }
}

const SCRIPT = `
local t = redis.call('TIME'); local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
  return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2] + ARGV[2] - now
end
redis.call('ZADD', KEYS[1], now, now .. ':' .. t[2] .. ':' .. ARGV[3]); redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 0`;

/** Shares the window between instances; degrades to a per-instance window if Redis fails. */
export class RedisRateLimiter implements RateLimiter {
  private fallback: MemoryRateLimiter;
  constructor(private redis: Redis, private name: string, private limit: number, private windowMs: number) {
    this.fallback = new MemoryRateLimiter(limit, windowMs);
  }
  async hit(key: string) {
    try {
      const wait = Number(await this.redis.eval(SCRIPT, 1, `rl:${this.name}:${key}`, this.limit, this.windowMs, Math.random()));
      return { allowed: wait <= 0, retryAfterMs: Math.max(0, wait) };
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Redis rate limiter unavailable, using local window');
      return this.fallback.hit(key);
    }
  }
}
