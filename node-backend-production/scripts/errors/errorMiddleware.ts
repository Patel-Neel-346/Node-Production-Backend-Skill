import type { Request, Response, NextFunction } from 'express';
import { AppError } from './AppError';

// Swap for your real logger (pino/winston). console used here for portability.
const logger = console;

/**
 * Centralized error handler. Must be registered LAST, after all routes.
 * Every async route handler must forward errors via next(err) (see asyncHandler.ts).
 */
export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction,
): void {
  const requestId = (req as any).requestId ?? 'unknown';

  if (err instanceof AppError) {
    logger.error({
      requestId,
      code: err.code,
      message: err.message,
      isOperational: err.isOperational,
      stack: err.stack,
    });

    res.status(err.statusCode).json({
      data: null,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
    });

    if (!err.isOperational) {
      // Programmer error masquerading as operational — alert (Sentry, PagerDuty, etc.)
      // alerting.captureException(err);
    }
    return;
  }

  // Unknown/unexpected error — never leak internals to the client.
  logger.error({
    requestId,
    message: (err as Error)?.message ?? 'Unknown error',
    stack: (err as Error)?.stack,
  });

  // alerting.captureException(err); // always alert on truly unknown errors

  res.status(500).json({
    data: null,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Something went wrong. Please try again later.',
    },
  });
}

/**
 * Process-level safety nets. These catch what falls through the middleware
 * (errors outside the request/response cycle) and perform a graceful shutdown
 * rather than continuing in a possibly-corrupted state.
 */
/**
 * cleanupFns actually get awaited before exit — pass pool.end, producer.disconnect,
 * consumer.disconnect, etc. Leaving these unimplemented is a common way a
 * "graceful" shutdown still drops in-flight work or leaks connections.
 */
export function registerProcessSafetyNets(
  server: { close: (cb: () => void) => void },
  cleanupFns: Array<() => Promise<void>> = [],
): void {
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', reason);
    gracefulShutdown(server, cleanupFns, 1);
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', err);
    gracefulShutdown(server, cleanupFns, 1);
  });

  process.on('SIGTERM', () => gracefulShutdown(server, cleanupFns, 0));
}

function gracefulShutdown(
  server: { close: (cb: () => void) => void },
  cleanupFns: Array<() => Promise<void>>,
  exitCode: number,
): void {
  logger.info('Shutting down gracefully...');
  server.close(async () => {
    const results = await Promise.allSettled(cleanupFns.map((fn) => fn()));
    for (const r of results) {
      if (r.status === 'rejected') logger.error('Cleanup step failed during shutdown', r.reason);
    }
    process.exit(exitCode);
  });
  // Force-exit if shutdown hangs (e.g. a connection close never resolves).
  setTimeout(() => process.exit(exitCode), 10_000).unref();
}
