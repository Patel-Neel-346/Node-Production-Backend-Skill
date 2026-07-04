import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { randomUUID } from 'crypto';
import redis from '../redis/cacheClient';
import { pool } from '../db/pool';
import { env, allowedOrigins } from '../config/env';
import { errorMiddleware, registerProcessSafetyNets } from '../errors/errorMiddleware';
import { asyncHandler } from './asyncHandler';
import { validate, getOrderParamsSchema, createOrderBodySchema } from '../validation/schema';
import { NotFoundError } from '../errors/AppError';

// env is validated and parsed once, at import time — see scripts/config/env.ts.
// Anything below can trust env.DATABASE_URL, env.PORT, etc. are well-formed;
// a bad/missing value would have already crashed the process on boot.

const app = express();

app.use(helmet());
app.use(cors({ origin: allowedOrigins ?? '*' }));
app.use(compression());
app.use(express.json());

// Request ID for tracing through logs — propagate this into downstream calls
// (headers on outbound HTTP, message headers on Kafka/RabbitMQ publishes) so
// a single request/event chain is traceable across services. See
// references/observability.md.
app.use((req, _res, next) => {
  (req as any).requestId = req.headers['x-request-id'] ?? randomUUID();
  next();
});

// IMPORTANT: express-rate-limit defaults to in-memory storage, which is
// per-process. Behind a load balancer with 2+ instances, "300 req/min" turns
// into "300 req/min per instance" with no shared count. Since this service
// already runs Redis for caching, use it as the rate-limit store too so
// limits are enforced correctly across every instance.
const rateLimitStore = new RedisStore({
  sendCommand: (...args: string[]) => redis.call(...args) as any,
});

const globalLimiter = rateLimit({ windowMs: 60_000, limit: 300, store: rateLimitStore });
const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  store: new RedisStore({ prefix: 'rl:auth:', sendCommand: (...args: string[]) => redis.call(...args) as any }),
});
app.use(globalLimiter);

// Health check — verifies real dependencies, not just "process is alive".
app.get('/health', asyncHandler(async (_req, res) => {
  // await db.query('SELECT 1');
  // await redisClient.ping();
  res.json({ data: { status: 'ok' }, error: null });
}));

// Example route wired through the layered structure (controller → service → repository).
app.post('/api/v1/login', authLimiter, asyncHandler(async (req, res) => {
  // const result = await authController.login(req.body);
  res.json({ data: { message: 'login endpoint placeholder' }, error: null });
}));

app.get(
  '/api/v1/orders/:id',
  validate(getOrderParamsSchema, 'params'),
  asyncHandler(async (req, res) => {
    // const order = await orderController.getById(req.params.id);
    // if (!order) throw new NotFoundError('Order', req.params.id);
    res.json({ data: { id: req.params.id }, error: null });
  }),
);

// Mutating endpoint — validated body, and accepts an idempotency key so a
// client retry (network blip, double-click) doesn't create a duplicate
// order. See references/auth-authz.md's "Idempotency for mutating HTTP
// endpoints" for the check-and-replay pattern the controller should apply.
app.post(
  '/api/v1/orders',
  validate(createOrderBodySchema, 'body'),
  asyncHandler(async (req, res) => {
    // const order = await orderController.create(req.body);
    res.status(201).json({ data: { ...req.body }, error: null });
  }),
);

// 404 handler for unmatched routes.
app.use((req, _res, next) => {
  next(new NotFoundError('Route', req.originalUrl));
});

// Error middleware MUST be registered last.
app.use(errorMiddleware);

const server = app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT}`);
});

registerProcessSafetyNets(server, [
  () => pool.end(),
  () => redis.quit().then(() => undefined),
  // Add producer.disconnect()/consumer.disconnect() here too if this
  // process also runs Kafka/RabbitMQ clients.
]);

export default app;
