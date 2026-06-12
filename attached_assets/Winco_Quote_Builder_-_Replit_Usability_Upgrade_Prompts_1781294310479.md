# Winco Quote Builder — Replit Agent Upgrade Prompts (Usability)

These are copy-paste prompts for Replit Agent to upgrade the **existing** Winco Quote Builder. They cover usability and output-fidelity only. Security items are intentionally excluded per request.

## How to use these
- Run them **one at a time, in order**. Replit Agent is far more accurate with one focused change than a giant batch.
- **Paste the "Shared Context" block at the top of every prompt** (or paste it once and tell the Agent it applies to the whole session). It encodes this repo's non-obvious conventions; skipping it will produce changes that break the build.
- After **Phase 1**, produce a test quote (rebuild Irby and PAR from your samples) and eyeball the PDF before moving on.
- Verify after each prompt: run `pnpm run typecheck` and `pnpm run build`.

---

## Shared Context (paste at the top of every prompt)

```
CONTEXT — Winco Quote Builder (existing app, do not rebuild it).
Stack: pnpm workspaces, Node 24, Express 5, PostgreSQL + Drizzle ORM, React + Vite + wouter + TanStack Query + shadcn/ui. Apply changes to the existing codebase.

Repo conventions you MUST follow:
1. Contract-first API. The source of truth is lib/api-spec/openapi.yaml. The typed React client and Zod schemas are generated from it. Whenever you change any request/response shape or add an endpoint: update openapi.yaml first, then run `pnpm --filter @workspace/api-spec run codegen`. Server HTTP verbs must match the spec verb exactly or the generated client 404s with no type error.
2. drizzle-kit push is disabled in this repo. To add a database column you MUST do BOTH: (a) add it to the Drizzle schema in lib/db/src/schema/*.ts, and (b) add an idempotent `ALTER TABLE "<table>" ADD COLUMN IF NOT EXISTS "<col>" <type> ...` to the boot-time DDL in artifacts/api-server/src/index.ts, following the existing ensureUserColumns / ensureLocalsColumns pattern. Do NOT enable connect-pg-simple createTableIfMissing.
3. Currency always displays with 2 decimals. Branding: charcoal #212934, gold #FCB033, Open Sans.
4. Do NOT change authentication, sessions, or access control in any of these tasks.
```

---

# PHASE 1 — Make the produced PDF/Excel look like a real Winco quote

The generated document is the deliverable, so this phase matters most. Reference: the Irby AEP Sunnyside and PAR Lick-Pedro estimates.

## Prompt 1A — Fix the quantity and rate columns
Files: lib/db/src/schema/quotes.ts, artifacts/api-server/src/index.ts, artifacts/api-server/src/lib/pricing.ts, artifacts/api-server/src/lib/documents.ts, lib/api-spec/openapi.yaml, the line-item editor page in artifacts/winco-quote-builder/src/pages.

```
Right now the produced PDF/Excel renders the "Estimated Time / Distance" column as "timeDistance × units" (e.g. "2 × 1") and the Rate column as a bare dollar amount. Real Winco quotes show a human quantity with a unit word and fold the count into the line label. Fix this.

1. Add a "unit" text column to the quote_line_items table (Drizzle schema + boot-time ADD COLUMN IF NOT EXISTS). Allowed values: "hr", "mi", "day", "day_per_crew", "week", "week_per_lineman", "each", "lump".

2. Define a display map in documents.ts:
   - hr -> quantity word "hours", rate suffix "/hr"
   - mi -> "miles", "/mi"
   - day -> "days", "/day"
   - day_per_crew -> "days", "/day/ea"
   - week -> "week" (or "weeks" when >1), "/wk"
   - week_per_lineman -> "week", "/wk/ea"
   - each -> "ea", "/ea"
   - lump -> "", "" (no suffix)

3. In documents.ts buildHtml and generateExcel, render:
   - Estimated Time / Distance cell = timeDistance formatted + " " + quantity word (e.g. "20 hours", "2000 miles", "4 days", "1 week", "18 hrs min/week").
   - Rate cell = "$" + rate (2 decimals) + rate suffix (e.g. "$2,150.40/hr", "$298.20/day/ea", "$14,929.60/wk/ea").
   - When units > 1, append the count to the line label as "(x{units} {noun})" where the noun comes from the line (Crew, Truck, Lineman, etc.). Do not change the math: extension stays timeDistance × units × rate.

4. In pricing.ts STANDARD_SHARED_OUTLINE, set the correct unit on each generated line and write labels that match the Winco format, e.g. "Aircraft Mobilization / Demobilization" (hr), "Truck Mobilization / Demobilization (x{n} Truck)" (mi), "Per Diem / Lodging (x{n} Crew)" (day_per_crew), "Linemen Travel Wages (x{n})" (hr), "Aircraft Weekly Rate" (week), "Aircraft Hourly Rate" (hr, with "18 hrs min/week" note), "Per Diem / Lodging (x{n} Crew)" (day_per_crew), "Onsite Truck Expense (x{n} Truck)" (mi), "Linemen Rate (x{n}) (Assumes 6 days/week)" (week_per_lineman), "Trailer & Tooling" (week).

5. Add a "unit" field to the add/update line-item request bodies in openapi.yaml and expose a unit dropdown in the line-item editor UI. Run codegen.

Acceptance: a produced quote shows "20 hours / $2,150.40/hr", "2000 miles / $5.25/mi", "Per Diem / Lodging (x6 Crew) / 4 days / $298.20/day/ea", matching the look of the sample quotes.
```

## Prompt 1B — Duration-aware project total
Files: lib/db/src/schema/quotes.ts, artifacts/api-server/src/index.ts, artifacts/api-server/src/lib/documents.ts, openapi.yaml, quote workspace page.

```
The produced PDF always prints an "Estimated Project Total (year)" banner. That is wrong for TBD-duration quotes. On the real samples: PAR (one week, known) shows a single project total; Irby (duration TBD) shows NO project total, only the per-year mob total and weekly total.

1. Add a boolean column "show_project_total" to quotes (Drizzle schema + boot-time ADD COLUMN IF NOT EXISTS), default true. When a quote is created or its dates change: set it to true if weeksOnProject is known (> 0), false if duration is TBD/unset.

2. Add a "Show project total" toggle on the quote workspace so the PM can override it. Add the field to the update-quote body in openapi.yaml and run codegen.

3. In documents.ts: only render the project-total banner when show_project_total is true. When true and there is a single year, render one "Estimated Project Total: $X" (mob + weekly × weeks) at the bottom, matching PAR. When false, render per-year mob and weekly subtotals only and no grand total, matching Irby. Do the same in the Excel output.

Acceptance: rebuilding Irby (TBD) shows no project total; rebuilding PAR (one week) shows a single Estimated Project Total equal to mob + weekly.
```

## Prompt 1C — Header block fidelity (Prepared For, Duration, Aircraft)
Files: artifacts/api-server/src/lib/documents.ts.

```
Correct the document header to match the Winco samples.

1. "Prepared For" should display the contact person (quote.contactName), not the company. The schema already stores contactName but the document renders quote.customer. Use contactName, falling back to customer only if contactName is empty. Keep the customer company name/logo in the "Prepared For" box on the right.

2. Add a "Duration" row to the project meta table (quote.duration), placed between Date Range and Work Procedure, matching the samples.

3. In the meta block, show the customer-facing aircraft as quote.aircraftRequested (e.g. "MD500"). Do not show the internal per-aircraft weeks/hours summary in the customer header; keep weeks and flight hours only in the line items.

Acceptance: the header reads Prepared For: <contact name>, and includes Duration; the aircraft row shows the simple requested aircraft.
```

## Prompt 1D — Real default Estimate Details bullets and a signatory selector
Files: artifacts/api-server/src/routes/quotes.ts (create), artifacts/api-server/src/lib/documents.ts, lib/db/src/schema/quotes.ts, artifacts/api-server/src/index.ts, openapi.yaml, quote workspace page.

```
Two fixes.

A) Estimate Details defaults. When a quote is created, pre-fill quote.estimateDetails with the real Winco bullets so the PM does not retype them (keep them editable):
   - "Customer is responsible for selecting and seeking necessary approval for all landing zones for use by the helicopter and required aviation crew."
   - "Customer is also responsible for ensuring that the landing zone is free of dirt and debris that could cause damage to aviation equipment."
   - "Winco to provide one helicopter, pilot, mechanic, linemen if requested, and necessary support vehicles to support {workProcedure or 'the project'}."
   The third bullet's closing phrase should reflect the quote's work procedure (e.g. "support new build", "support various construction"). Also replace DEFAULT_DETAILS in documents.ts with these same three bullets as the fallback.

B) Signatory selector. Add quote columns signatory_name, signatory_title, signatory_entity (text) — Drizzle schema + boot-time ADD COLUMN IF NOT EXISTS — and add them to the update-quote body in openapi.yaml (run codegen). In the quote workspace, add a "Signatory" dropdown with presets:
   - Trever Walker / President / Winco, Inc.
   - Seth Gunsauls / President / Quanta Aviation Services
   plus a free-text option. In documents.ts, render the signature block with the chosen signatory name, title, and entity on one side and "Issued By: {issuedBy}" on the other, replacing the generic "Winco / QASG President" text.

Acceptance: a new quote opens with the three Winco bullets pre-filled, the third matching the work procedure; the produced PDF signature block shows the selected named president and entity.
```

---

# PHASE 2 — Speed and safety for the PM building the quote

## Prompt 2A — Crew size, lineman count, and truck count as first-class fields
Files: lib/db/src/schema/quotes.ts, artifacts/api-server/src/index.ts, artifacts/api-server/src/lib/pricing.ts, openapi.yaml, new-quote and quote-workspace pages.

```
Today crew size (6), lineman count (4), and truck count (3) are hardcoded as units inside the line generator, so a PM must hand-edit several lines and can produce an internally inconsistent quote (e.g. per diem says x6 Crew but linemen say x3). Make them quote-level inputs that drive generation.

1. Add integer columns crew_size (default 6), lineman_count (default 4), truck_count (default 3) to quotes (Drizzle schema + boot-time ADD COLUMN IF NOT EXISTS). Add them to the create- and update-quote bodies in openapi.yaml and run codegen.

2. Add three numeric inputs to the New Quote form and the quote workspace header.

3. In pricing.ts generateStandardLines, drive the units from these fields: per-diem lines (mob and weekly) units = crew_size; lineman travel and weekly linemen lines units = lineman_count; truck mob and onsite-truck lines units = truck_count. Fold the counts into the labels as in Prompt 1A.

Acceptance: setting crew size 5 / linemen 3 / trucks 3 and regenerating updates every affected line consistently and the totals recompute, matching the PAR sample's x5 Crew / x3 Linemen.
```

## Prompt 2B — Tune the mob/demob default quantities to Winco norms
Files: artifacts/api-server/src/lib/pricing.ts.

```
The auto-generated mob/demob quantities start far from Winco's typical values, so a PM edits every line. Update the defaults in STANDARD_SHARED_OUTLINE to match the firm's standard assumptions (still fully editable afterward):
   - Aircraft Mobilization / Demobilization: 20 hours
   - Truck Mobilization / Demobilization: 2000 miles, units = truck_count
   - Per Diem / Lodging (mob): 4 days, units = crew_size
   - Linemen Travel Wages: 32 hours, units = lineman_count
   - Per Diem / Lodging (weekly): 7 days, units = crew_size
   - Onsite Truck Expense (weekly): 100 miles/day basis, units = truck_count (keep current weekly handling)
   - Linemen Rate (weekly): 1 week, units = lineman_count
   - Trailer & Tooling: 1 week

Acceptance: a freshly generated standard quote, before any editing, closely matches the shape and quantities of the sample mob and weekly tables.
```

## Prompt 2C — Duplicate quote
Files: artifacts/api-server/src/routes/quotes.ts, openapi.yaml, quotes list and quote workspace pages.

```
PMs build a new quote from a similar past one (e.g. next year's version, or a similar scope). Add a duplicate action.

1. Add endpoint POST /quotes/:id/duplicate. It deep-copies the quote row, its quote_aircraft rows, quote_line_items, and quote_lineman_detail into a new quote. The new quote: gets a fresh quoteNumber (WQ-{startYear}-{id}), status "draft", dateIssued cleared (or set to today), and no produced documents. Return the new quote envelope. Add the endpoint to openapi.yaml and run codegen.

2. Add a "Duplicate" button on the quotes list (per row) and in the quote workspace, navigating to the new draft.

Acceptance: duplicating a quote produces an editable draft with all aircraft, line items, and lineman detail copied and a new quote number.
```

## Prompt 2D — Customer and contact autocomplete
Files: artifacts/api-server/src/routes/quotes.ts, openapi.yaml, new-quote page.

```
Repeat customers (e.g. AEP work) currently require re-typing the customer and contact each time. Add lightweight memory.

1. Add endpoint GET /quotes/customers that returns the distinct set of {customer, contactName, contactEmail, contactPhone} from existing quotes, most recent first. Add it to openapi.yaml and run codegen.

2. On the New Quote form, make the Customer field an autocomplete backed by that endpoint. When the PM picks an existing customer/contact, prefill contactName, contactEmail, and contactPhone (still editable).

Acceptance: typing a known customer suggests prior contacts and fills their details on selection.
```

## Prompt 2E — Choose email attachments (PDF only by default)
Files: artifacts/api-server/src/routes/quotes.ts, openapi.yaml, the email dialog in the quote workspace.

```
The email step always attaches both the PDF and the Excel. Customers usually get the PDF only.

1. Add an "attachments" field to the EmailQuoteBody in openapi.yaml: an array of "pdf" and/or "xlsx", default ["pdf"]. Run codegen.

2. In the /quotes/:id/email handler, attach only the document types listed in attachments.

3. In the email dialog, add checkboxes for PDF and Excel, with PDF checked and Excel unchecked by default.

Acceptance: sending a quote with defaults attaches only the PDF; the PM can opt to include the Excel.
```

---

# PHASE 3 — Pricing behavior that affects the dollars

## Prompt 3A — Keep the weekly table a true per-week snapshot
Files: artifacts/api-server/src/lib/quotePreview.ts, artifacts/api-server/src/lib/pricing.ts, artifacts/api-server/src/lib/documents.ts.

```
On the Winco samples the "Customer Project Weekly Rate" table is a per-week snapshot: every line is shown at one week, and the customer applies their own duration. Today the aircraft weekly/hourly lines bake the project weeks into the line (weeksApplied=true) while per diem, linemen, and trailer are shown at one week, so for any job longer than one week the weekly table mixes per-week and full-duration values and "Estimated Weekly Total" stops being a real weekly number. There are also two separate "weeks" values (per-aircraft weeksOnProject and the quote's weeksOnProject) that can disagree.

Change the behavior so:
1. All weekly-section lines display at one week in the weekly table (do not bake project weeks into the displayed extension).
2. Use a single project duration (quote.weeksOnProject) as the multiplier for the project total only.
3. Compute Estimated Project Total = mob total + (per-week weekly subtotal × weeks), matching PAR.
4. Resolve the dual-weeks issue: drive the weekly multiplier from the quote's project duration. If you keep per-aircraft weeks for multi-aircraft jobs, show each aircraft's weekly and hourly lines at a per-week rate and multiply by that aircraft's weeks only in the project total, never in the weekly-table display.

Acceptance: for a 10-week job, the weekly table shows true one-week figures, "Estimated Weekly Total" is a real weekly number, and the project total equals mob + weekly × 10. A one-week job (PAR) is unchanged.
```

## Prompt 3B — Allow a 0% lineman margin
Files: artifacts/api-server/src/lib/pricing.ts.

```
In computeLineman, the line `const margin = targetMargin > 0 && targetMargin < 1 ? targetMargin : 0.25;` silently turns a 0% target margin into 25%. A true cost-passthrough (0%) should be allowed. Change the guard so margin 0 is honored (sell = cost), and only fall back to the 0.25 default when the value is invalid (negative or >= 1, i.e. not a usable fraction). Use a clamp like: if targetMargin is a number with 0 <= targetMargin < 1, use it; otherwise default to 0.25.

Acceptance: a lineman crew built with a 0% target margin produces sellPerHr equal to costPerHr.
```

---

## Suggested order and why
1. **1A, 1B, 1C, 1D** first. These are what make a produced quote look like the real thing, so they unblock putting it in front of a customer.
2. **2A, 2B** next. Crew/lineman/truck inputs plus tuned defaults remove most of the per-quote editing and the consistency risk.
3. **2C, 2D, 2E**. Quality-of-life that compounds over many quotes.
4. **3A, 3B** last. 3A is the most involved change and only bites on multi-week jobs; do it deliberately and test against a long-duration scenario.
