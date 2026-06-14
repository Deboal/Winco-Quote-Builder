# Winco Quote Builder

A web app for Winco Powerline Services to build, confirm, and produce quotes for helicopter-supported powerline construction projects.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server
- `pnpm --filter @workspace/winco-quote-builder run dev` — run the web frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-server run test` — run the golden regression test suite (also wired as the `test` root script and registered as a CI validation step that gates merges)
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `SOURCE_DATABASE_URL=<dev/test url> TARGET_DATABASE_URL=<prod url> pnpm --filter @workspace/scripts run copy-config-to-prod` — copy config + user accounts from test into production (see "Publishing" below)
- `SOURCE_DATABASE_URL=<dev/test url> TARGET_DATABASE_URL=<prod url> QUOTE_ID=<id> [AS_NEW=1] pnpm --filter @workspace/scripts run copy-quote-to-prod` — copy ONE specific quote (+ its aircraft, line items, lineman detail, documents) into production; run AFTER copy-config-to-prod. Add `AS_NEW=1` when production already contains other quotes — it inserts under a fresh id (keeping the quote number) instead of overwriting by id (see "Publishing" below)
- Required env: `DATABASE_URL` — Postgres connection string; `SESSION_SECRET` — required in production (server refuses to boot without it)
- Optional env: `RESEND_API_KEY` — enables the quote email feature (the email route errors clearly until set)
- Seeded admin login: `admin@winco.com` / `winco123`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)
- Frontend: React + Vite + wouter + TanStack Query + shadcn/ui
- Auth: LOCAL express-session + connect-pg-simple, scrypt password hashing (NOT Clerk — explicit user choice)

## Where things live

- API contract (source of truth): `lib/api-spec/openapi.yaml` → generates `lib/api-client-react/src/generated/*`
- DB schema: `lib/db/src/schema/{users,rates,quotes,audit}.ts`
- Server routes: `artifacts/api-server/src/routes/*.ts` (wired in `routes/index.ts`)
- Server domain logic: `artifacts/api-server/src/lib/*.ts` (pricing, quotePreview, quoteEnvelope, serializers, documents, auth, seed)
- Frontend pages: `artifacts/winco-quote-builder/src/pages/`, routing in `src/App.tsx`

## Architecture decisions

- Pricing has two engines: Standard Rate Schedule and Large Project Pricing; rate tables are versioned and cloneable.
- Internal cost/margin (e.g. lineman rate builder) is stored on detail rows but NEVER serialized into customer-facing line items, PDF, or Excel.
- Lineman entries are stored twice: internal detail rows (cost/margin) and customer-facing `lineman` section line items linked via `sourceNote=lineman-detail:${id}`.
- The `session` table is created with raw SQL at boot; `connect-pg-simple` `createTableIfMissing` is disabled (breaks under the esbuild bundle).
- Input validation: zod `safeParse` on inputs (via `parseBody`) → 400; outputs are built via serializers, never `.parse`d.
- Quote endpoints return the `QuoteDetail` envelope `{quote, estimateDetails, termsThreshold, lineItems, lineman, documents}` (create included).

## Publishing (carry test setup into production)

Production runs against its **own separate database** (a Neon instance — `neondb`), distinct from the dev/test database (Replit Helium — `heliumdb`). They are NOT the same database and they DIVERGE: production is the live app and accumulates its own real quotes as the team uses it, so it is generally **not empty** and its quote ids will not line up with dev. (Treat the agent's view of production as **read-only** — `executeSql(environment:"production")` reads a replica; writing requires the production connection string supplied explicitly as `TARGET_DATABASE_URL`.) On first boot the server creates the schema and seeds **default** rows (default aircraft, rate schedule, locals, `admin@winco.com`, etc.). To populate a freshly-seeded production with the real test setup instead of those defaults:

1. **Publish/deploy once** so production creates its schema and boots (this also seeds the defaults).
2. **Run the copy script** with both connection strings set explicitly:
   ```
   SOURCE_DATABASE_URL=<dev/test connection string> \
   TARGET_DATABASE_URL=<production connection string> \
   pnpm --filter @workspace/scripts run copy-config-to-prod
   ```

This copies **configuration + user accounts only** (`users`, `aircraft`, rate schedules + items + values, `pricing_config`, large-project cost basis + margin tiers, locals + rate years + role wages, `burden_config`, `classifications`). It deliberately leaves **quotes, quote documents, and audit logs empty** in production.

### Carry a specific quote into production

To make ONE already-produced quote available in the published app (e.g. to share with the team), run the quote-copy script **after** `copy-config-to-prod`:

```
SOURCE_DATABASE_URL=<dev/test connection string> \
TARGET_DATABASE_URL=<production connection string> \
QUOTE_ID=<id> \
pnpm --filter @workspace/scripts run copy-quote-to-prod
```

This copies just that quote and its `quote_aircraft`, `quote_line_items`, `quote_lineman_detail`, and `quote_documents`. The produced PDF/Excel live in the repl's shared object-storage bucket (same id in dev and production), so the copied document rows are downloadable in production without re-producing. If a download 404s (production on a different bucket), open the quote in the published app and click **Produce** to regenerate the documents into production storage.

**Two modes** (production is a live DB with its own quotes, so the id you copy is usually already taken by a *different* production quote):
- **`AS_NEW=1` (use this against live production):** inserts the quote under a FRESH primary key allocated from each quote table's current `MAX(id)`, remapping all child rows and any `lineman-detail:<id>` `sourceNote` links, while **keeping the original `quote_number`**. Nothing existing is touched or overwritten. Refuses if a quote with the same `quote_number` already exists in the target (so it never creates duplicates).
- **default / overwrite-by-id (only for a freshly seeded, empty production):** inserts with the ORIGINAL primary keys, deleting any rows already at that id first. Do NOT use this against a populated production database — it would overwrite whatever quote currently occupies that id.

Notes on the quote copy:
- Must run **after** `copy-config-to-prod` — the quote references config rows (rate schedule, margin tier, locals, classifications, aircraft, created-by user) by id. The script pre-checks the rate schedule / margin tier exist in the target and refuses with a clear message if config is missing.
- Same safety guards as the config copy: requires BOTH connection strings, refuses same-database, single transaction (rollback on failure), resets the quote-table identity sequences afterward.

Notes:
- The script replaces the seeded defaults (clears the config/user tables, then inserts the test rows with their original primary keys and resets identity sequences) — no duplicate aircraft, no leftover seed admin.
- All target writes run in one transaction; a failure leaves production unchanged.
- It is **idempotent** — re-running produces the same end state.
- It requires BOTH `SOURCE_DATABASE_URL` and `TARGET_DATABASE_URL` and refuses to run if they point at the same database, so it can never write to the wrong place.

## Product

Guided multi-step quote workflow with two pricing engines, an embedded Lineman Rate Builder, versioned/cloneable rate tables, PDF + Excel generation matching the Winco format, role-based access (Administrator / Estimator / Viewer), an admin console (DB viewer + audit logs), audit logging, and Resend email delivery.

Each quote has a `quoteType` (orthogonal to pricing engine): **Full project total** (`project_total`, default) shows per-week extension rows, per-year project subtotals, and a grand total; **Per-week indicative** (`weekly_indicative`) shows only per-week section totals (no extension rows, no project subtotal, no grand total). This lets multi-year quotes be issued as weekly-rate indications without a project subtotal. `showProjectTotal` is derived from `quoteType` server-side (never set directly) and applied consistently across the on-screen preview, PDF, and Excel.

## User preferences

- Auth must be LOCAL session-based, NOT Clerk.
- Branding: charcoal `#212934` + gold `#FCB033`, Open Sans font, currency always shown with 2 decimals.

## Gotchas

- Server HTTP verb must match the OpenAPI verb exactly, or the generated client 404s with no type error. Run codegen after any spec change.
- Do not enable `connect-pg-simple` `createTableIfMissing` — it fails under the esbuild bundle.
- Wouter: keep quote routes flat in the main `Switch` (`/quotes/new` before `/quotes/:id`); do not wrap shared `Layout` in a `nest` route.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See `.agents/memory/winco-quote-builder.md` for detailed gotchas
