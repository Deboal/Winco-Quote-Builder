---
name: PDF pagination verification
description: Chromium print behavior and how to verify customer quote pagination.
---

Verify pagination using actual Chromium PDFs, with page-separated text extraction and rendered page images, not HTML assertions alone.

**Why:** Chromium repeats table footers across printed pages, so a subtotal can appear before the remaining items even though its HTML occurs only once. Keeping an entire long table together also creates avoidable gaps.

**How to apply:** Repeat column headers, not totals. Keep only manageable final-item/summary groups together and allow oversized content to flow. Check occurrence, order, and page placement of totals as well as short and long document layouts. Puppeteer's PDF margin parameters accept inches but not `pt`; use supported units.

Keep manageable pricing sections intact and standard-length terms with both signatures, even when this leaves whitespace on the preceding page. For oversized terms, retain meaningful final terms text with the signatures; never shrink or clip legal text to force a fit.

**Why:** The Winco team explicitly requested readable section boundaries and no signatures-only page, with about three quarters of an inch of signing space.

**How to apply:** Assess fit at actual Letter print width, not by row count. Treat manual year/section breaks as presentation choices, never pricing inputs. Historical document bytes must remain unchanged; refreshed layouts create new versions (see document-refresh.md).

When comparing extracted PDF text across visual revisions, separate the company header and page footer from ordered business content.

**Why:** Chromium may extract an absolutely positioned first-page header after the body text; letter-spaced headings can also extract as separate characters. These are reading-order differences, not missing quote content.

**How to apply:** Normalize whitespace and remove only identified decorative header/footer text, then assert ordered business-text and currency parity independently of visual comparison.
