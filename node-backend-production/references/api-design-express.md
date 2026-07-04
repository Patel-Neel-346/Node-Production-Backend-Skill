# Express API Design & Project Structure

Bundled boilerplate: `scripts/express/server.ts`, `scripts/express/asyncHandler.ts`, `scripts/validation/schema.ts` (request validation), `scripts/config/env.ts` (env validation, referenced by the `config/` folder below).

## Layered structure

```
src/
├── routes/         → defines endpoints, wires to controllers, applies route-level middleware (auth, validation)
├── controllers/     → parses request, calls service(s), shapes the response. No business logic here.
├── services/        → business logic. Framework-agnostic — no req/res here, so it's independently testable and reusable (e.g. from a queue consumer, not just HTTP).
├── repositories/    → DB access only. Services call repositories, never raw DB queries directly. Makes swapping/mocking the data layer possible.
├── middleware/       → auth, validation, error handling, rate limiting
├── errors/          → AppError hierarchy (see error-handling.md)
├── config/          → env validation, constants
└── types/           → shared TypeScript types/interfaces
```

Why this separation matters: it's what makes the codebase testable (services can be unit tested without spinning up Express or a real DB) and lets the same business logic be triggered from an HTTP route, a queue consumer, or a CLI script without duplication.

## Async route handlers

Express does not automatically catch rejected promises in route handlers (pre-Express 5; check current version behavior since this changed — search if it matters for the user's Express version). Wrap every async handler so a thrown error reaches the centralized error middleware instead of hanging the request or crashing the process:

```ts
export const asyncHandler = (fn: RequestHandler): RequestHandler =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
```

## Request validation

Validate `req.body`/`req.params`/`req.query` at the route/controller boundary with a schema (zod or similar). Never let unvalidated input reach the service layer — the service layer should be able to trust its inputs are well-formed, which keeps it simpler. See `scripts/validation/schema.ts` for a `validate()` middleware wired to throw a typed `ValidationError` (caught by the centralized error middleware) instead of ad-hoc `if` checks in every controller.

## Response shape consistency

Pick one response envelope and use it everywhere — e.g.:
```json
{ "data": { ... }, "error": null }
{ "data": null, "error": { "code": "NOT_FOUND", "message": "..." } }
```
Inconsistent response shapes across endpoints push error-handling complexity onto every API consumer.

## Versioning

Version at the URL (`/api/v1/...`) for public APIs — simplest for consumers to reason about and route on. Avoid breaking a live endpoint's contract; add a new version instead of mutating behavior under consumers.

## Health checks & graceful shutdown

Expose a `/health` endpoint that checks real dependencies (DB reachable, broker connected) not just "process is running" — a load balancer routing to an instance that's up but can't reach its DB is worse than one that's correctly marked unhealthy. On `SIGTERM`, stop accepting new connections, let in-flight requests finish, close DB pool and broker connections, then exit — required for zero-downtime deploys in any orchestrated environment (Kubernetes, ECS, etc.).

## Security basics (non-negotiable, not "nice to have")

- `helmet` for standard security headers.
- Rate limiting on all public endpoints, stricter on auth endpoints (login/signup) specifically to slow brute force.
- Never log secrets, tokens, or full request bodies containing PII/payment data — scrub before logging.
- Parameterized queries always — never string-concatenate user input into SQL (even with an ORM, watch for raw-query escape hatches).
