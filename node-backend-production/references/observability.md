# Observability: Logging, Tracing, Metrics

A service that's "up" but unobservable is nearly as bad as one that's down — you can't debug an incident, tune performance, or catch regressions before users do. This isn't optional polish on a production backend; it's how you find out the other patterns in this skill (indexing, pooling, idempotency) are actually working once real traffic hits them.

## Structured logging

Use a structured logger (pino or winston — check current recommendation/version if it matters for the task) that emits JSON, not a logger that prints formatted strings. JSON logs are queryable in aggregation tools (Datadog, CloudWatch Insights, ELK); formatted strings require regex-parsing to get the same value.

Every log line in a request's lifecycle should include the same **request ID** so they can be grouped in a log viewer. Every log line in an event's lifecycle (consumer processing) should include the **event ID**. Never log secrets, tokens, full card numbers, or raw PII — scrub or redact before logging, not after.

```ts
logger.info({ requestId, userId, action: 'order.create', durationMs }, 'Order created');
```//not `console.log('Order created for user ' + userId)`

## Correlation / trace propagation

A request ID generated at the edge (see `scripts/express/server.ts`) is only useful if it survives the whole journey:
- **Outbound HTTP calls to other services**: forward it as a header (`x-request-id` or `traceparent` if using W3C Trace Context / OpenTelemetry).
- **Published events (Kafka/RabbitMQ)**: include it in the message payload or headers, so a consumer's logs can be joined back to the request that triggered the event. Without this, "why did this order get created" becomes an unanswerable question once it crosses a queue boundary.
- **Database query logging** (when enabled): tag slow-query logs with the request ID too, if your DB driver/APM supports it.

For anything beyond a single service, prefer adopting OpenTelemetry (W3C Trace Context propagation, auto-instrumentation for Express/pg/ioredis/kafkajs) over hand-rolling correlation IDs — it gives you distributed traces (a single view spanning multiple services) rather than just grep-able IDs. Search for current OpenTelemetry Node.js SDK setup since the instrumentation package APIs change.

## Metrics

At minimum, expose (Prometheus format is the de facto standard, scraped via `/metrics`):
- **Request rate, error rate, and duration (RED metrics)** per route — this is what tells you a deploy regressed latency or error rate before users complain.
- **Queue/consumer lag** (Kafka consumer lag, RabbitMQ queue depth) — a growing lag means consumers can't keep up with producers; this is often the first sign of trouble in an event-driven system, well before anything "errors."
- **DB pool saturation** (active vs idle vs waiting connections) — catches pool exhaustion (see db-connection-pooling-and-optimization.md) before it manifests as user-facing timeouts.
- **Cache hit rate** — a caching layer with a low hit rate is either not warmed, has too short a TTL, or was added for data that doesn't benefit from caching; the metric is how you'd actually know.

## Alerting

Alert on symptoms that matter to users (error rate spike, p99 latency spike, consumer lag growing unbounded), not on every possible internal event. Route unknown/non-operational errors (see error-handling.md's `isOperational` flag) to alerting automatically — a bug should page someone; an expected 404 should not.

## What to check first when something's "slow" or "broken" in production

1. RED metrics on the affected route/consumer — is it actually elevated, or is this one anecdotal report?
2. Recent deploys — did this start right after a release?
3. DB pool saturation and slow query logs — see db-connection-pooling-and-optimization.md's checklist.
4. Consumer lag, if event-driven — is a downstream consumer falling behind?
5. Only then: dig into logs for the specific request/event ID once you know where to look.
