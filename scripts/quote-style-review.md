# Quote style review

Development-only review tooling. Never run against a production database.

1. `python scripts/inspect-quote-reference.py`
2. Before changing a template, capture its baseline:
   `QUOTE_BRAND_REVIEW=baseline pnpm --filter @workspace/api-server exec vitest run src/test/quote-brand-review.test.ts`
3. After styling:
   `QUOTE_BRAND_REVIEW=WINCO-Team-Review pnpm --filter @workspace/api-server exec vitest run src/test/quote-brand-review.test.ts`
4. `python scripts/compare-quote-style.py`
5. Review all comparison and grayscale pages at 100% for wrapping, clipping, table boundaries and signatures.

The opt-in export test inserts a disposable development review quote from the supplied sample's figures, calls the existing produce/download routes with real storage, saves the returned PDF/Excel, and cleans up its rows and temporary storage objects. It does not change an existing quote or pricing configuration. The review uses current standard terms and the existing $284 threshold, deliberately not the reference's different legal content.

Outputs live under ignored `generated-artifacts/quote-review/`. Keep the original baseline until the review is complete; do not regenerate it with the revised renderer. A normal test run skips this storage-backed review export.

The delivered comparison preserves business wording and amounts, verifies Excel worksheets/styles unchanged, and checks the embedded original logo, dimensions and numbering. Visual review remains necessary; a pixel-perfect whole-page assertion would incorrectly reject legitimate line wrapping and the intentionally preserved terms.

Font inspection of the development export reports embedded DejaVu Sans regular/bold throughout. The header requests Helvetica/Arial, which this environment resolves to DejaVu Sans; header letterforms therefore differ slightly from the sample's Helvetica. Figtree and Proxima Nova are not installed or licensed by this change.
