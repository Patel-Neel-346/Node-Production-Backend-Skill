# Event-Driven Architecture

## When to actually use it
Default to synchronous request/response. Move to event-driven only when one of these is true:
- The work is long-running and the caller shouldn't block on it (video processing, report generation)
- You need to fan out one event to multiple independent consumers (order placed → notify shipping, billing, analytics — each should be decoupled and able to fail/scale independently)
- You need to buffer bursty load so downstream systems aren't overwhelmed (ingest spikes)
- You need to decouple failure domains — if the email service is down, order placement shouldn't fail

If none of these apply, a queue is added complexity with no payoff. Say so if a user proposes Kafka for something that's really just "call two functions."

## Choreography vs. orchestration

- **Choreography**: services react to events independently, no central coordinator (service A emits `OrderPlaced`, services B/C/D each subscribe and act). Simple, decoupled, but hard to see/debug the overall flow — "what happens when an order is placed" is implicit, spread across N codebases.
- **Orchestration**: a central coordinator (or workflow engine) explicitly calls each step and tracks state (saga orchestrator, or a workflow engine like Temporal). Easier to reason about and debug, but the orchestrator becomes a dependency and a potential bottleneck.

Recommendation: choreography for simple fan-out (notifications, analytics — side effects that don't need to be tracked as a unit). Orchestration (sagas) when steps must succeed/fail as a logical transaction across services (e.g. "reserve inventory, charge payment, create shipment" — if payment fails, you must compensate by releasing inventory).

## The outbox pattern (solving the dual-write problem)

The classic bug: you write to the DB, then publish an event — if the process crashes between the two, or the broker call fails, your DB and your event stream disagree forever.

Fix: write the event to an `outbox` table in the **same transaction** as the business data change. A separate poller (or CDC tool like Debezium) reads the outbox table and publishes to Kafka/RabbitMQ, then marks the row published. This guarantees the event is published if and only if the transaction committed — atomicity without distributed transactions.

```sql
BEGIN;
  UPDATE orders SET status = 'placed' WHERE id = $1;
  INSERT INTO outbox (event_type, payload, created_at) VALUES ('OrderPlaced', $2, now());
COMMIT;
-- separate process polls outbox WHERE published_at IS NULL, publishes, marks published
```

## Idempotency (mandatory for every consumer)

Message brokers give **at-least-once** delivery in almost all realistic configurations (exactly-once is either unavailable or has severe tradeoffs). This means every consumer will, eventually, see the same message twice. The consumer must produce the same end state whether it processes a message once or five times.

Pattern: track processed message IDs (e.g. a `processed_events` table or a Redis set with the event ID) and check-before-process. Alternatively, design the operation itself to be naturally idempotent (`UPDATE ... SET status = 'shipped'` is idempotent; `UPDATE ... SET balance = balance + 10` is NOT — use `UPDATE ... SET balance = balance + 10 WHERE last_event_id != $eventId` or a ledger table instead of a mutable balance).

## Dead-letter queues (DLQ)

A message that fails processing repeatedly (bad data, a bug, a permanently-down downstream) should not block the rest of the queue or retry forever. After N retries with backoff, route it to a DLQ for manual inspection/replay, and alert. Never silently drop failed messages.

## Kafka vs. RabbitMQ — when to pick which

| | Kafka | RabbitMQ |
|---|---|---|
| Model | Distributed log, consumers track their own offset, messages retained (replayable) | Traditional message broker, messages removed once acked |
| Best for | High-throughput event streaming, event sourcing, multiple consumers needing the full history, analytics pipelines | Task queues, RPC-style patterns, complex routing (exchanges/topics), lower operational overhead |
| Replay | Yes — consumers can rewind and reprocess | No — once consumed/acked, it's gone (unless you build your own retention) |
| Ordering | Guaranteed per-partition | Guaranteed per-queue (with caveats on multiple consumers) |
| Ops complexity | Higher (ZooKeeper/KRaft, partition management) | Lower, easier to run for smaller teams |

Rule of thumb: Kafka when you need a durable, replayable event log or very high throughput; RabbitMQ when you need flexible routing and simpler task-queue semantics and don't need replay.
