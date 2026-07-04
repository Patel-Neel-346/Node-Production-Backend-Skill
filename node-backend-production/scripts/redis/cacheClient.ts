import Redis from 'ioredis';
import { env } from '../config/env';
// NOTE: verify current ioredis version/API before use.

// REDIS_URL is already validated at boot (scripts/config/env.ts) rather than
// read raw from process.env here.
const redis = new Redis(env.REDIS_URL);

const DEFAULT_TTL_SECONDS = 300;

/** Adds +/-10% random jitter to a TTL so mass-set keys don't all expire at once (stampede prevention). */
function jitteredTtl(ttlSeconds: number): number {
  const jitter = ttlSeconds * 0.1;
  return Math.round(ttlSeconds + (Math.random() * 2 - 1) * jitter);
}

/**
 * Cache-aside pattern: check cache, on miss call the loader, populate cache,
 * return. Includes a short-lived lock so a hot key expiring under concurrent
 * load doesn't cause a stampede of simultaneous DB hits (thundering herd).
 */
// Compare-and-delete: only removes the lock if it still holds OUR token.
// Prevents this request from deleting a lock that a different process
// acquired after ours expired (the classic distributed-lock unlock bug).
const RELEASE_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

export async function getOrSetCache<T>(
  key: string,
  loader: () => Promise<T>,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<T> {
  const cached = await redis.get(key);
  if (cached !== null) {
    return JSON.parse(cached) as T;
  }

  const lockKey = `lock:${key}`;
  const lockToken = crypto.randomUUID();
  const gotLock = await redis.set(lockKey, lockToken, 'PX', 5000, 'NX');

  if (!gotLock) {
    // Someone else is already recomputing this key — brief wait then retry once.
    await new Promise((r) => setTimeout(r, 100));
    const retryCached = await redis.get(key);
    if (retryCached !== null) return JSON.parse(retryCached) as T;
    // Still missing — compute WITHOUT taking the lock or releasing anyone
    // else's. This request simply doesn't participate in lock bookkeeping
    // it never won; deleting a key here would risk deleting a lock some
    // other, still-in-flight request currently owns.
    return loader();
  }

  try {
    const value = await loader();
    await redis.set(key, JSON.stringify(value), 'EX', jitteredTtl(ttlSeconds));
    return value;
  } finally {
    // Only deletes if lockKey's value still equals lockToken — safe even if
    // our lock already expired (PX 5000) and was re-acquired by someone else.
    await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockToken);
  }
}

/** Explicit invalidation — call this from the write path right after the DB update. */
export async function invalidateCache(key: string): Promise<void> {
  await redis.del(key);
}

/**
 * Fixed-window rate limiter. Simple and cheap; use a sorted-set sliding
 * window instead if you need to prevent burst-at-window-boundary abuse.
 */
export async function checkRateLimit(params: {
  identifier: string; // e.g. userId or IP
  limit: number;
  windowSeconds: number;
}): Promise<{ allowed: boolean; remaining: number }> {
  const windowStart = Math.floor(Date.now() / 1000 / params.windowSeconds);
  const key = `rate:${params.identifier}:${windowStart}`;

  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, params.windowSeconds);
  }

  return { allowed: count <= params.limit, remaining: Math.max(0, params.limit - count) };
}

export default redis;
