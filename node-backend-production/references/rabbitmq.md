# RabbitMQ in Node.js/TypeScript

Bundled boilerplate: `scripts/rabbitmq/publisher.ts`, `scripts/rabbitmq/consumer.ts`. Search for the current version/API of the client library (amqplib is the long-standing standard) if the user's task depends on version-specific behavior.

## Core concepts

- **Exchange** routes messages to queues based on routing rules. **Queue** holds messages for consumers. Producers never publish directly to a queue — always to an exchange (even the "default" exchange is still an exchange).
- Exchange types:
  - `direct` — routes by exact routing key match. Good for simple point-to-point task distribution.
  - `topic` — routes by pattern match on routing key (`order.*.created`). Good for flexible pub/sub with hierarchical event types.
  - `fanout` — broadcasts to all bound queues, ignoring routing key. Good for "notify everyone" scenarios.
  - `headers` — routes by message header match rather than routing key. Rarely needed; prefer topic exchanges unless headers are truly the natural discriminator.

## Acknowledgments

- Default to **manual ack** (`noAck: false`) rather than auto-ack. Auto-ack means a message is considered delivered the instant it's sent to the consumer — if the consumer crashes mid-processing, the message is gone. Manual ack means you explicitly `channel.ack(msg)` only after successful processing, and RabbitMQ redelivers if the consumer disconnects without acking.
- `nack` with `requeue: false` (send to DLQ) on unrecoverable errors — don't requeue a message that will just fail the same way forever.

## Dead-letter exchanges (DLX)

Configure a dead-letter-exchange on your main queue so that nacked/expired/rejected messages automatically route to a DLQ instead of disappearing. This is the RabbitMQ-native way to implement the DLQ pattern from `references/event-driven-architecture.md`.

```
main-queue --(x-dead-letter-exchange)--> dlx-exchange --> dlq-queue
```

## Prefetch (backpressure)

Set `channel.prefetch(n)` to limit how many unacked messages a consumer can hold at once. Without this, RabbitMQ will push all available messages to a fast-connecting consumer, potentially overwhelming it. Tune `n` based on how long each message takes to process and how much concurrent work the consumer can safely handle.

## Idempotency

Same requirement as Kafka — RabbitMQ redelivery (on nack, or consumer disconnect before ack) means at-least-once delivery, not exactly-once. See `references/event-driven-architecture.md` for the pattern (dedup table/set keyed on a message ID you put in the message payload — RabbitMQ doesn't give you a Kafka-style offset to use as a natural key).

## Publisher confirms

Enable publisher confirms (`channel.confirmSelect()` in confirm-channel mode) so the publisher knows the broker actually received and routed the message, rather than firing and forgetting. Without this, a broker-side failure after the TCP write succeeds can silently lose the message.

## Common mistakes to flag when reviewing RabbitMQ code

- Auto-ack in production code — near-guaranteed message loss on crash.
- No DLX configured — failed messages vanish with no trace.
- No prefetch limit — consumer gets flooded and OOMs or falls over under load.
- Publishing without confirms and assuming delivery succeeded.
- Declaring queues/exchanges with mismatched durability flags between publisher and consumer (causes a channel-level error, not a graceful failure).
