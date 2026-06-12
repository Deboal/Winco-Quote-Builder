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
`generateLargeProjectLines` skips any quote-aircraft row whose `aircraftId` is null (large-project rates are keyed by catalog `aircraftId` via `large_project_cost_basis`), and also yields nothing without a resolvable `marginTierId`. The pricing math is correct (escalate base cost by `(1+inflation)^years`, sell = cost/(1-margin)); the failure mode is always *missing inputs*, not the formula.
**Why:** ad-hoc aircraft (typed name, no catalog id) have no cost basis, so a large-project quote with only free-text aircraft generates 0 lines even though Standard would price them.
**How to apply:** for large-project quotes ensure each aircraft row is catalog-linked (`aircraftId` set) and the quote has a margin tier (route falls back to the default tier). Standard pricing does NOT need catalog linkage.

# Quote schedule is date-driven; multiple aircraft per quote
A quote stores `startDate`/`endDate`; `startYear`/`numYears`/`weeksOnProject` are DERIVED and persisted (server `deriveSchedule`; weeks = ceil-ish `(days/7)` rounded to 2dp). Create seeds one default aircraft spanning the full weeks; `PATCH /quotes/:id` re-derives whenever either date changes. Aircraft live in their own table (`quote_aircraft`, each with `weeksOnProject`+`avgHoursPerWeek`) exposed as `QuoteDetail.aircraft[]`; CRUD is `POST /quotes/:id/aircraft`, `PATCH`/`DELETE /quote-aircraft/:id`, all returning the full envelope.
**Why:** Task #16 replaced the old Start Year + Duration inputs and single `aircraftRequested` string with a date range + multi-aircraft model; old quotes have null dates/weeks and must still price.
**How to apply:** auto-gen produces per-aircraft per-year lines (weekly line: td=weeks,units=1; flight-hours line: td=avgHrs,units=weeks) flagged `weeksApplied=true`. See weeksApplied entry for totals.

# weeksApplied controls whether a line is multiplied by project weeks
`quote_line_items.weeksApplied` decides totals math in BOTH `quotePreview` (projectTotal) and the frontend LineItemsTab (`effExt`): mobdemob lines are NEVER ×weeks; lines with `weeksApplied=true` (aircraft lines, which already bake weeks into their extension) are taken as-is; lines with `weeksApplied=false` (standard weekly/lineman) are ×`baselineWeeks = quote.weeksOnProject || 1`.
**Why:** old quotes have `weeksOnProject=null` → baselineWeeks=1 → they price exactly as before (back-compat), while new quotes multiply standard weekly lines by derived weeks without double-counting aircraft lines.
**How to apply:** section subtotals shown in preview are RAW extension sums; only projectTotal/grandTotal apply the weeks logic. Keep preview and frontend `effExt` in lockstep when changing this.

# Union-local fringe categories, units & gross-wage basis
Locals (and `local_rate_years`) carry 11 named fringe categories in THREE shapes: (1) toggle funds AMF/UHEALTH/NEAP/UOSHE each have `{x}Type` ('flat'|'pct') + `{x}Amount`; (2) always-$/hr HRA/LINECO/ULLMCC/NLMCC; (3) always-% UIND/JATC/NEBF. Percent values are stored as percentage NUMBERS (e.g. `25`, `3`, `1.1`); pricing divides by 100. Every percent fund (toggle-pct + UIND/JATC/NEBF) is computed on **gross wages** (reg + OT premium + DT premium); every $/hr fund is per hour worked; WC stays on straight-time basis. NEBF is a normal editable field defaulting to 3 (was previously a hardcoded `NEBF_RATE=0.03` constant — now removed from both pricing.ts and calc.ts).
**Why:** matches the Winco Lineman Rate Calculator's gross-wage basis and the definitive CBA fringe list.
**How to apply:** the legacy generic fields `hw`/`ltd`/`otherFlat`/`otherPct` were DROPPED (their DB columns are left in place, just unselected). Carry rule: the old `hw` (Health & Welfare) maps to **LINECO**, NOT UHEALTH (UHEALTH is new, starts 0). This carry runs in BOTH the boot-time `ensureLocalsFringeColumns()` (index.ts) and `scripts/src/migrate.ts`, guarded `lineco=hw where lineco=0 and hw<>0`. Server `computeLineman` (pricing.ts) and frontend `costBreakdown` (calc.ts) mirror the same fringe math — keep them in lockstep. NOTE: burden-config `otherPct` is a SEPARATE unrelated field on `burden_config` and was intentionally left untouched.

# Add-crew-to-quote endpoint drops per-class margin + per-diem
`POST /quotes/:id/lineman` (LinemanDetailInput) takes ONE `targetMargin` and no per-diem; it has `localId, year, targetMargin, toolingPerHour, otConfigOverride, crew[]`. So pushing the Lineman Rate Builder's crew onto a quote (the Save-to-Quote flow) can only carry the builder's default margin/mode — per-classification price overrides and per-diem do NOT transfer and must be edited on the quote's line items afterward.
**Why:** the builder derives rich per-class sell figures client-side from one margin-independent compute, but the persistence endpoint is single-margin and per-diem-less.
**How to apply:** when wiring builder→quote, send `crewForCompute` (already has reg/ot/dt hours), `activeOt` as `otConfigOverride`, `targetMargin = marginFraction(defaultPriceVal, priceMode)`, and `year = quote.startYear`. Surface the override-loss caveat in the UI. Crew lines save against quote.startYear (year-driven local rate selection), so they may differ from the builder preview which uses latest rates.

# computeLineman cost is margin-independent — apply per-class margin/markup client-side
`POST /lineman/compute` returns per-line `costPerHr` and `weeklyCost` that do NOT depend on `targetMargin` (cost = grossWage + fringes + burden + tooling). So a rich calculator UI that needs per-classification margin/markup overrides, a markup-vs-margin toggle, or per-diem layering can make a SINGLE backend call and derive every sell figure client-side: `sellPerHr = costPerHr/(1-m)`, `crewRevenue = weeklyCost/(1-m)`, where `m = marginFraction(priceVal, mode)` and markup→margin is `mk/(1+mk)`. No contract change or N calls needed.
**Why:** the endpoint takes one `targetMargin`; replicating the engine client-side would duplicate math. Exploiting margin-independence keeps cost authoritative (server) while sell/per-diem stay flexible (client).
**How to apply:** the Lineman Rate Builder page mirrors the engine's blended/fringes/burden-per-hr breakdown client-side from the same DB inputs (selected local + global burden-config) purely for display; it reconciles to the server `costPerHr` to the cent. The endpoint only models reg/ot/dt, so map schedule buckets (sat/sun/hol multipliers) onto reg/ot/dt by matching otMult/dtMult — exact for standard presets, approximate for unusual multipliers. Fringes/burden/base-wage are shown read-only (managed in rates console); OT IS editable via `otConfigOverride`. The crew contract now carries a `premiums:[{multiplier,hours}]` array per `LinemanCrewLine`, so schedule buckets that don't equal otMult/dtMult (e.g. Sat 1.75× vs OT 1.5×) are priced natively on the gross-wage basis instead of folded into ot/dt — exact for every CBA. `bucketsToCrewHours` sends 1× → hoursReg and every other bucket as a premium. Server guards DEFAULT_WEEK: it only kicks in when NO hours info at all is given (reg/ot/dt all null AND premiums empty), else missing reg/ot/dt default to 0 so hoursReg+premiums callers don't inherit phantom OT hours.

# syncLocals overwrites local rate data every boot
`syncLocals()` runs on every server start and upserts the full calculator library keyed by `localNumber`, overwriting all fringe/OT/verified/notes fields. It preserves only an already-set (`> 0`) `hourlyWage`.
**Why:** the task's requirement was to keep the app's locals aligned to the calculator's rate library idempotently.
**How to apply:** admin edits to a local's fringes (Task #3 UI) will be reverted on restart unless syncLocals is changed to a one-time/guarded load or to skip user-modified rows.

# Locals support a soft-archive flag distinct from delete
`locals.archived` (boolean, default false) soft-hides a local. `GET /locals` returns only active locals by default and includes archived ones only with `?includeArchived=true`; `GET /locals/:id` is unaffected so existing quotes stay readable. Archiving is done via the normal `PATCH /locals/:id` (`archived` in LocalUpdate), not a dedicated route. Use archive (not delete) to retire a local still referenced by old quotes — delete is blocked by the 409 quote-reference guard.
**Why:** referenced locals can't be deleted but should drop out of quote/lineman pickers while remaining historically intact.
**How to apply:** pickers (lineman/index.tsx) call `useListLocals(undefined, opts)` so they get active-only automatically; the Union Locals page passes `{includeArchived}` and includes it in the query key. Adding the `includeArchived` query param changed the hook to `useListLocals(params?, opts?)`, so every call site must pass params (or undefined) as the FIRST arg or it silently breaks.

# Deleting a local must block on quote references, not cascade
`DELETE /locals/:id` (requireEditor) returns 409 if any `quote_lineman_detail.localId` row points at it — locals referenced by a quote's lineman entries must never be silently removed. When unreferenced, it manually cascades: delete `local_role_wages` (by the local's rate-year ids) then `local_rate_years` then the local (no DB-level FK cascade exists). The customer-facing lineman line items link via `sourceNote=lineman-detail:${detailId}` (detail id, not local), so the only reference to guard is `quote_lineman_detail.localId`.
**Why:** removing a local in active use would orphan quote pricing inputs; rate-years/role-wages are owned children and safe to remove with the local.
**How to apply:** keep the reference check before any delete; if more tables ever reference `localId`, add them to the 409 guard.

# Per-year local rates: selection contract + uniqueness
Locals hold open-ended rate years (`local_rate_years`) each with their own fringe/OT and a wage per global classification (`local_role_wages`); legacy `locals.*` columns remain a fallback. `computeLineman(year?)` selects: exact year → latest year ≤ year → **latest overall** → legacy. A year *before* the earliest rate year must resolve to the latest, NOT the earliest.
**Why:** an old-year quote should price at the most current schedule, matching the agreed contract; picking the earliest under/over-prices.
**How to apply:** enforce one rate year per (localId, year) — there is a unique index `local_rate_years_local_year_idx`; POST/PATCH rate-year routes also pre-check and return 409. Duplicates make both year-selection and the list summary ambiguous.

# Customer-facing quote text (estimate details + terms) lives in THREE places
The default Terms & Conditions list is duplicated in THREE spots: server `documents.ts` `TERMS(threshold)` (PDF + Excel), frontend `quote-preview-document.tsx` `buildTerms(threshold)` (on-screen preview), and the editor `buildDefaultTerms(threshold)` in `quote-workspace.tsx` (placeholder + "Load defaults"). Estimate details default lives in `documents.ts` `DEFAULT_DETAILS` and twice on the client.
**Why:** the preview/editor must read like the produced document but no contract exposes the terms text, so the default list is duplicated.
**How to apply:** when wording, ordering, or the per-diem threshold sentence changes, update ALL THREE copies of the terms list (and both detail copies) in lockstep or they diverge. Per-quote overrides take precedence over defaults everywhere: `estimateDetails`, `termsThreshold`, and `termsOverride` (full custom T&C list, jsonb `terms_override`) on the QuoteDetail envelope. Override resolution is `override.length ? override : default(threshold)` (empty array → fall back). NOTE: Excel did NOT render any Terms section until termsOverride was added — it now does, so Excel + PDF + preview all show terms.

# Forced password change is enforced by a flag that must travel end-to-end
A `mustChangePassword` flag on users gates all app access until cleared. It only closes the default-credential hole if every layer stays in lockstep: DB column, the User OpenAPI schema (required) + `mapUser`, the auth/change-password endpoint that clears it, and the frontend route guard that renders the forced screen. Drop it from any layer and the gate silently opens.
**Why:** the seed admin ships with a well-known password that otherwise works forever; a flag only in the DB (not serialized) or only on the client (not enforced server-side) is bypassable.
**How to apply:** the change-password endpoint must reject a new password equal to the current one (verify against the stored hash) — otherwise a forced user re-submits the default and clears the flag while keeping the known credential. Re-flag legacy DBs at boot ONLY while they still verify against the default, so a real rotation is never undone. Reuse this same flag for admin-created temp passwords rather than inventing a parallel mechanism.

# Single change-password endpoint serves both first-login and self-service
`POST /auth/change-password` is shared. It branches on `mustChangePassword`: first-login users (true) just authenticated with their temp password so `currentPassword` is NOT required; everyone else (self-service from the Settings page) MUST send and pass `currentPassword` verification. `ChangePasswordInput.currentPassword` is therefore optional in the spec, enforced conditionally server-side. The new password is always validated against the shared `validatePassword`/`PASSWORD_POLICY_DESCRIPTION` from `@workspace/api-zod`, on both the endpoint and every client form.
**Why:** requiring the current password protects against a hijacked session changing the password, but a forced first-login user has no "old" password to confirm; one endpoint with a flag-based branch avoids a parallel route.
**How to apply:** any new password-entry UI should import the shared policy (don't restate it) and the self-service form must collect current+new+confirm. Note the seed admin ships `mustChangePassword=true`, so its very first password change skips the current-password check — that is expected, not a bug.

# Customer logo on documents must be inlined as a data URI (3 source forms)
The quote `customerLogoPath` can be an external `http(s)` URL, an object-storage entity path (`/objects/...`), or a legacy local filesystem path. `documents.ts` resolves ALL three to a base64 data URI before building the PDF/Excel.
**Why:** puppeteer `page.setContent(html)` has no base URL, so remote/relative `<img src>` are unreliable; object-storage paths aren't reachable as plain URLs from the headless browser at all. Excel (ExcelJS `addImage`) needs the bytes regardless.
**How to apply:** keep logo resolution async and centralized; PDF passes the data URI into `buildHtml`, Excel decodes it for `wb.addImage`. The object-storage server template's `objectStorage.ts` `await response.json()` is typed `unknown` under this repo's strict TS — cast it (`as { signed_url: string }`) or typecheck fails.

# Generated documents (and any user uploads) must persist in object storage, not local disk
Produced quote PDFs/XLSX are written to object storage under `documents/` and `quote_documents.filePath` stores the normalized `/objects/...` entity path; the download route streams from object storage when `filePath` starts with `/objects/` (legacy disk path still falls back to `existsSync`+`res.download`). Email attachments read bytes the same way (object-storage or legacy disk) and pass base64 `content` to Resend.
**Why:** the deployed (production) filesystem is ephemeral/non-shared — anything written to `STORAGE_DIR/documents` (or `LOGO_DIR`) vanishes on redeploy/restart or lives on a different instance, so `GET /api/documents/:id/download` returned 404 in prod ("Failed to download document") even though generation "succeeded". Disk persistence only ever worked by luck within a single dev boot.
**How to apply:** never persist generated/uploaded files to the local disk in this app — use `ObjectStorageService.uploadObjectBytes(relName, buf, contentType)` (returns `/objects/<relName>`) and `readObjectBytes(objectPath)`. `page.pdf()` with NO `path` returns bytes; `wb.xlsx.writeBuffer()` returns bytes — upload those, don't writeFile. The logo upload route (`POST /logo`, multer diskStorage→LOGO_DIR) is the remaining disk writer and has the same prod bug if logos are uploaded in production. Object storage is already provisioned (PRIVATE_OBJECT_DIR / DEFAULT_OBJECT_STORAGE_BUCKET_ID / PUBLIC_OBJECT_SEARCH_PATHS).

# drizzle-kit push fails on TTY AND wants to DROP the session table; apply additive DDL with raw SQL
`pnpm --filter @workspace/db run push` (even `--force`) aborts with "Interactive prompts require a TTY". Even if driven through a real PTY (e.g. python `pty.fork`), it then hits a data-loss prompt that wants to **DROP the `session` table** — because that table is created at boot via raw SQL and is intentionally NOT in the Drizzle schema, so drizzle sees it as an orphan to delete. Never accept that; dropping it loses live sessions.
**How to apply:** for purely additive schema changes (e.g. new `local_rate_years`/`local_role_wages` tables arriving via a rebase), still edit the Drizzle schema (source of truth) but apply the DDL to the dev DB directly via `CREATE TABLE/INDEX IF NOT EXISTS` (psql or the `executeSql` callback), leaving `session` untouched. Do not rely on `push` in this repo. The post-merge script runs `push` and will log this prompt failure but still report success — verify the API server boots (rate-year backfill needs the new tables) rather than trusting the script's exit code.
