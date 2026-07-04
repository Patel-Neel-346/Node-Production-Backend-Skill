# Dependencies

Install what's relevant to what you're actually using — you don't need the Kafka client if the task doesn't touch Kafka. This list exists so package names/versions aren't guessed mid-task.

## Always (core Express boilerplate — server, errors, validation, config)

```
npm install express helmet cors compression express-rate-limit zod
npm install -D typescript @types/express @types/cors @types/compression
```

Covers: `scripts/express/`, `scripts/errors/`, `scripts/validation/`, `scripts/config/env.ts`.

## Caching, and rate limiting shared across instances (`references/redis-caching.md`)

```
npm install ioredis rate-limit-redis
```

## Database (`references/db-connection-pooling-and-optimization.md`, `db-schema-design.md`)

```
npm install pg
npm install -D @types/pg
```

Swap for `mysql2` / `mongodb` if not on Postgres — the pooling/indexing/query-optimization principles in the reference docs still apply, only the client and exact syntax change.

## Kafka (`references/kafka.md`)

```
npm install kafkajs
```

## RabbitMQ (`references/rabbitmq.md`)

```
npm install amqplib
npm install -D @types/amqplib
```

## Auth (`references/auth-authz.md`)

```
npm install jsonwebtoken argon2
npm install -D @types/jsonwebtoken
```

## Observability (`references/observability.md`)

```
npm install pino pino-http
# Optional, only if adopting distributed tracing across services:
npm install @opentelemetry/api @opentelemetry/sdk-node
```

## A note on versions

The architectural guidance in this skill (pooling theory, indexing strategy, the outbox pattern, idempotency design) is stable and doesn't need re-verification year to year. Specific package APIs — kafkajs, amqplib, ioredis, zod, an ORM — do shift across major versions. The relevant reference docs already flag this inline; search for the current API before writing code against a specific version if it matters for the task at hand.
