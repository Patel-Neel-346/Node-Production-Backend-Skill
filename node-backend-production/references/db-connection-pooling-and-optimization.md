# Connection Pooling, Indexing & Query Optimization

Bundled boilerplate: `scripts/db/pool.ts` (Postgres via `pg`, the most common Node/TS pairing — adapt for MySQL/other if needed, same principles apply).

## Connection pooling

Every request should never open its own raw DB connection — connections are expensive to establish (TCP + auth handshake) and the DB has a hard limit on concurrent connections. Use a pool, sized deliberately, not left at library defaults without thought.

**Sizing the pool**: a common mistake is setting the pool size far too high, assuming "more connections = more throughput." In practice, a pool larger than the DB can efficiently handle causes contention on the DB side (CPU/lock contention) and can perform *worse* than a smaller pool. Rule of thumb starting point: `pool size ≈ number_of_cores * 2 + effective_spindle_count` on the DB side, then load-test and adjust — don't guess a large number. For serverless/many-instance deployments, consider a connection pooler (PgBouncer) in front of Postgres, since each instance holding its own pool multiplies total connections fast.

**Pool exhaustion** is a top cause of "random timeouts under load." Symptoms: requests hang waiting for a connection, then time out, even though the DB itself isn't overloaded. Causes: pool too small for actual concurrency, or connections being held too long (a slow query, or — very commonly — a connection acquired but never released due to a missing `.release()` in a finally block, or an error path that skips cleanup).

**Always release/return connections in a `finally` block**, not just after the success path — see `scripts/db/pool.ts`.

## Indexing

- Index columns used in `WHERE`, `JOIN`, and `ORDER BY` clauses. An index that's never used in a query condition does nothing but slow writes and take space.
- **Composite indexes**: column order matters. An index on `(a, b)` serves queries filtering on `a` alone or `a AND b`, but not on `b` alone. Order columns by (1) equality filters before range filters, (2) higher selectivity generally first, but always verify against actual query patterns, not just this heuristic.
- Over-indexing has a real cost: every index slows down `INSERT`/`UPDATE`/`DELETE` (each index must be maintained) and takes storage. Don't add an index "just in case" — add it because a real, identified query needs it.
- Use `EXPLAIN ANALYZE` (Postgres) to verify an index is actually being used and check for sequential scans on large tables where an index scan should occur.

## The N+1 query problem

The single most common backend performance bug. Symptom: a loop that queries the DB once per iteration (e.g., fetch a list of orders, then for each order query its line items separately) — 1 query becomes N+1 queries.

Fix: batch the related fetch into a single query — `WHERE order_id IN (...)` — or use a proper join, or (if using an ORM) explicit eager loading (`include`/`with`/`joinRelated` depending on the ORM) instead of lazy per-item access. When reviewing code, any DB call inside a `.map()`/`.forEach()`/`for` loop over query results is an immediate red flag worth calling out.

## Query optimization checklist (in order of what to check first)

1. Is there a missing index on a filtered/joined/sorted column? (`EXPLAIN ANALYZE` first)
2. Is this an N+1 pattern?
3. Is the query selecting more than it needs (`SELECT *` fetching unused columns, especially large text/blob columns)?
4. Is pagination implemented correctly? (`OFFSET` on large tables gets slower as offset grows — prefer keyset/cursor pagination — `WHERE id > $lastId ORDER BY id LIMIT n` — for large datasets.)
5. Would caching (see redis-caching.md) reduce load for genuinely hot, read-heavy queries — only after the query itself is optimized, since caching a bad query just hides the problem at small scale.
6. Only after the above: consider denormalization, read replicas, or sharding — these are real levers but much higher cost/complexity, and premature at most scales.

## Transactions

Wrap multi-statement writes that must succeed/fail together in a transaction (`BEGIN`/`COMMIT`/`ROLLBACK`). Keep transactions short — a long-running transaction holds locks and can block other queries; don't do slow I/O (external API calls, heavy computation) inside a transaction.
