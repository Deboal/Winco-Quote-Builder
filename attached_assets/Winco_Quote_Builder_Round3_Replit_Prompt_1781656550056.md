# Winco Quote Builder — Round 3 Update Prompt (Replit Agent)

**Incremental update to the EXISTING app — do not rebuild.** Round 2 landed well: the rate model is generalized and there are now two annual schedules under **Rates & Pricing → Rate Schedules** ("Winco Standard 2026-2035 v1" [DEFAULT] and "Irby / OGE Arklahoma 2027-2028"). This round adds the ability to **create brand-new rate schedules from scratch** and make them **selectable when building a quote**, plus three settled pricing decisions. Keep all existing functionality, roles, audit logging, extract/load, and the Winco-branded output intact.

Everything inside the fenced block is the copy-paste prompt for Replit Agent.

---

```
# Winco Quote Builder — Round 3 Updates

Modify the existing application. Migrate the database; do not reset it.

## 1. Rate Schedule Manager — create new schedules from scratch (primary change)

Today, under Rates & Pricing → Rate Schedules, an admin can view, edit, clone, extend, and delete EXISTING schedules. Add a first-class flow to CREATE A NEW schedule from scratch, not only by cloning.

Add a "New Rate Schedule" button at the top of the Rate Schedules list. It opens a creation flow with:

- **Schedule settings**: Name (required, unique), Description, Active toggle, "Set as Default" toggle (only one schedule may be DEFAULT at a time; setting a new default clears the old one).
- **Starting point** (pick one):
  1. Blank — define items and years from scratch.
  2. Clone an existing schedule — copies its item set and values into the new schedule as a starting point.
  3. Seed from a base year + escalators — enter base-year values per item and an escalator, and the grid auto-fills forward.
- **Year coverage**: choose a start year and an end year. A schedule may cover a SINGLE year (start year = end year) up to any range. Do NOT force coverage out to 2035 or any fixed end. The grid renders exactly the chosen years.

### Item rows
A schedule holds a set of line items (rows). Allow the admin to add, rename, reorder, and remove items. Each item has:
- a label (e.g., "Lineman ST", "Weekly AC", "Per Diem / Lodging"),
- a unit label shown under the name (e.g., per hour, per week, per day, per mile, per day per crew),
- a type:
  - **Entered**: the admin types the value for each year (optionally auto-filled by an escalator and then overridable cell-by-cell).
  - **Derived**: computed from another item in the same schedule by a formula. Preserve the existing greyed/derived display with the formula caption shown under the item name. Support at least these derivations, which the standard schedule already uses:
    - Lineman DT = Lineman ST x 2
    - Trailer / Day = Trailer & Tooling (weekly) / 7
    - Linemen 6-10 week = (Lineman ST x 40) + (Lineman DT x 20)
    - Blended hourly (18 hr min) = (Weekly AC + AC Hourly x 18) / 18
  Let the admin choose the base item and the operation/factor for a derived row. Derived cells recompute automatically when the base item changes and are not directly editable.

### Grid editing
The per-year grid is the main interaction and must be easy to manipulate:
- Any Entered cell is directly editable.
- Provide an optional per-item escalator (e.g., 5%) that fills the row forward from the first populated year; after auto-fill, any individual cell can still be overridden manually (the standard schedule mixes typed early-year labor values with escalated later years — support that pattern).
- Derived rows display computed values and update live.

### Validation
- Name must be unique and non-empty.
- At least one year and at least one Entered item.
- All Entered cells numeric; derived items must reference a valid base item.
- Enforce the single-DEFAULT rule.

Keep the existing Edit Settings / Clone Schedule / Extend One Year / Delete Schedule actions on each schedule unchanged.

(Minor: the section is titled "Standard Rate Schedules" but already holds non-standard schedules like Irby/OGE. Rename the section heading to "Rate Schedules" so newly created schedules of any kind fit naturally.)

## 2. Make every schedule selectable when building a quote

- When an estimator builds a quote, the rate-schedule selector must list ALL Active schedules (Winco Standard, Irby/OGE, Brink, and any newly created schedule), with the DEFAULT schedule preselected.
- Only Active schedules appear in the selector. Inactive/archived schedules are hidden but retained.
- The selected schedule drives the line-item rates for the quote's project year. If the selected schedule does not cover the quote's project year, show a clear error to the estimator and block rate resolution rather than extrapolating (consistent with the existing no-extrapolation rule).
- The line items offered on the quote follow the selected schedule's item set. If a schedule omits an item, that line is simply not offered for that schedule.

## 3. Add the "Brink" schedule

Create a new schedule named "Brink" via the new manager, built on the same annual per-year basis as the standard schedule (Active, not Default). Seed it as an editable placeholder with the standard item set so the structure is in place; do NOT invent Brink rate values — leave the cells for an admin to populate from the authoritative Brink pricing. It must appear in the quote rate-schedule selector once Active.

## 4. Per diem default (settled)

In the Config tab: default per diem to AUTO-APPLY and default the day count to 7. The day count must be override-able per quote on the Crew tab. This applies to standard rate-schedule quotes only; the Large Project path is unaffected (per diem is not a separate line there).

## 5. Large Project basis transparency (settled — no re-baseline)

Do not re-baseline the Large Project cost basis. Keep the current 2024 cost basis escalated 5% per year with the corporate target margin applied. On the Large Project tab, add two visible admin fields for transparency:
- "Cost basis as of" date.
- "Basis note" free-text (e.g., a short line tying the basis to historical large projects / SunZia).
These are display/record-keeping only and must NOT print on the customer document. Margin and cost basis remain hidden from customer output.

## 6. Standard infrastructure (keep intact)
- Audit-log every mutation in this round: schedule create/edit/clone/extend/delete, item add/edit/remove, per-year value changes, per-diem config changes, and Large Project basis-note edits — capturing user, table, record, previous value, new value.
- Database extract must include the rate-schedule tables (schedules, schedule items, and per-year values) and the new config/basis fields; the load must restore them. Re-verify extract/load after this round.
- Update the user-facing help guide with a short "Creating a new rate schedule" section (name it, set coverage including single-year, add/derive items, fill the grid, mark Active, and it becomes selectable on quotes).
- Role gating unchanged: schedule creation and editing are Administrator-only under Rates & Pricing; estimators only select schedules when building quotes.

## 7. Acceptance criteria
- An admin can create a brand-new schedule from scratch (blank, cloned, or escalator-seeded) with a custom name, custom item set, and any year range including a single year.
- Derived items (DT = ST x 2, Trailer/Day = wk/7, Linemen 6-10 wk = (ST x 40)+(DT x 20)) compute correctly and update when their base item changes.
- A newly created Active schedule appears in the quote rate-schedule selector; the DEFAULT is preselected.
- Selecting a schedule that does not cover the project year shows a clear error and does not extrapolate.
- "Brink" exists as a selectable placeholder schedule with no invented values.
- Per diem auto-applies at 7 days by default and is override-able per quote; Large Project is unaffected.
- Large Project shows a "Cost basis as of" date and "Basis note" in admin only, never on the customer document.
- Extract/load roundtrips all schedule tables and the new fields.
```

---

## Notes for you (not part of the prompt)

- **The single-year-schedule requirement is the one most likely to break the current build** — the existing schedules are all multi-year grids, so the year-coverage picker and the "schedule doesn't cover this project year" error path are the two things worth eyeballing first when this comes back.
- **Brink stays a placeholder.** Same call as last round, and it's the right one: the authoritative rate file you sent is the standard schedule only — there's no Brink data in it — so anything seeded would be fabricated. Ross's Brink pricing goes straight into the new manager once you have it.
- **Section rename ("Standard Rate Schedules" → "Rate Schedules")** is cosmetic; flagged it because Irby/OGE and Brink already make the "Standard" label misleading. Drop that line if you'd rather not touch it.
- I left the **round-2 quick tweaks** (crew carry-forward, IBEW scroll, signatures, customer logo) out of this prompt since those were already queued. If any didn't make it into the build, say so and I'll fold them back in.
