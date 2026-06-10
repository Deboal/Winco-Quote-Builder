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
