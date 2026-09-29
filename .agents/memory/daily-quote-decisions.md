---
name: Daily quote business decisions
description: Workbook interpretation and compatibility decisions for complete daily quotes
---

Use the workbook's Trailer Day column, not the highlighted Trailer wk column.
**Why:** The user explicitly confirmed the day column ($300/day in 2026) despite the workbook highlighting the weekly value.
**How to apply:** Future rate imports and daily quote changes must preserve this interpretation.

The 18-hour divisor in the daily aircraft blend is a calculation basis, not a booking minimum.
**Why:** The requested formula spreads weekly aircraft cost over 18 hours; the request did not authorize imposing an 18-hour minimum on daily jobs.
**How to apply:** Do not clamp daily flight hours to 18 or add that minimum to daily documents. Preserve separately authorized contractual terms.

Complete daily quotes must remain separate from the historical aircraft-only daily option.
**Why:** Reinterpreting the historical option would silently reprice saved quotes and change their existing weekly support charges.
**How to apply:** Keep legacy pricing behavior intact when extending daily features; do not automatically convert or rewrite existing quote snapshots.