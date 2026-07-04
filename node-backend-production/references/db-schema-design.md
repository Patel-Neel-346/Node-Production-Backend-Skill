# Database Schema Design

## Start from access patterns, not just entities

Don't design a schema purely by modeling "nouns" (User, Order, Product) in isolation. Ask how the data will actually be queried — what needs to be fetched together, what's read-heavy vs write-heavy, what needs to scale independently. A schema that's textbook-normalized but requires 6 joins for the app's single most common query is a bad schema for that app.

## Normalization vs. denormalization

- **Normalize (3NF)** by default for transactional (OLTP) data — reduces update anomalies, keeps a single source of truth. Necessary when data changes frequently and consistency matters (e.g., a user's address should live in one place, not copied into every order row).
- **Denormalize deliberately** when: a specific read path is hot and the join cost is measured and real (not assumed), or you're storing a historical snapshot that *should* stay fixed even if the source record later changes (e.g., copy the shipping address onto the order at time of purchase — the order shouldn't retroactively change if the user edits their profile later). Denormalization is a targeted optimization, not a default.

## Choosing keys

- Prefer a surrogate primary key (auto-increment integer or UUID) over a natural key (email, SSN) — natural keys change, get typos, or turn out not to be unique after all.
- UUID vs auto-increment integer: UUIDs avoid exposing sequential IDs (enumeration) and work well in distributed/multi-writer systems, but are larger (16 bytes vs 4/8) and can hurt index locality/performance at scale (random insert order fragments B-tree indexes) — consider UUIDv7/ULID (time-sortable) instead of pure random UUIDv4 for high-volume tables to keep index locality reasonable. Auto-increment integers are smaller, faster to index, and sortable by creation order, but expose row counts and don't work cleanly with multi-master writes.

## Relationships

- Enforce foreign keys at the DB level even if the ORM also validates — the DB is the last line of defense against orphaned/inconsistent data, and the app-level check can be bypassed by a direct DB write, migration script, or a bug.
- For many-to-many, use a join table with its own surrogate key if the relationship itself carries data (e.g. `order_items` has `quantity`, `price_at_purchase` — it's an entity, not just a link) — don't force it into a composite-key-only join table if it needs its own attributes.

## Soft deletes vs hard deletes

Soft delete (`deleted_at` timestamp, filter it out in queries) when: audit/compliance requires history, or "undo" is a real feature requirement. Cost: every query must remember to filter `deleted_at IS NULL` (easy to forget — enforce via a view or ORM default scope), and unique constraints get complicated (can't just have a `UNIQUE` on email if soft-deleted rows with that email still exist — need a partial/conditional unique index). Hard delete by default when there's no such requirement — simpler, and no forgotten-filter bugs.

## Migrations

- Every schema change goes through a versioned migration file (via the chosen ORM/migration tool — Prisma, Drizzle, Knex, TypeORM), never a manual `ALTER TABLE` run by hand against production. Migrations must be reversible where practical (`down` migration) or explicitly documented as one-way with a rollback plan.
- For large tables in production, be explicit about lock behavior: `ALTER TABLE ADD COLUMN` with a default value can lock the whole table on some DB versions/configs — check whether the specific operation is safe for the DB size before running it, and prefer additive, backward-compatible migrations (add new column nullable → backfill → make required in a later migration) over one big breaking change, so the app can deploy without downtime.

## Common mistakes to flag when reviewing a schema

- Storing money as `float`/`double` instead of a fixed-point/integer-cents type — floating point rounding errors compound in financial data.
- No foreign key constraints, relying purely on app-level "discipline" to keep referential integrity.
- A single giant "everything" table with dozens of nullable columns instead of properly modeling optional/variant data with separate tables or a documented JSON column for genuinely schema-less attributes.
- Missing `created_at`/`updated_at` on tables where audit/debugging will eventually need them (almost all of them).
- Using `deleted_at` soft-delete without handling the unique-constraint interaction described above.
