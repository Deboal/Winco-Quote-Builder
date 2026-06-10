# Winco Quote Builder

A web app for Winco Powerline Services to build, confirm, and produce quotes for helicopter-supported powerline construction projects.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server
- `pnpm --filter @workspace/winco-quote-builder run dev` — run the web frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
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

## Product

Guided multi-step quote workflow with two pricing engines, an embedded Lineman Rate Builder, versioned/cloneable rate tables, PDF + Excel generation matching the Winco format, role-based access (Administrator / Estimator / Viewer), an admin console (DB viewer + audit logs), audit logging, and Resend email delivery.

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
