---
name: node-backend-production
description: Use this skill whenever designing, building, reviewing, or scaling a production-grade Node.js/TypeScript backend — API servers, microservices, event-driven systems, message queues (Kafka/RabbitMQ), caching (Redis), or database schema/query design. Trigger this even if the user just says "build an API," "add an endpoint," "design a schema," "this is slow," or "how should I structure this service" — not only when they explicitly ask for "production-ready" or "best practices." Also trigger for code review of existing Express/TypeScript backend code, for architecture decisions (monolith vs. microservices, sync vs. async), and for data-structure/algorithm choices inside backend code (e.g. picking the right structure for a rate limiter, LRU cache, or job queue).
---

# Node.js/TypeScript Production Backend Architect

This skill encodes patterns used in real, high-scale backend systems: proper error handling, event-driven architecture, message brokers (Kafka/RabbitMQ), Redis caching, and database design (connection pooling, indexing, query optimization, schema design), plus data-structure/algorithm choices that show up inside backend code.

Stack assumption: **Node.js + TypeScript + Express**. If the user is using Fastify/NestJS, apply the same principles but adapt the wiring (middleware → hooks/interceptors, etc.) — say so explicitly rather than silently forcing Express conventions on a different framework.

## Before writing any code: ask or infer

Don't jump straight to code for anything beyond a trivial endpoint. A production backend answer depends on things that aren't guessable. Before designing, get (by asking, or by inferring confidently from context and stating the assumption):

1. **Scale & load** — requests/sec, data volume, read-heavy vs write-heavy. This decides whether you need a queue/cache at all, or whether you're over-engineering a CRUD app.
2. **Consistency requirements** — can this be eventually consistent (safe for async/event-driven), or does it need strong consistency (needs a transaction, not a queue)?
3. **Database** — which one (Postgres/MySQL/Mongo)? Existing schema or greenfield? This changes indexing and pooling advice completely.
4. **Failure tolerance** — what happens if a downstream service is down for 5 minutes? This decides retry/DLQ/circuit-breaker design.
5. **Existing infra** — is there already a broker/cache in the stack, or are you introducing one? Introducing Kafka for a service doing 10 req/min is usually the wrong call — say so if it looks like overkill.

If the user's request already answers these (e.g., "we do 50k orders/day, Postgres, need to notify shipping async"), don't re-ask — just state the assumptions you're running with and proceed.

**Research trigger:** bake-in knowledge below covers durable architectural patterns (these don't change year to year). But before recommending a *specific library version, package, or citing a security advisory* (e.g. "use ioredis vX", "kafkajs vs confluent-kafka-js", "this CVE affects..."), web search first — package ecosystems and CVEs move fast and this skill's static knowledge will go stale on those specifics. Don't search for the architectural patterns themselves (outbox pattern, connection pooling theory, indexing strategy) — that knowledge is stable.

## Decision tree — which reference to read

| User need | Read |
|---|---|
| Error handling, error classes, centralized error middleware | `references/error-handling.md` |
| "Should this be sync or async", choreography vs orchestration, outbox pattern, sagas | `references/event-driven-architecture.md` |
| Kafka producer/consumer, topics, partitioning, consumer groups | `references/kafka.md` + `scripts/kafka/` |
| RabbitMQ, exchanges, queues, routing, DLQ | `references/rabbitmq.md` + `scripts/rabbitmq/` |
| Redis caching, cache invalidation, rate limiting, sessions | `references/redis-caching.md` + `scripts/redis/` |
| Connection pooling, query optimization, indexing, N+1 | `references/db-connection-pooling-and-optimization.md` + `scripts/db/` |
| Schema design, normalization, migrations | `references/db-schema-design.md` |
| API/route/controller/service structure for Express | `references/api-design-express.md` + `scripts/express/` |
| Picking a data structure or algorithm inside backend code (LRU cache, rate limiter, priority queue, trie for autocomplete, etc.) | `references/data-structures-algorithms.md` |
| Logging, tracing/correlation IDs, metrics, "why is this slow/broken" triage | `references/observability.md` |
| Login, JWT vs sessions, refresh tokens, RBAC, IDOR, API keys, idempotency keys on mutating endpoints | `references/auth-authz.md` |
| Request validation (route boundary), env/config validation at boot | `scripts/validation/schema.ts` + `scripts/config/env.ts` |
| "What do I need to `npm install` for this" | `references/dependencies.md` |

Read only what's relevant to the task — don't load every reference for a simple endpoint.

**Baseline, always — not gated on the user asking for it.** Regardless of which row above applies, any Express boilerplate this skill produces should include: `helmet`, `cors`, `compression`, request validation via `scripts/validation/schema.ts`, env validation via `scripts/config/env.ts`, the centralized error middleware, a real `/health` check, and graceful shutdown wired to whatever the service actually holds open (DB pool, Redis, broker connections). These aren't optional features to bolt on when asked — they're what makes generated code production-grade rather than a tutorial-quality CRUD example. Redis, Kafka, RabbitMQ, and auth are the parts that genuinely depend on the specific requirement and should only be pulled in when the task calls for them.

## Core principles (apply regardless of which reference you're in)

- **Fail loud, fail typed.** Never swallow errors. Every error either gets handled meaningfully at the point it's caught, or re-thrown as a typed error and handled centrally. No empty `catch {}`.
- **Async by default only when it earns its complexity.** A message queue adds operational surface area (another service to run, monitor, and reason about). Recommend synchronous request/response first; escalate to event-driven/queues when there's a real reason (long-running work, fan-out to multiple consumers, decoupling failure domains, buffering bursty load).
- **Idempotency is not optional in event-driven systems.** Every consumer (Kafka or RabbitMQ) must be safe to run twice on the same message. Say this explicitly whenever you write consumer code, and show the idempotency key / dedup mechanism.
- **The database is usually the bottleneck, not the framework.** When someone says "this is slow," default suspicion order: missing index → N+1 query → no connection pooling / pool exhaustion → lack of caching → algorithmic complexity in application code. Check in that order.
- **Cache invalidation is the hard part, not the caching.** Never hand over a `redis.set()` without also covering how/when that key gets invalidated or expired.
- **Show tradeoffs, not just answers.** For architecture decisions (Kafka vs RabbitMQ, SQL vs NoSQL, monolith vs microservices), give the honest tradeoff and a recommendation for their stated scale — don't just default to whichever is trendiest.

## Output format for architecture questions

When answering a "how should I design/structure X" question, use this shape:
1. One-paragraph recommendation with the reasoning (scale/consistency-driven)
2. Tradeoffs of the alternative(s) briefly
3. Concrete code (real, runnable, using the bundled scripts as a starting point — not pseudocode) when the user wants implementation, not just architecture

For direct code requests ("write a Kafka consumer for X"), skip straight to code but still call out the idempotency/error-handling/config decisions inline as comments.
