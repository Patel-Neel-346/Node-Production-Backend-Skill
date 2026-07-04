import { Kafka, Partitioners, type Producer } from 'kafkajs';
// NOTE: verify current kafkajs API/version before relying on this against a live cluster —
// client library APIs shift; this reflects a stable, common pattern.

const kafka = new Kafka({
  clientId: 'orders-service',
  brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
  retry: { retries: 5, initialRetryTime: 300 },
});

let producer: Producer | null = null;

export async function getProducer(): Promise<Producer> {
  if (producer) return producer;
  producer = kafka.producer({
    createPartitioner: Partitioners.DefaultPartitioner,
    idempotent: true, // enables broker-side dedup on retries at the transport level
  });
  await producer.connect();
  return producer;
}

/**
 * Publish an event. Uses the outbox pattern's "publish step" contract:
 * caller is responsible for having already durably recorded intent to publish
 * (e.g. an outbox table row) before calling this, if exactly-once business
 * semantics are required. See references/event-driven-architecture.md.
 */
export async function publishEvent(params: {
  topic: string;
  key: string; // partition key — same key = same partition = ordering preserved for that key
  event: Record<string, unknown>;
}): Promise<void> {
  const p = await getProducer();
  try {
    await p.send({
      topic: params.topic,
      messages: [
        {
          key: params.key,
          value: JSON.stringify({
            ...params.event,
            eventId: params.event.eventId ?? crypto.randomUUID(),
            publishedAt: new Date().toISOString(),
          }),
        },
      ],
    });
  } catch (err) {
    // Publish failures should be retried by the caller's outbox poller, not swallowed here.
    console.error(`Failed to publish to ${params.topic}`, err);
    throw err;
  }
}

export async function shutdownProducer(): Promise<void> {
  await producer?.disconnect();
}
