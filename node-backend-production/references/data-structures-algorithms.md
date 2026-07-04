# Data Structures & Algorithms in Backend Code

These aren't academic exercises here — they show up as real design decisions inside backend services. The goal is picking the right structure for the access pattern, not implementing algorithms from scratch when a library/native structure already does it.

## Common backend scenarios and the right structure

| Scenario | Structure | Why |
|---|---|---|
| In-memory cache with a size limit | LRU cache (`Map` + manual eviction, or a library like `lru-cache`) | O(1) get/set, evicts least-recently-used when full — matches real cache access patterns (recently used data tends to be reused) |
| Rate limiter | Sliding window via sorted set (Redis `ZSET`) or fixed window via counter+TTL | See redis-caching.md — tradeoff between accuracy and simplicity |
| Deduplicating a large ID set (has this event been seen?) | `Set`/Redis `SET`, or a Bloom filter if the set is huge and false positives are acceptable | Bloom filter trades a small false-positive rate for massive memory savings when checking "have I seen this?" against millions of items |
| Autocomplete / prefix search | Trie, or delegate to a search engine (Elasticsearch/Postgres trigram index) for anything beyond small in-memory datasets | Trie gives O(k) prefix lookup (k = prefix length) but is rarely worth hand-rolling once data is large — a real search index usually wins in production |
| Job queue with priorities | Priority queue (binary heap) — or just use the broker's native priority support (RabbitMQ priority queues) rather than reimplementing | Don't hand-roll what the broker already gives you |
| Leaderboard / ranked data | Redis `ZSET` (sorted set) | O(log n) insert, O(log n + m) range queries — purpose-built for exactly this |
| Detecting cycles in a dependency graph (e.g. circular service dependencies, task DAGs) | DFS with a visited/in-progress marker set | Standard cycle detection — needed anywhere you're validating a DAG (e.g. workflow/task dependencies before executing) |
| Merging/deduplicating large sorted datasets (e.g. combining paginated results from multiple shards) | Merge step from merge sort (k-way merge) | O(n log k) instead of concatenating and re-sorting O(n log n) |
| Batch processing with a memory ceiling | Streaming/generators instead of loading everything into an array | Avoids O(n) memory blowup on large datasets — process record-by-record or in bounded chunks |

## Complexity awareness in everyday backend code

The most common real-world algorithmic mistake in backend code isn't "wrong algorithm" — it's **accidental quadratic behavior** hiding in plain code:
- `.find()` or `.includes()` inside a `.map()`/`.forEach()` loop over another array → O(n*m). If both arrays can grow, convert one to a `Map`/`Set` first for O(1) lookup, dropping to O(n+m).
- Repeated array `.filter()`/`.concat()` building up a result inside a loop → creates a new array each iteration, O(n²) total. Use a single mutable accumulator (push into one array, or a `Map`) instead.
- String concatenation in a large loop → in most JS engines this is optimized, but building large strings via array `.join()` is still the safer default for very large loops.

When reviewing code for performance, this pattern — nested iteration or per-item lookups against another collection — is worth flagging before reaching for caching or infrastructure changes; it's often the actual root cause and free to fix.

## When NOT to hand-roll a data structure

If a well-maintained library or the database/broker/cache already provides the structure natively (Redis sorted sets, Postgres trigram/GIN indexes, RabbitMQ priority queues, `lru-cache` npm package), use that instead of reimplementing it in application code. Hand-rolled structures are a maintenance burden and a source of subtle bugs (eviction logic, thread-safety-equivalent race conditions under concurrent access) that mature libraries have already solved.
