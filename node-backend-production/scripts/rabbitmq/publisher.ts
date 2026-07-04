import amqp, { type Channel, type ChannelModel } from 'amqplib';
// NOTE: verify current amqplib version/API before use — reflects a stable, common pattern.

let connection: ChannelModel | null = null;
let channel: Channel | null = null;

const EXCHANGE = 'orders.topic';

async function getChannel(): Promise<Channel> {
  if (channel) return channel;
  connection = await amqp.connect(process.env.RABBITMQ_URL ?? 'amqp://localhost');
  channel = await connection.createConfirmChannel(); // confirm channel: broker acks receipt
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  return channel;
}

/**
 * Publish with publisher confirms — waits for the broker to actually
 * acknowledge receipt/routing before resolving, so a broker-side failure
 * after the TCP write doesn't silently lose the message.
 */
export async function publishEvent(params: {
  routingKey: string; // e.g. "order.created"
  event: Record<string, unknown>;
}): Promise<void> {
  const ch = await getChannel();
  const payload = Buffer.from(
    JSON.stringify({
      ...params.event,
      eventId: params.event.eventId ?? crypto.randomUUID(),
      publishedAt: new Date().toISOString(),
    }),
  );

  await new Promise<void>((resolve, reject) => {
    ch.publish(EXCHANGE, params.routingKey, payload, { persistent: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function shutdownPublisher(): Promise<void> {
  await channel?.close();
  await connection?.close();
}
