import { Pool, type PoolClient } from 'pg';
import { env } from '../config/env';

// Pool size: start conservative, load-test and tune. Bigger is not always
// better — see references/db-connection-pooling-and-optimization.md.
// DATABASE_URL/DB_POOL_MAX are already validated at boot (scripts/config/env.ts)
// rather than read raw from process.env here.
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000, // fail fast rather than hanging indefinitely on pool exhaustion
});

pool.on('error', (err) => {
  // Errors on idle clients (e.g. connection reset by DB) — must be handled
  // or they crash the process as an unhandled 'error' event.
  console.error('Unexpected error on idle DB client', err);
});

/**
 * Always acquire/release in a try/finally — a missing .release() in an error
 * path is the most common cause of silent pool exhaustion.
 */
export async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/** Wraps multi-statement writes in a transaction. Keep the callback fast — no external I/O inside. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withClient(async (client) => {
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  });
}

/**
 * Example: fixing the N+1 problem. Instead of querying line items per-order
 * in a loop, batch-fetch with WHERE order_id IN (...) and group in memory.
 */
export async function getOrdersWithLineItems(orderIds: string[]) {
  return withClient(async (client) => {
    const { rows: orders } = await client.query(
      'SELECT * FROM orders WHERE id = ANY($1)',
      [orderIds],
    );

    const { rows: lineItems } = await client.query(
      'SELECT * FROM order_line_items WHERE order_id = ANY($1)',
      [orderIds],
    );

    const itemsByOrder = new Map<string, unknown[]>();
    for (const item of lineItems as any[]) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }

    return orders.map((order: any) => ({
      ...order,
      lineItems: itemsByOrder.get(order.id) ?? [],
    }));
  });
}

/** Cursor/keyset pagination — stays fast on large tables, unlike OFFSET which degrades as offset grows. */
export async function getOrdersPage(params: { lastId?: string; limit: number }) {
  return withClient(async (client) => {
    const { rows } = await client.query(
      params.lastId
        ? 'SELECT * FROM orders WHERE id > $1 ORDER BY id LIMIT $2'
        : 'SELECT * FROM orders ORDER BY id LIMIT $2',
      params.lastId ? [params.lastId, params.limit] : [params.limit],
    );
    return rows;
  });
}
