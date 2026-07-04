# Redis Caching

Bundled boilerplate: `scripts/redis/cacheClient.ts`. Search for the current recommended client (ioredis is the long-standing standard for feature completeness/cluster support) and version if the task depends on specifics.

## The hard part is invalidation, not caching

Never write cache-set code without also specifying: (1) TTL, and (2) what invalidates it early if the underlying data changes before TTL expires. A cache with no invalidation story is a bug waiting to serve stale data.

## Caching patterns

- **Cache-aside (lazy loading)** — most common. On read: check cache → miss → read DB → write to cache → return. On write: update DB, then invalidate (don't update) the cache key, letting the next read repopulate it. Simple, resilient to cache failures (falls through to DB).
- **Write-through** — write to cache and DB together (usually via the same code path). Cache is always warm and consistent, but adds latency to every write and cache failures can block writes if not handled carefully.
- **Write-behind** — write to cache, asynchronously flush to DB. Fast writes, but risk of data loss if the cache fails before flush. Rarely appropriate outside specialized high-throughput scenarios.

Default recommendation: cache-aside unless there's a specific reason otherwise.

## Invalidation strategies

- **TTL-based** — simplest, always set one. Good default for data where brief staleness (seconds to minutes) is acceptable.
- **Explicit invalidation on write** — when the write path is known and controllable, delete/update the cache key right after the DB write, in the same request. More precise, but only works if all write paths go through code that remembers to invalidate — a common source of bugs when there are multiple write paths (e.g., a background job that updates the DB directly).
- **Versioned keys** — instead of invalidating, include a version in the key (`user:123:v4`) and bump the version on write. Old cached versions simply age out via TTL/LRU eviction without needing an explicit delete. Useful when explicit invalidation is hard to guarantee across all write paths.

## Cache stampede protection

When a hot key expires, many concurrent requests can all miss the cache simultaneously and hammer the DB at once. Mitigate with:
- A short-lived lock (`SET key value NX PX <ms>`) so only one request recomputes while others wait or serve slightly-stale data.
- Jittered TTLs (add random variance to expiry) so many keys set at the same time don't all expire at the same instant.

## Rate limiting with Redis

Standard pattern: sliding window or token bucket, implemented with `INCR` + `EXPIRE` (simple fixed-window) or a sorted set of timestamps (accurate sliding window). Fixed-window `INCR`+`EXPIRE` is simpler and fine for most cases; sliding-window sorted sets are worth it when you need to prevent burst-at-window-boundary abuse.

```
INCR rate:{userId}:{windowStart}
EXPIRE rate:{userId}:{windowStart} <windowSeconds> NX
-- if count > limit, reject
```

## Sessions

Redis is a common session store for horizontally-scaled apps (so any instance can serve any user, unlike in-memory sessions). Use `connect-redis` (or equivalent) as the Express session store; set a reasonable TTL matching your session policy, and make sure session data is small — Redis is fast but not free, and large session blobs add up.

## Common mistakes to flag

- No TTL on cached keys ("just cache it forever") → unbounded memory growth and permanently stale data risk.
- Caching before validating the data is even worth caching (low-read, high-write data gains nothing and adds invalidation risk).
- No stampede protection on genuinely hot keys — visible as DB load spikes exactly at TTL boundaries.
- Storing large objects in a single key instead of using appropriate Redis data structures (hashes for objects, sorted sets for leaderboards, etc.) — using Redis purely as a dumb string store when its native structures fit better.
