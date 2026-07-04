# Error Handling

## Why this matters
Unhandled or inconsistent error handling is the #1 source of production incidents that are hard to debug — silent failures, generic 500s with no context, and errors that crash the process instead of degrading gracefully. The goal: every error is typed, logged with context, and handled at the right layer.

## Error class hierarchy

Define a base `AppError` that distinguishes **operational errors** (expected failure modes: bad input, not found, unauthorized, downstream timeout) from **programmer errors** (bugs: null reference, type mismatch). Operational errors are safe to expose (a sanitized message) to the client and don't need a process restart. Programmer errors should crash the process in a controlled way (let the process manager restart it) rather than continuing in a corrupted state.

See `scripts/errors/AppError.ts` for the implementation. Key fields:
- `statusCode` — HTTP status to return
- `isOperational` — true for expected errors, false for bugs
- `code` — machine-readable error code (`RESOURCE_NOT_FOUND`, `VALIDATION_ERROR`) for client-side handling, separate from the human-readable message

## Centralized error middleware

Express: register error-handling middleware **last**, after all routes. All async route handlers must forward errors to `next(err)` — don't rely on try/catch in every handler; wrap handlers to auto-catch async rejections (see `scripts/express/asyncHandler.ts` pattern in api-design-express.md).

The middleware does three things:
1. Logs the full error (stack trace, request ID, user context) — always, regardless of whether it's operational
2. Determines the response: operational errors → their defined statusCode + sanitized message; unknown errors → 500 + generic message (never leak stack traces or internal details to the client in production)
3. If `isOperational` is false, after responding, trigger alerting (e.g. Sentry) — this signals a bug, not expected user behavior

See `scripts/errors/errorMiddleware.ts`.

## Validation errors

Validate at the boundary (route/controller layer) using a schema library (zod is the current standard for TypeScript — check current version/API via search if it matters for the user's task, since the API has changed across major versions). Validation failures should throw a typed `ValidationError` with field-level detail, caught by the same centralized middleware, not scattered `if (!req.body.x) return res.status(400)...` checks.

## Async error handling patterns

- Never mix callback-style error-first patterns with promises in the same function — pick one.
- Every `await` inside a try block should have a clear reason for being in that try block (i.e., you know what you'd do differently on failure). If the catch block just rethrows, you probably don't need the try/catch there — let it propagate.
- For fire-and-forget async work (e.g., logging, non-critical side effects), never leave a dangling promise — either `void` it explicitly with a `.catch()` attached, or await it. An unhandled promise rejection can crash the process depending on Node version/config.

## Process-level safety nets

Register `process.on('unhandledRejection')` and `process.on('uncaughtException')` handlers that log the error and perform a **graceful shutdown** (stop accepting new requests, finish in-flight ones, close DB/broker connections, then exit) rather than either silently continuing or hard-crashing. These are safety nets, not a substitute for handling errors properly — if they're firing often, that's a bug to fix, not a pattern to rely on.

## Retry strategy for downstream calls

For calls to other services/DBs/brokers: distinguish retryable errors (timeouts, connection resets, 503s) from non-retryable ones (4xx, validation errors — retrying won't help). Use exponential backoff with jitter for retryable errors, and cap total retry time so a slow downstream doesn't cascade into your own request timing out anyway. Don't retry non-idempotent operations (e.g. "charge card") without an idempotency key.
