---
name: PDF pagination verification
description: Chromium print behavior and how to verify customer quote pagination.
---

Verify pagination using actual Chromium PDFs, with page-separated text extraction and rendered page images, not HTML assertions alone.

**Why:** Chromium repeats table footers across printed pages, so a subtotal can appear before the remaining items even though its HTML occurs only once. Keeping an entire long table together also creates avoidable gaps.

**How to apply:** Repeat column headers, not totals. Keep only manageable final-item/summary groups together and allow oversized content to flow. Check occurrence, order, and page placement of totals as well as short and long document layouts. Puppeteer's PDF margin parameters accept inches but not `pt`; use supported units.
