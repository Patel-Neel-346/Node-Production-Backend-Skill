# Kafka in Node.js/TypeScript

Bundled boilerplate: `scripts/kafka/producer.ts`, `scripts/kafka/consumer.ts`. Search for the current major version/API of the client library (kafkajs or confluent-kafka-js) before writing code against it — the API has shifted across versions and this is exactly the kind of fast-moving detail this skill doesn't hardcode.

## Topic & partition design

- **Partition key choice determines ordering.** Messages with the same key always go to the same partition, so ordering is only guaranteed within a key. Pick a key that matches your ordering requirement (e.g. partition by `userId` if per-user event order matters; don't partition by something high-cardinality-random if you need any ordering guarantee at all).
- More partitions = more parallelism (one consumer per partition max within a consumer group) but also more overhead and slower rebalances. Don't over-provision partitions "just in case" — right-size to expected consumer parallelism.
- Topic naming convention: `domain.entity.event` (e.g. `orders.order.placed`) — makes topics self-documenting and greppable.

## Consumer groups

- Consumers in the same group split partitions between them (each partition consumed by exactly one member of the group at a time) — this is how you scale consumption horizontally.
- Consumers in *different* groups each get their own full copy of the stream — this is how multiple independent services (billing, shipping, analytics) each consume the same topic independently.
- Rebalances (when a consumer joins/leaves the group) pause consumption briefly — design consumers to shut down gracefully (finish current message, commit offset, leave group cleanly) rather than being killed mid-process, or you'll get duplicate processing on every deploy.

## Offset management

- Prefer manual offset commits over auto-commit for anything where correctness matters. Auto-commit can commit an offset for a message that's still being processed (crash after commit, before finishing = message lost) or commit too late (crash after processing, before commit = message reprocessed — this is fine since you're idempotent, see event-driven-architecture.md).
- Commit **after** successful processing, not before.

## Error handling in consumers

- A poison message (one that always throws) must not block the partition forever. Wrap processing in try/catch; on failure, retry with backoff a bounded number of times, then publish to a DLQ topic and commit the offset anyway (so the partition keeps moving) while alerting.
- Don't let one message's failure crash the whole consumer process unless it's truly unrecoverable (e.g. broker connection lost, not "this one message has bad data").

## Idempotency

Every consumer must be idempotent — see `references/event-driven-architecture.md`. In Kafka specifically, use a combination of `topic + partition + offset` (or a business-level event ID in the payload) as your dedup key.

## Common mistakes to flag when reviewing Kafka code

- Auto-commit enabled with no idempotency handling → guaranteed eventual duplicate processing with no safety net.
- Partition key that doesn't match the actual ordering requirement.
- No DLQ / infinite retry loop on a poison message, blocking the whole partition.
- Consumer doing heavy synchronous work per message with no backpressure awareness, causing consumer lag to grow unbounded — batch or parallelize with a bounded concurrency limit instead.
- Producer not handling `ETIMEDOUT`/broker-unavailable errors — silently dropping messages instead of retrying or failing loud.
