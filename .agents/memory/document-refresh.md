---
name: Quote document refresh policy
description: Approved boundaries for automatic regeneration, document history, and template freshness.
---

Refreshing a quote document must use saved pricing, not rerun pricing against today's rate schedules. Retain existing versions and treat Confirmed as the protected/finalized state. To revise a confirmed quote's documents, duplicate it.

**Why:** The user approved automatic refresh before download/email preparation and admin-selected bulk refresh with explicit protections against price changes or replacing finalized documents.

**How to apply:** New document triggers must use the same protection and freshness checks. Fail closed when refresh fails; never substitute an outdated file. Historical-version downloads deliberately return immutable old files. Viewing/downloading current documents may create new document versions even for a Viewer, but must not edit saved pricing.

Template or default wording changes must invalidate document freshness, even when no quote data changed.

**Why:** The motivating use case was upgrading PDFs after pagination fixes; quote update timestamps alone cannot detect a renderer change.

**How to apply:** Bump the template-version marker with changes to PDF/Excel rendering or default terms, and verify that existing editable quotes refresh once while confirmed versions remain unchanged.

Override storage cache headers after copying them onto freshness-sensitive download responses; browser requests should also bypass cached responses.

**Why:** Object Storage's default cache headers overwrote an earlier no-store header, letting preview cache a PDF so the subsequent download never reached the refresh check.

**How to apply:** Assert final response headers, and test preview → quote edit → download in a real browser, not just isolated API requests.
