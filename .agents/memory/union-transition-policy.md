---
name: Union wage transition policy
description: User-approved week-start rule and saved-price boundary for union pricing.
---

The user chose “Use the week’s starting rate” when asked how to price a workweek spanning a union wage change.

**Why:** The user explicitly rejected splitting the week at the effective date. Locals can have different transition dates.

**How to apply:** Select the schedule effective at the quoted workweek’s start and keep that wage for the whole week. Apply the newer schedule at the next eligible week start. Weeks are anchored explicitly, not to Mondays or January 1. Do not assume a year identifies a unique schedule or apply a future schedule to uncovered earlier work.

Saved crew pricing is historical until explicitly reapplied; document refresh must never resolve current union rates.

**Why:** Changing a union schedule must not silently change a previously reviewed bid.

**How to apply:** Preserve saved period prices when schedules change or disappear. A cross-year week belongs to its starting year's labor period without changing aircraft/nonunion allocation.

Preserve exact standalone crew weeks when creating a quote; use explicit-weeks mode rather than silently switching to date-derived duration.

**Why:** The general quote date mode rounds to whole weeks. Union crews may deliberately include fractional weeks; changing general aircraft duration logic was explicitly out of scope.

**How to apply:** Keep reference dates informational in this flow and test preview-to-save parity with both 1.14 and 2.5 weeks. Pass raw work schedules consistently to preview and save so period-specific OT rules resolve identically unless explicitly overridden.
