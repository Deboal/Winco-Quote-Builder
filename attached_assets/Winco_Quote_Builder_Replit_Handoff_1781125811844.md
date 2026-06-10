# Winco Quote Builder — Replit Hand-off

**Prepared for:** Replit Agent build of the comprehensive Winco Powerline quoting application (successor to Trevor's HTML Lineman Rate Tool v1).
**Owner:** Alex Debord, CFO, Quanta Aviation Services.
**Source material:** Trevor's v1 HTML tool, the V2 lineman calculator, the Large Project Pricing Calculator (Aug 25), the 2026 and 2027 Winco project estimate PDFs (PAR Lick-Pedro, Irby AEP Sunnyside), and the Winco email thread (Trevor / Michelle / Ross / Alex, June 10 2026).

## How to use this document
Everything inside the fenced block under **"REPLIT AGENT PROMPT"** is the copy-paste prompt. It is written to be self-contained. The **Appendices** after it hold the real rate data and layout detail to paste into the rate-management tables and to hand the agent as reference. Read the **Open Items** section last; it lists the few things that still need a human decision or a missing file before this goes live.

---

# REPLIT AGENT PROMPT

```
# Winco Quote Builder

## Overview
Build a web application that lets Winco Powerline Services build, confirm, and produce customer project estimates (quotes) for helicopter-supported powerline construction. The app replaces a manual Excel/PDF process. An estimator selects a pricing path, builds the quote from editable rate-driven line items (optionally including a per-local lineman build), confirms everything on a review screen, and exports a finished quote as BOTH a PDF and an Excel file that match Winco's existing estimate format. All rate tables are year-driven and admin-editable, with full version history.

## Primary users
Winco estimators and project managers (Ross Palubeski and team), Winco operations (Michelle Bruhn) who maintains the rate and per-local tables, and Winco/QASG leadership. Hosted as a QASG internal application.

## Tech Stack
- Backend: Node.js with Express
- Database: PostgreSQL
- Frontend: React
- PDF generation: a server-side HTML-to-PDF renderer (e.g., Puppeteer) so the PDF matches a styled HTML template exactly
- Excel generation: a server-side xlsx writer (e.g., ExcelJS) with cell formatting
- Authentication: session-based with role management

## User roles (three tiers)
- **Administrator**: full access including the admin console, user management, database tools, audit logs, and all rate-table editing.
- **Estimator**: builds, edits, and produces quotes; can edit per-quote inputs and line items; can see and set margin inputs that are NOT shown on customer output; cannot access the admin console.
- **Viewer**: read-only access to quotes and produced documents.

## CORE FEATURES

### 1. Quote workflow
A guided, multi-step flow with a final review-and-confirm screen before any document is produced:
  1. **New quote header**: customer name, contact name, contact email, contact phone, customer logo upload (see feature 6), project name, owner, aircraft requested, date range, duration, work procedure, issued-by (Winco PM), Winco contact email/phone, date issued, and project year(s). A project may span more than one calendar year; allow selecting a start year and a number of years so the document can render consecutive annual rate tables (the example Irby quote shows 2027 and 2028 side by side).
  2. **Pricing path selection** (required, drives the rest of the flow):
     - **Standard Rate Schedule** (default): itemized, vetted rate card. Builds the full Mobilization/Demobilization and Customer Project Weekly Rate tables exactly like the example PDFs.
     - **Large Project Pricing**: all-in aircraft hourly/weekly rate from the large-project engine (feature 3). In this path there are NO ancillary build items (no separate mob/demob, per diem, truck, trailer/tooling lines). Linemen MAY still be added via the Lineman Rate Builder (feature 4).
  3. **Line item build** (feature 5): the app pre-populates the default outline of line items for the chosen path and year; the estimator edits quantities/time/distance, can modify rates, and can add or remove items.
  4. **Lineman build** (optional, feature 4): add a per-local lineman crew that flows into the quote as line items.
  5. **Review and confirm (calculation preview)**: a single screen that shows the full math before anything is produced, so a PM can confirm the quote is right. For every line item display: the source (which rate schedule and year, or "large-project: aircraft / margin tier", or "lineman builder"), the rate as applied, the quantity, the unit count, and the resulting extension to two decimals, with any project-level rate override clearly marked. Show section subtotals (Estimated Total, Estimated Weekly Total) and the Estimated Project Total exactly as they will appear on the output. For multi-year projects, show each year's block. For lineman builder lines, expose the breakdown (wage, fringes, burden, margin) on demand. Nothing is exported until the estimator confirms on this screen, and inline edits are allowed here with the totals recomputing live.
  6. **Produce documents**: generate the PDF and Excel, store them against the quote, and offer download.

### 2. Standard Rate Schedule engine (fully editable, versioned, per-project overridable)
The standard path is driven by named **rate schedules** stored in the database, not in code. The seed schedule is the authoritative 2026-2035 table in Appendix A1. Requirements:
  - A rate schedule is a named, versioned object (e.g., "Winco Standard 2026-2035 v1"). It holds an explicit value for every item and every year. Every value is editable by an Administrator or Estimator from the Rate Management screen, and every edit is version-stamped and audit-logged.
  - **Create and clone**: a user can create a brand-new rate schedule from scratch or clone an existing one as a starting point. Multiple schedules can coexist (e.g., a customer-specific or region-specific schedule).
  - **Per-project override**: when a quote is built, it binds to a chosen rate schedule AND takes a snapshot of the rates it uses. The estimator can modify any rate for that project on the quote itself without changing the master schedule. The produced document and the stored quote record exactly which schedule and which (possibly overridden) values were used.
  - **Year handling**: each item carries an explicit per-year value (do not store only a base rate plus escalator). Provide an "extend/generate year" helper that proposes the next year's values using the escalation rules in Appendix A1 (5.0% for aircraft and logistics; the explicit CBA labor values through 2029 then 5.0% for Lineman ST; Lineman DT = ST x 2; Linemen 6-10 weekly = ST x 80; Trailer/day = Trailer/wk / 7), but the generated values are then editable and stored explicitly.
  - **Default standard line items** map to the schedule columns per the Appendix A1 mapping, grouped into the two output tables:
    - Mobilization / Demobilization Requirements: Aircraft Mobilization/Demobilization (per hour), Truck Mobilization/Demobilization per truck (per mile), Per Diem/Lodging per crew member (per day), Lineman Travel Wages per lineman (per hour).
    - Customer Project Weekly Rate (Assumes 6-10s): Aircraft Weekly Rate (per week), Aircraft Hourly Rate (per hour, 18 hr/week minimum note), Per Diem/Lodging per crew member (per day), Onsite Truck Expense per truck (per mile), Linemen Rate per lineman assuming 6 days/week (per week, from the Linemen 6-10 column or a live Lineman Builder line), Trailer & Tooling (per week or per day).
  - Each item row captures an "Estimated Time / Distance" quantity and a unit count (x3 trucks, x6 crew, x4 linemen). Extension = quantity x units x rate, to two decimals.

### 3. Large Project Pricing engine
Stored as: a base-year (2024) cost basis per aircraft (hourly cost and weekly cost), an Annual Inflation factor (default 5.0%), and a set of corporate Target Margin tiers (0%, 12.5%, 15%, 17.5%, 20%). See Appendix A2 for seed values.
  - Escalate each aircraft's base cost forward to the selected project year by the Annual Inflation factor (compounded per year from 2024).
  - Apply the selected corporate Target Margin: **sell rate = escalated cost / (1 − margin)**, for both the hourly and weekly figure.
  - The corporate margin is provided to Winco by Quanta corporate; it is an Estimator/Admin input and is used to derive the customer-facing aircraft rate. Do NOT print the margin or the underlying cost on the customer document. The customer document shows only the resulting hourly/weekly aircraft rate.
  - Aircraft list: UH-60, Bell 407, CH-47, MD530, Bell 212, A-Star (allow Admin to add/edit).
  - In this path the quote line items are: the all-in aircraft weekly and/or hourly rate, plus any optional lineman build. No mob/demob, per diem, truck, or trailer/tooling lines are added.

### 4. Lineman Rate Builder (embedded module)
Port the logic of the existing V2 lineman calculator. This module builds a fully-loaded billable lineman rate from union wage, fringes, payroll burden, and a target margin, per local, and feeds the result into the quote as line items.
  - **Per-local configuration**: each IBEW local stores its own wage and fringe set (Health & Welfare/LineCo, NEAP with a flat-vs-percent type, HRA, LTD, JATC/AT, other flat, other percent), an effective date, a source citation, and its own Overtime schedule. Provide an obvious, dedicated "Locals" management screen where a user can pick a local and edit its rates and OT schedule and save them. (This was a specific gap in v1: there was no visible place to maintain per-local templates.)
  - **Overtime schedule per local**, configurable, with these fields: mode (daily or weekly40-FLSA), daily straight threshold, OT multiplier, daily double-time threshold, DT multiplier, Saturday multiplier, Sunday multiplier, Holiday multiplier. The default OT schedule for every local is: **1.5x after 8 hours, 2x after 16 hours, Saturday 1.5x, Sunday 2x, Holiday 2x, daily mode** (this is the Winco-confirmed default from Michelle Bruhn; do not seed 2x-after-12).
  - **Override**: when building a specific quote, the estimator can override a local's configured OT schedule for that quote only without changing the saved default. Saving from the Locals screen promotes a change to the local's new default.
  - **Payroll burden**: FICA Social Security (6.2% to the annual wage base), FICA Medicare (1.45%), FUTA and SUTA entered as blended EFFECTIVE rates (because they cap on the first several thousand dollars of wages, the nominal percentage overstates them), Workers Compensation computed on STRAIGHT-TIME wages only (most states rate WC on straight time, not the overtime premium), plus optional General Liability percent and other-burden percent. All burden values are Admin-editable.
  - **Crew classifications**: Foreman, Journeyman Lineman, Apprentice (default wage factor about 0.70 of journeyman), Groundman/Operator; editable quantities and wage factors.
  - **Pricing**: target margin per classification, defaulting to 25%. Surface a clear distinction between margin and markup (25% margin equals 33.3% markup; do not let a 100% markup masquerade as the target). Allow an optional tooling-cost-per-hour add-on layered into the rate build so that a tooling recovery is itemized as cost rather than buried in margin.
  - **Per diem**: optional per-day, per-lineman line with a "mark up per diem?" toggle (default off, pass-through at cost).
  - Output: a weekly lineman cost, sell, and realized margin per classification, and a crew total, that flow into the quote.

### 5. Line item editor (outline items, modify, add, 2-decimal extensions)
  - For the chosen pricing path and year, pre-populate the standard outline of line items with computed rates.
  - Every line item is editable: label, the estimated time/distance value, the unit count (e.g., number of trucks, crew, linemen), and the rate.
  - The estimator can add custom line items and remove items that do not apply.
  - Each row shows a **calculated extension = quantity x units x rate, displayed to two decimal places**. Section subtotals and the project total also display to two decimals.
  - Group line items into the same sections the customer document uses (Mobilization/Demobilization, Customer Project Weekly Rate, and, when present, a Lineman section).

### 6. Customer logo upload
  - On the quote header, allow uploading a customer logo image (PNG/JPG). Store the image associated with the quote.
  - Place the uploaded logo in the "Prepared For:" box at the top right of the produced PDF and Excel, matching the example estimates (which show the customer's logo, e.g., Irby or PAR, in that box).
  - Validate file type and size; show a preview before producing the document.

### 7. Document generation (PDF + Excel, Winco format)
Produce BOTH a PDF and an Excel workbook for each quote, formatted as close as possible to the attached Winco example estimates. See Appendix A3 for the full layout and Appendix A4 for the terms text. Key requirements:
  - **Header band** on every page: Winco logo at top left; company address block at top right (WINCO POWERLINE SERVICES / 22300 YELLOW GATE LANE NE / AURORA, OR 97002 / 503.678.6060 / WWW.WINCOSERVICES.COM); an "A QUANTA SERVICES COMPANY" sub-band; a Winco footer band.
  - **Title**: "20XX PROJECT ESTIMATE" using the project year.
  - **Prepared For box** (top right) containing the uploaded customer logo.
  - **Prepared-For metadata table**: Prepared For, Contact Email, Contact Phone, Issued By, Winco Contact Email, Winco Contact Phone, Date Issued.
  - **Project metadata table**: Project, Owner, Aircraft Requested, Date Range, Duration, Work Procedure.
  - **Estimate Details** bulleted list (three standard bullets, editable per quote).
  - A highlighted **year banner** before each annual rate block.
  - **Mobilization / Demobilization Requirements** table with columns: Item | Estimated Time / Distance | Rate | Total; footer row "Estimated Total".
  - **Customer Project Weekly Rate (Assumes 6-10s)** table with the same columns; footer row "Estimated Weekly Total Assumes 6-10's".
  - Optional **Estimated Project Total** line (mobilization total plus weekly total times number of weeks).
  - If the project spans multiple years, render a separate set of tables per year, each with its own year banner and escalated rates.
  - All currency to two decimals. Gray section-header rows and the Winco gold/orange accent matching the examples.
  - **Terms / disclaimer page** with the confidential boilerplate (Appendix A4), including the federal excise tax note, the per-diem direct-bill threshold (make the dollar threshold a configurable field; the examples show 255.00 and 284.00 in different years), the "Quotes are aligned with Quanta target margins" line, the IS-BAO maintenance-day clause, the weather/preposition contingency clause, and "Estimate valid for 30 days from issuance."
  - **Signature block**: issued-by PM and a Winco/QASG president signature line.
  - The Excel version should carry the same content and section structure with clean formatting (bold headers, currency formats to two decimals, the logo placed in the header area), so a quote drops straight into a workbook.

### 8. Rate management (admin-editable, year-versioned)
All rate inputs live in editable database tables, not in code:
  - **Standard rate schedules** (named, versioned, cloneable; full per-year-per-item values), per Appendix A1 and feature 2.
  - **Large-project cost basis** by aircraft, the Annual Inflation factor, and the Target Margin tiers (Appendix A2).
  - **Lineman locals** (per-local wage, fringes, OT schedule, effective date, source) and the **burden config** (Appendix A3 and the separate Locals data set).
  - Every change is version-stamped and written to the audit log with before/after values, so a quote can always be tied to the rate version in effect when it was produced.

## DATA MODEL

### users
- id (pk), name, email, password_hash, role (Administrator | Estimator | Viewer), active (bool), created_at, updated_at

### aircraft
- id (pk), name, active (bool)

### rate_schedules
- id (pk), name (e.g., 'Winco Standard 2026-2035 v1'), description, is_default (bool), active (bool), created_by, created_at, updated_at

### rate_schedule_items
- id (pk), schedule_id (fk), item_key, label, section (mobdemob | weekly), unit (per_hour | per_mile | per_day_per_crew | per_week | per_week_per_lineman | per_day), min_note (text, nullable), sort_order (int), derived_rule (text, nullable, e.g., 'lineman_dt = lineman_st x 2', 'linemen_6_10 = lineman_st x 80', 'trailer_day = trailer_wk / 7')

### rate_schedule_values
- id (pk), schedule_item_id (fk), year (int), rate (numeric)  — one explicit, editable value per item per year

### pricing_config
- id (pk), annual_inflation (numeric, default 0.05, used only by the extend-year helper), per_diem_directbill_threshold (numeric), effective_date, created_by, created_at

### large_project_cost_basis
- id (pk), aircraft_id (fk), base_year (int, default 2024), hourly_cost (numeric), weekly_cost (numeric), source (text), updated_at, updated_by

### margin_tiers
- id (pk), label (e.g., '12.5%'), margin (numeric), is_default (bool)

### locals
- id (pk), local_number, name, agreement, region, hw (numeric), neap_type (flat | pct), neap_amount (numeric), hra (numeric), ltd (numeric), jatc (numeric), other_flat (numeric), other_pct (numeric), ot_config (jsonb: {mode, dailyReg, otMult, dailyDT, dtMult, satMult, sunMult, holMult}), verified (bool), effective_date, source (text), notes (text), updated_at, updated_by

### burden_config
- id (pk), fica_ss (numeric, 0.062), fica_ss_wage_base (numeric), fica_med (numeric, 0.0145), futa_effective (numeric), suta_effective (numeric), wc_rate (numeric), wc_basis (straight_time | gross), gl_pct (numeric), other_pct (numeric), effective_date, updated_by

### classifications
- id (pk), label, wage_factor (numeric, journeyman = 1.0), sort_order, active (bool)

### quotes
- id (pk), quote_number, customer, contact_name, contact_email, contact_phone, customer_logo_path, project, owner, aircraft_requested, date_range, duration, work_procedure, issued_by, winco_contact_email, winco_contact_phone, date_issued, start_year (int), num_years (int), pricing_path (standard | large_project), rate_schedule_id (fk, nullable for large_project), margin_tier_id (fk, nullable), status (draft | confirmed | produced), rate_version_note (text), created_by, created_at, updated_at

### quote_line_items
- id (pk), quote_id (fk), year (int), section (mobdemob | weekly | lineman), label, time_distance (text or numeric), units (numeric), rate (numeric), extension (numeric, = time_distance x units x rate to 2 dp), sort_order (int), is_custom (bool)

### quote_lineman_detail
- id (pk), quote_id (fk), local_id (fk), classification_id (fk), qty (int), hours_by_daytype (jsonb), ot_config_snapshot (jsonb), fringe_snapshot (jsonb), cost_per_hr (numeric), sell_per_hr (numeric), weekly_cost (numeric), weekly_sell (numeric), realized_margin (numeric)

### quote_documents
- id (pk), quote_id (fk), type (pdf | xlsx), file_path, generated_at, generated_by

### audit_logs
- id (pk), timestamp, user_id, action (INSERT | UPDATE | DELETE), table_name, record_id, field_name, previous_value, new_value

## SECURITY AND ACCESS CONTROL
Create three levels of security: Administrator, Estimator, and Viewer.
- Administrator: full access to all features including the admin console, user management, database tools, audit logs, and all rate-table editing.
- Estimator: build, edit, confirm, and produce quotes; edit per-quote line items; see and set margin inputs that never print on customer output; no admin console.
- Viewer: read-only access to quotes and produced documents.
Implement login authentication with secure password hashing. Store user roles in the users table. The admin console is visible and accessible to Administrators only. Include session management with timeout.

## ADMIN CONSOLE
Build an admin console accessible only to Administrators, as a dedicated section with its own navigation. Include:
### Database Viewer
Browse all tables and contents in a paginated, searchable, sortable view; show column names and row counts.
### Database Extract/Load
- Extract: export the ENTIRE database (all tables, all records, including users and audit_logs) as a downloadable JSON file.
- Load: accept an uploaded JSON file and reload the database, replacing existing data, with a confirmation dialog and structure validation before executing. Must work for all tables including security and audit tables.
### Audit Logs
Display the audit log with filtering by date range, user, and table; show timestamp, user, table, record ID, field changed, previous value, and new value.
### User Management
Create, edit, and deactivate users; assign roles; soft-delete (deactivate) rather than hard-delete.
### Rate Management
Edit the standard rate card, large-project cost basis, inflation and labor escalators, margin tiers, locals, burden config, classifications, and aircraft. Every edit is version-stamped and written to the audit log.

## AUDIT LOG SYSTEM
Implement a comprehensive audit trail. The audit_logs table automatically records every INSERT, UPDATE, and DELETE across all application tables, capturing timestamp, user_id, action, table_name, record_id, field_name, previous_value (null for INSERTs), and new_value (null for DELETEs). Use application-level middleware or database triggers to capture all changes automatically. Quotes must be traceable to the rate version in effect when produced.

## HELP GUIDE
Create a help guide accessible from the main navigation for all users. Page 1: what the app does, the two pricing paths, and key terminology (mobilization/demob, weekly rate, large project pricing, lineman build, target margin vs markup). Page 2: step-by-step instructions for building a standard quote, building a large-project quote, adding a lineman crew, maintaining a local's rates, and producing the PDF/Excel. Display as a modal or slide-out panel with numbered steps.

## EMAIL INTEGRATION
Implement email capability using the Resend API with the @QASGInternal.com domain. Store the API key in the RESEND_API_KEY environment variable. Build a reusable email service module and templates for: sending a produced quote (PDF/Excel attached) to an internal recipient, and notifying an estimator when a rate table they rely on has been changed by an admin.

## UI REQUIREMENTS
- **Branding: extract Winco's brand from https://www.wincoservices.com/ and apply it to both the app UI and the generated PDF/Excel.** Pull the official logo assets and sample the exact brand colors and typography from the live site rather than approximating. Use the Winco gold/amber as the accent and a dark charcoal/near-black for header and footer bands with white text (this matches the existing estimate template; it is charcoal, not navy). Carry the "A Quanta Services Company" lockup and the "Industry Leading Precision" tagline/voice where appropriate. The estimate document layout must still match the example PDFs (Appendix A3); branding sets the colors, logo, and type, not the layout. See Appendix A5 for the asset URLs and a starting palette.
- Clean, professional interface using the extracted Winco brand.
- Responsive (desktop and tablet).
- Consistent navigation with a clear step indicator through the quote workflow.
- Loading states for document generation; user-friendly error handling.
- The review-and-confirm screen must show every extension and total exactly as it will appear on the output, to two decimals, before anything is produced.
- Currency always to two decimals throughout the app and outputs.
```

---

# APPENDICES (reference data to load into the rate tables)

## Appendix A1 — Standard rate schedule (authoritative: 2026-2035_rates.xlsx)
This is the real Winco rate schedule (single sheet "2025 - 2035"). Load it as a named, versioned, fully editable rate schedule (see feature 2). Every cell is an explicit per-year value; the 5% escalator is only the helper used to extend or generate a new year, not the stored value.

**Full schedule (all currency to two decimals):**

| Year | Mileage /mi | AC Hourly MOB /hr | Per Diem /day | Lineman ST /hr | Weekly AC /wk | AC Hourly /hr | Lineman DT /hr | Trailer /wk | Trailer /day | Linemen 6-10 /wk |
|---|---|---|---|---|---|---|---|---|---|---|
| 2025 | 4.75 | 1,950.00 | 270.00 | 160.00 | 36,750.00 | 1,575.00 | 320.00 | 2,000.00 | 285.71 | 12,800.00 |
| 2026 | 5.00 | 2,048.00 | 284.00 | 172.80 | 38,588.00 | 1,654.00 | 345.60 | 2,100.00 | 300.00 | 13,824.00 |
| 2027 | 5.25 | 2,150.40 | 298.20 | 186.62 | 40,517.40 | 1,736.70 | 373.24 | 2,205.00 | 315.00 | 14,929.60 |
| 2028 | 5.51 | 2,257.92 | 313.11 | 201.55 | 42,543.27 | 1,823.54 | 403.10 | 2,315.25 | 330.75 | 16,124.00 |
| 2029 | 5.79 | 2,370.82 | 328.77 | 217.67 | 44,670.43 | 1,914.71 | 435.34 | 2,431.01 | 347.29 | 17,413.60 |
| 2030 | 6.08 | 2,489.36 | 345.20 | 228.55 | 46,903.96 | 2,010.45 | 457.11 | 2,552.56 | 364.65 | 18,284.28 |
| 2031 | 6.38 | 2,613.82 | 362.46 | 239.98 | 49,249.15 | 2,110.97 | 479.96 | 2,680.19 | 382.88 | 19,198.49 |
| 2032 | 6.70 | 2,744.52 | 380.59 | 251.98 | 51,711.61 | 2,216.52 | 503.96 | 2,814.20 | 402.03 | 20,158.42 |
| 2033 | 7.04 | 2,881.74 | 399.62 | 264.58 | 54,297.19 | 2,327.34 | 529.16 | 2,954.91 | 422.13 | 21,166.34 |
| 2034 | 7.39 | 3,025.83 | 419.60 | 277.81 | 57,012.05 | 2,443.71 | 555.62 | 3,102.66 | 443.24 | 22,224.66 |
| 2035 | 7.76 | 3,177.12 | 440.58 | 291.70 | 59,862.65 | 2,565.90 | 583.40 | 3,257.79 | 465.40 | 23,335.89 |

**Mapping of schedule columns to quote line items:**

| Quote line item | Section | Source column | Unit |
|---|---|---|---|
| Aircraft Mobilization / Demobilization | Mob/Demob | AC Hourly MOB | per hour |
| Truck Mobilization / Demobilization (per truck) | Mob/Demob | Mileage | per mile |
| Per Diem / Lodging (per crew member) | Mob/Demob | Per Diem | per day |
| Lineman Travel Wages (per lineman) | Mob/Demob | Lineman ST | per hour |
| Aircraft Weekly Rate | Weekly | Weekly AC | per week |
| Aircraft Hourly Rate (18 hr/week minimum) | Weekly | AC Hourly | per hour |
| Per Diem / Lodging (per crew member) | Weekly | Per Diem | per day |
| Onsite Truck Expense (per truck) | Weekly | Mileage | per mile |
| Linemen Rate (per lineman, 6 days/week) | Weekly | Linemen 6-10 /wk | per week |
| Trailer & Tooling | Weekly | Trailer /wk (or Trailer /day) | per week or per day |

**Built-in relationships to preserve when a year or schedule is edited (and to display on the calc preview):**
- Escalator: Mileage, AC Hourly MOB, Per Diem, Weekly AC, AC Hourly, Trailer all step 5.0% year over year. Lineman ST is CBA-driven (about 8%/yr, explicit values) through 2029, then 5.0% from 2030; do not assume a flat labor escalator.
- Lineman DT = Lineman ST x 2.
- Linemen 6-10 weekly = Lineman ST x 80, i.e., 40 hours straight time plus 20 hours double time for a six 10-hour-day week. NOTE this is a different, more conservative convention than the daily-OT Lineman Rate Builder (feature 4), which would bill the same week as 48 straight + 12 at 1.5x. Both must be available; the PM chooses the standard-schedule lineman line or a live builder line. Flag this in Open Items.
- Trailer /day = Trailer /wk divided by 7.
- Reference only (not printed on the customer document): blended aircraft hourly = (Weekly AC + AC Hourly x 18) / 18, the 18-hour-minimum blended rate; 2026 value 3,797.78.

Per-diem direct-bill threshold is a separate configurable field (the terms pages show 255.00 in 2025 and 284.00 in 2027). Store as `pricing_config.per_diem_directbill_threshold`. The example quotes also pair the standard MD500/MD530 aircraft with these rates; the standard schedule is aircraft-agnostic (one rate set), unlike the large-project engine which is per aircraft.

## Appendix A2 — Large project pricing engine
From the Large Project Pricing Calculator (Aug 25). Five margin tiers exist as separate sheets (0%, 12.5%, 15%, 17.5%, 20%); the historical SunZia basis was priced at 12.5% margin, so 12.5% is a sensible default tier. Annual inflation is 5.0%.

**Engine:** escalate the 2024 base cost forward to the project year at 5.0%/yr compounded, then **sell = escalated_cost / (1 − target_margin)** for both hourly and weekly.

**2024 base COST per aircraft (0% margin / cost basis):**

| aircraft | hourly_cost | weekly_cost |
|---|---|---|
| UH-60 | 3,603.25 | 70,451.50 |
| Bell 407 | 1,467.375 | 37,408.00 |
| CH-47 | 9,625.00 | 72,100.00 |
| MD530 | 750.75 | 35,044.625 |
| Bell 212 | 2,167.905 | 44,835.169 |
| A-Star | 1,467.375 | 37,408.00 |

Margin tiers to seed: 0%, 12.5% (default), 15%, 17.5%, 20%. The calculator currently runs 2024 through 2030; extend the same compounding through 2035.

Worked example (MD530, 2026, 12.5% margin): 2026 cost = 750.75 x 1.05^2 = 827.70 hourly; sell = 827.70 / (1 − 0.125) = 945.95 hourly. Weekly cost 35,044.625 x 1.05^2 = 38,636.70; sell = 44,156.23 weekly. (Verify against the calculator's 12.5% sheet during build.)

## Appendix A3 — Lineman model and document layout
**Lineman model:** port the V2 calculator logic exactly. Default OT schedule for all locals is **1.5x after 8h, 2x after 16h, Sat 1.5x, Sun 2x, Hol 2x, daily mode** (Michelle Bruhn's confirmed correction; the earlier 2x-after-12 seed is superseded). Burden: FICA SS 6.2% to wage base, Medicare 1.45%, FUTA/SUTA as blended effective rates, Workers Comp on straight-time wages only, optional GL and other-burden percents. Classifications: Foreman, Journeyman (factor 1.0), Apprentice (about 0.70), Groundman/Operator. Default target margin 25% with the margin-vs-markup distinction enforced, plus an optional tooling-cost-per-hour add-on. The per-local wage/fringe/OT data set is maintained on the Locals screen and should be seeded from the existing fringe verification template (one row per local); those rates carry a verified flag and a source citation and several still require CBA verification.

**Document layout (mirror the example PDFs):** Winco header band with logo and address; "A Quanta Services Company" sub-band; "20XX PROJECT ESTIMATE" title; customer-logo "Prepared For" box top right; Prepared-For metadata table; Project metadata table; Estimate Details bullets; highlighted year banner; Mobilization/Demobilization table (Item | Estimated Time/Distance | Rate | Total, footer "Estimated Total"); Customer Project Weekly Rate table (same columns, footer "Estimated Weekly Total Assumes 6-10's"); optional Estimated Project Total; per-year repetition for multi-year projects; terms page; signature block; Winco footer band. Gray section-header rows, Winco gold accent, all currency to two decimals.

## Appendix A4 — Terms / disclaimer text (standard boilerplate)
Render on the terms page; the dollar threshold and any project-specific lines are editable per quote.

- FAA permits are not guaranteed and are subject to state and federal approval.
- Aircraft performance subject to change based on temperature and elevation.
- Winco reserves the right to bill ground run time of aircraft at the discretion of the PIC or when requested by crew foreman.
- Support vehicles subject to daily mileage versus mileage based on project needs.
- Your project may be subject to 6.25% or 7.5% federal excise taxes based on load types. Contact the office for more information.
- Winco will not be liable for delays/constraints to owner/contractor as a result of scheduled/unscheduled aircraft maintenance.
- Aircraft may require a 2-hour daily minimum on project. Winco is negotiable on weekly or monthly minimums as well.
- Estimate does not confirm aircraft availability for the date(s) listed. Contact the office to discuss availability.
- Winco reserves the right to direct bill customers overnight/per diem charges in excess of [threshold] per person, per night. Such charges will be notated with the overnight location/hotel which exceed our usually billed expense.
- Quotes are aligned with Quanta target margins.
- Winco reserves the right to take an aircraft maintenance day on jobs requiring 7 day/week availability in order to be in compliance with FAA regulations and company duty time limitations per IS-BAO.
- Any days impacted by weather conditions shall be deemed inclusive of, and shall count toward, all applicable weekly minimum requirements.
- In the event the aircraft and crew preposition early to avoid weather or other delays, additional costs may be incurred but will be communicated at the time of incursion; if significant, a small contingency may be added to the estimate total.
- Estimate valid for 30 days from issuance; rates issued are confidential to the receiver.

## Appendix A5 — Branding and assets the agent needs
**Extract Winco's branding from the live website: https://www.wincoservices.com/.** Sample exact colors, fonts, and the official logo files from the site CSS and image assets; the values below are a starting point, not a substitute for what is on the site.
- **Logo assets (pull directly from the site):**
  - Primary stacked logo: https://www.wincoservices.com/wp-content/uploads/2019/09/Winco-Services-Logo-Final-e1579121561381.png
  - Inline/wordmark logo: https://www.wincoservices.com/wp-content/uploads/2019/09/Winco-Services-in-line-1024x56.png
  - Quanta Services Company lockup: https://www.wincoservices.com/wp-content/uploads/2019/09/Quanta-Services-Company-1024x56.png
- **Palette (starting point; confirm exact hex from the site):** Winco gold/amber accent (the road-mark mark, approximately #E8A33D to #F2A900), dark charcoal/near-black bands (approximately #1A1A1A to #2B2B2B) with white text, and a mid-gray for table section-header rows (approximately #7F7F7F) as seen in the estimate template. Correct the calculator's navy to the charcoal/gold Winco palette.
- **Voice/tagline:** "Industry Leading Precision"; brand voice is precise, safety-first, "quiet professionals."
- Use the stacked logo in the document header band and the Quanta lockup in the sub-band/footer, matching the example estimates.
- **Other assets/data:** the fringe verification template (per-local seed data for the locals table). The authoritative `2026-2035_rates.xlsx` is already captured in Appendix A1.

---

# OPEN ITEMS / DECISIONS (read before building)
1. **Rate schedule loaded.** The authoritative `2026-2035_rates.xlsx` is in hand and is captured in Appendix A1. It is modeled as a fully editable, versioned schedule that can be cloned, modified, and overridden per project (per your instruction that any rate schedule can be used or changed for a given project).
2. **Margin governance (Alex's note).** Aircraft margins are heavily utilization-driven and can swing against actual flight-hour and week-assignment outcomes. The spec intentionally does NOT print margin or cost on customer output, keeps the vetted standard rate structures as the customer-facing default, and uses the large-project implied margins only to set the all-in aircraft rate. Confirm this is the intended posture.
3. **Lineman weekly convention (decision needed).** The standard schedule bills a 6x10 lineman week as Lineman ST x 80 (40h straight + 20h double-time). The daily-OT Lineman Rate Builder would bill the same week as 48h straight + 12h at 1.5x, which is lower. Both are available in the spec. Decide which is the default on standard quotes, or let the PM pick per quote and show both on the calc preview.
4. **OT default.** Set to Michelle's correction (2x after 16h). Per-local OT and the FUTA/SUTA/WC rates still require CBA verification before live bidding; that is what the fringe template is collecting.
5. **MD500 vs MD530.** The quotes say MD500; the large-project basis says MD530. The standard schedule is aircraft-agnostic. Confirm the canonical aircraft name for the large-project aircraft list.
6. **Verify-everything start.** Per Alex: at go-live, double-check every produced quote against a manual build to catch edge cases before relying on the tool. The calc preview screen is designed to make this fast.
