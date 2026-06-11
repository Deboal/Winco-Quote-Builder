---
name: Winco Quote Builder gotchas
description: Non-obvious pitfalls for the api-server + winco-quote-builder artifacts (sessions, contract drift, routing)
---

# connect-pg-simple under esbuild
`createTableIfMissing: true` breaks in the bundled (esbuild CJS) server because the lib looks for `dist/table.sql` which isn't bundled.
**How to apply:** keep `createTableIfMissing: false` on the PgStore and create the `session` table manually (raw SQL) at boot (sid PK, sess json, expire timestamp + expire index).

# OpenAPI method drift silently 404s
The generated React Query client calls the exact HTTP method declared in `lib/api-spec/openapi.yaml`. If a server route uses a different verb (e.g. server `PUT` vs spec `PATCH`), the client hits a method that isn't mounted and gets 404/405 with no type error.
**Why:** types only check path+shape, not that the verb is actually mounted on Express.
**How to apply:** when adding/editing a route, confirm the server verb matches the spec verb. After any spec change run `pnpm --filter @workspace/api-spec run codegen`.

# Quote create returns the envelope, not a bare Quote
`POST /quotes` returns the `QuoteDetail` envelope `{quote:{id,...}, ...}` (same as `GET /quotes/:id`), so the frontend must read `result.quote.id`. The spec must declare `QuoteDetail` for the 201 response or the client mistype it as bare `Quote`.

# Wouter nested routing trap
Do NOT wrap shared `Layout` inside a `nest` route — `Layout`'s global nav `Link`s then resolve relative to the nested base and break. Use flat routes in the main `Switch` instead, ordering `/quotes/new` before `/quotes/:id` so the literal wins over the param.

# Large-project quotes produce zero line items unless aircraft + margin are set
`generateLargeProjectLines` guards on both `aircraftId` and `marginTierId`; if either is missing it returns `[]` and generation silently yields no lines. The pricing math is correct (escalate 2024 base cost by `(1+inflation)^years`, sell = cost/(1-margin)); the failure mode is always *missing inputs on the quote*, not the formula.
**Why:** the quote workspace pricing form must persist `aircraftRequested` (server matches aircraft by name) and `marginTierId` via `PATCH /quotes/:id`. A form built with `defaultValue` and no onChange/save handler looks functional but saves nothing.
**How to apply:** when a large-project quote shows no lines, check the quote row has `aircraftRequested` + `marginTierId` set before suspecting pricing.ts.

# Union-local fringe units & gross-wage basis
On `locals`, NEAP-% and `otherPct` are stored as percentage NUMBERS (e.g. `25`, `1.1`); pricing divides by 100. NEAP flat and every other flat fringe (hw/hra/ltd/jatc/otherFlat) are dollars per hour worked. Percentage funds — NEAP-%, `otherPct`, and the automatic NEBF (3%) — are all computed on **gross wages** (reg + OT premium + DT premium), matching the Winco Lineman Rate Calculator; WC stays on the straight-time basis.
**Why:** the calculator's `LOCAL_DB` uses percent numbers and a gross-wage basis; the old engine applied percents per straight-time hour and omitted NEBF, so quote labor totals diverged.
**How to apply:** keep seed values, the locals add/edit UI, and `computeLineman` on the same percent-number + gross-basis convention. Both the standalone compute path and the add-crew-to-quote path share `computeLineman`, so fix there once.

# syncLocals overwrites local rate data every boot
`syncLocals()` runs on every server start and upserts the full calculator library keyed by `localNumber`, overwriting all fringe/OT/verified/notes fields. It preserves only an already-set (`> 0`) `hourlyWage`.
**Why:** the task's requirement was to keep the app's locals aligned to the calculator's rate library idempotently.
**How to apply:** admin edits to a local's fringes (Task #3 UI) will be reverted on restart unless syncLocals is changed to a one-time/guarded load or to skip user-modified rows.

# Per-year local rates: selection contract + uniqueness
Locals hold open-ended rate years (`local_rate_years`) each with their own fringe/OT and a wage per global classification (`local_role_wages`); legacy `locals.*` columns remain a fallback. `computeLineman(year?)` selects: exact year → latest year ≤ year → **latest overall** → legacy. A year *before* the earliest rate year must resolve to the latest, NOT the earliest.
**Why:** an old-year quote should price at the most current schedule, matching the agreed contract; picking the earliest under/over-prices.
**How to apply:** enforce one rate year per (localId, year) — there is a unique index `local_rate_years_local_year_idx`; POST/PATCH rate-year routes also pre-check and return 409. Duplicates make both year-selection and the list summary ambiguous.

# drizzle-kit push fails on TTY; apply additive DDL with raw SQL
`pnpm --filter @workspace/db run push` (even `--force`) aborts with "Interactive prompts require a TTY" because drizzle tries to reconcile the raw-SQL `session` table (not in the Drizzle schema) and prompts. 
**How to apply:** for purely additive schema changes, still edit the Drizzle schema (source of truth) but apply the DDL to the dev DB directly via `psql "$DATABASE_URL"` with `CREATE TABLE/INDEX IF NOT EXISTS`. Do not rely on `push` in this repo.
