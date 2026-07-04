import amqp, { type ConsumeMessage } from 'amqplib';

const EXCHANGE = 'orders.topic';
const QUEUE = 'orders.notifications';
const DLX = 'orders.dlx';
const DLQ = 'orders.notifications.dlq';

async function alreadyProcessed(eventId: string): Promise<boolean> {
  // return (await redis.get(`processed:${eventId}`)) !== null;
  return false;
}
async function markProcessed(eventId: string): Promise<void> {
  // await redis.set(`processed:${eventId}`, '1', 'EX', 60 * 60 * 24);
}

export async function startConsumer(): Promise<void> {
  const connection = await amqp.connect(process.env.RABBITMQ_URL ?? 'amqp://localhost');
  const channel = await connection.createChannel();

  // Dead-letter exchange setup: nacked/rejected messages route here automatically.
  await channel.assertExchange(DLX, 'fanout', { durable: true });
  await channel.assertQueue(DLQ, { durable: true });
  await channel.bindQueue(DLQ, DLX, '');

  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  await channel.assertQueue(QUEUE, {
    durable: true,
    deadLetterExchange: DLX,
  });
  await channel.bindQueue(QUEUE, EXCHANGE, 'order.*');

  // Backpressure: don't let the broker flood this consumer with more unacked
  // messages than it can safely hold in flight.
  channel.prefetch(10);

  await channel.consume(
    QUEUE,
    async (msg: ConsumeMessage | null) => {
      if (!msg) return;

      try {
        const event = JSON.parse(msg.content.toString());

        if (await alreadyProcessed(event.eventId)) {
          channel.ack(msg); // duplicate delivery — safe no-op, still ack
          return;
        }

        // --- actual business logic goes here ---
        // await notificationService.handle(event);

        await markProcessed(event.eventId);
        channel.ack(msg);
      } catch (err) {
        console.error('Failed to process message', err);
        const retryCount = (msg.properties.headers?.['x-retry-count'] ?? 0) as number;

        if (retryCount >= 3) {
          // Give up — nack without requeue routes to the DLX/DLQ via the
          // queue's deadLetterExchange config. This is the ONLY path that
          // should call nack(msg, false, false) — calling it on every retry
          // (as an earlier version of this file did) triggers the DLX
          // immediately on first failure, since that's exactly what
          // requeue:false does. It doesn't "hold" the message for a retry.
          channel.nack(msg, false, false);
          // alerting.captureException(err);
        } else {
          // Retry path: we're taking ownership of this attempt ourselves via
          // republish, so ack the original delivery (it's been handled, just
          // not successfully) rather than nack-ing it — nacking here would
          // dead-letter it immediately regardless of retry count.
          channel.ack(msg);

          // Exponential backoff before republishing, for parity with the
          // Kafka consumer's retry delay — without this, a bad message
          // produces a tight republish loop instead of a bounded retry.
          const delayMs = 300 * 2 ** retryCount;
          setTimeout(() => {
            channel.publish(EXCHANGE, msg.fields.routingKey, msg.content, {
              headers: { ...msg.properties.headers, 'x-retry-count': retryCount + 1 },
              persistent: true,
            });
          }, delayMs);
        }
      }
    },
    { noAck: false }, // manual ack — required for at-least-once delivery guarantees
  );

  process.on('SIGTERM', async () => {
    await channel.close();
    await connection.close();
  });
}
