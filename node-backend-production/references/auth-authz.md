# Authentication & Authorization

## Authentication: sessions vs. JWTs

- **Sessions (server-side state)**: on login, create a session record (Redis, see redis-caching.md) and hand the client an opaque session ID cookie. Revocation is trivial (delete the session record) — this matters for "log out everywhere" / "ban this user" flows. Requires a shared session store across instances (Redis, not in-memory) once you scale horizontally.
- **JWTs (client-held, stateless)**: the server issues a signed token containing claims; no server-side lookup needed to validate it (just verify the signature). Scales easily since there's no shared state to check on every request, but **revocation is the hard part** — a JWT is valid until it expires, full stop, unless you build a denylist (which reintroduces server-side state, undercutting the main appeal).

Recommendation: short-lived JWT access token (5–15 min) + longer-lived refresh token stored server-side (in a DB/Redis, revocable) that's exchanged for new access tokens. This gets stateless validation for most requests while keeping a real revocation point (revoke the refresh token) for logout/ban scenarios. Store the refresh token in an `httpOnly`, `secure`, `sameSite` cookie — never in `localStorage` (XSS-accessible).

## Refresh token rotation

On every refresh, issue a new refresh token and invalidate the old one (store a hash of the current valid token, or a family/generation ID). If an old, already-rotated refresh token is presented again, that's a signal of token theft/replay — invalidate the entire token family and force re-login, don't just silently issue a new token.

## Password storage

Hash with bcrypt or argon2 (argon2id is the current recommended default for new systems — verify current guidance/library if it matters for the task) with a proper cost factor — never MD5/SHA-256 alone (too fast, makes brute-forcing cheap) and never roll your own scheme. Never log raw passwords, even accidentally via a request-body logger — see observability.md on scrubbing PII from logs.

## Authorization (RBAC as a default)

- Model as roles → permissions, not per-user ad-hoc flags (`user.isAdmin`, `user.canEditBilling`, ...) scattered across the codebase — that pattern becomes unmaintainable past a handful of permissions.
- Enforce authorization at the **service layer**, not just in route middleware. Route-level middleware is good for a fast-reject on obviously unauthorized requests (not logged in at all), but the service layer must also check "can *this* user act on *this specific* resource" (e.g. "can user X edit order Y" — Y's ownership isn't knowable from the route alone). Skipping this and only checking at the route level is a classic IDOR (insecure direct object reference) vulnerability: user A edits `/orders/123` and the route only checks "are you logged in," not "do you own order 123."
- For multi-tenant systems, scope every query by tenant ID at the repository layer as a hard rule, not an opt-in filter someone might forget to add — a missing tenant filter is a data leak across customers, not just a bug.

## API key auth (service-to-service / third-party integrations)

Separate from user auth. Issue per-client API keys, store only a hash of the key (like a password), and support scoping (which endpoints/rate limits apply to this key) and independent revocation per key — don't reuse the same key across multiple integrations, since revoking one then breaks all of them.

## Idempotency for mutating HTTP endpoints

Distinct from consumer idempotency (event-driven-architecture.md) but the same underlying problem: a client retry (network blip, double-click, load balancer failover) can cause the same "create order" or "charge card" request to arrive twice. For endpoints where a duplicate execution has real consequences (payments, order creation), support an `Idempotency-Key` header (client-generated UUID per logical operation): on receipt, check if that key was already processed and, if so, return the original response instead of re-executing the operation. Store `(idempotency_key → response)` with a reasonable TTL (e.g. 24h) — a DB table or Redis both work depending on durability needs.

## Common mistakes to flag

- JWT with no expiry, or a very long expiry, and no revocation mechanism at all.
- Refresh tokens stored in `localStorage`/`sessionStorage` (XSS-exfiltrable) instead of an `httpOnly` cookie.
- Authorization checked only at the route/middleware level, missing the resource-ownership check at the service layer (IDOR).
- Multi-tenant queries that rely on the caller remembering to filter by tenant, rather than enforcing it structurally.
- No idempotency key support on payment/order-creation endpoints, relying on the client to "just not double-submit."
