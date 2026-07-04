import { Kafka, type EachMessagePayload } from 'kafkajs';

const kafka = new Kafka({
  clientId: 'orders-service-consumer',
  brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
});

const MAX_RETRIES = 3;
const DLQ_TOPIC_SUFFIX = '.dlq';

/**
 * Idempotency check — swap this stub for a real dedup store (Redis SET or a
 * `processed_events` table keyed on eventId). Every consumer MUST be safe to
 * run twice on the same message (at-least-once delivery). See
 * references/event-driven-architecture.md.
 */
async function alreadyProcessed(eventId: string): Promise<boolean> {
  // return (await redis.get(`processed:${eventId}`)) !== null;
  return false;
}

async function markProcessed(eventId: string): Promise<void> {
  // await redis.set(`processed:${eventId}`, '1', 'EX', 60 * 60 * 24);
}

async function handleMessage(payload: EachMessagePayload): Promise<void> {
  const { topic, message } = payload;
  const raw = message.value?.toString();
  if (!raw) return;

  const event = JSON.parse(raw);

  if (await alreadyProcessed(event.eventId)) {
    return; // duplicate delivery — safe no-op
  }

  // --- actual business logic goes here ---
  // await orderService.handleOrderPlaced(event);

  await markProcessed(event.eventId);
}

export async function startConsumer(groupId: string, topics: string[]): Promise<void> {
  const consumer = kafka.consumer({ groupId });
  await consumer.connect();
  await consumer.subscribe({ topics, fromBeginning: false });

  const producer = kafka.producer();
  await producer.connect();

  await consumer.run({
    // Manual offset management: commit only after successful processing.
    autoCommit: false,
    eachMessage: async (payload) => {
      const { topic, partition, message } = payload;
      let attempt = 0;

      while (attempt < MAX_RETRIES) {
        try {
          await handleMessage(payload);
          await consumer.commitOffsets([
            { topic, partition, offset: (Number(message.offset) + 1).toString() },
          ]);
          return;
        } catch (err) {
          attempt++;
          console.error(`Error processing message (attempt ${attempt}/${MAX_RETRIES})`, err);
          if (attempt >= MAX_RETRIES) {
            // Poison message — route to DLQ, commit offset anyway so the
            // partition keeps moving, and alert for manual inspection.
            await producer.send({
              topic: topic + DLQ_TOPIC_SUFFIX,
              messages: [{ key: message.key, value: message.value }],
            });
            await consumer.commitOffsets([
              { topic, partition, offset: (Number(message.offset) + 1).toString() },
            ]);
            // alerting.captureException(err, { topic, partition, offset: message.offset });
            return;
          }
          await new Promise((r) => setTimeout(r, 300 * 2 ** attempt)); // exponential backoff
        }
      }
    },
  });

  // Graceful shutdown: finish current message, leave group cleanly.
  const shutdown = async () => {
    await consumer.disconnect();
    await producer.disconnect();
  };
  process.on('SIGTERM', shutdown);
}
