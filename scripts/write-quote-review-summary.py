from pathlib import Path
import json
import pymupdf as fitz

out = Path(__file__).resolve().parents[1] / "generated-artifacts/quote-review"
checks = json.loads((out / "automated-checks.json").read_text())
lines = [
    "WINCO Quote Styling — Review Summary",
    "",
    "System export: WINCO-Team-Review.pdf",
    "Reference: supplied WINCO-Quote-Clean-Sample.pdf",
    "Comparison: WINCO-Style-Comparison.pdf (all three pages side by side)",
    "",
    "AUTOMATED COMPARISON",
    *[f"{'PASS' if passed else 'FAIL'} — {name}" for name, passed in checks.items()],
    "",
    "VISUAL REVIEW",
    "PASS — Black first-page header, original helicopter logo, amber rule.",
    "PASS — Apricot year bands, black section bars, gray headings, ivory totals.",
    "PASS — Readable numeric columns, preserved signature space and footer numbering.",
    "PASS — All three pages inspected; no visible clipping or overlapping text.",
    "PASS — Grayscale rendering remains readable; PDF text is selectable.",
    "",
    "INTENTIONAL DIFFERENCES",
    "Current standard terms retained: 14 clauses, including the two-hour aircraft",
    "minimum, and the existing $284 threshold rather than the reference's $350.",
    "Existing 'Industry Leading Precision' and 'linemen if requested' wording retained.",
    "Some row spacing and line wrapping differ; no forced three-page rule was added.",
    "DejaVu Sans is embedded throughout. This environment resolves the requested",
    "Helvetica/Arial header font to DejaVu Sans, so its letterforms differ slightly.",
    "",
    "VERIFICATION AND SCOPE",
    "121 existing tests passed; the new long-metadata regression also passed.",
    "The opt-in produce/download export passed with real file storage.",
    "API TypeScript check and server build/start passed.",
    "Matching source quote was absent from development. Review data was transcribed",
    "from the supplied reference into a disposable development quote, then exported",
    "through existing application routes. Review records and storage objects cleaned up.",
    "No production quote, pricing rule, Excel styling or workflow behavior changed.",
    "No publishing performed. This PDF is for team design review, not a new bid.",
]
doc = fitz.open()
page = doc.new_page()
y = 40
for i, line in enumerate(lines):
    page.insert_text((36, y), line, fontsize=15 if i == 0 else 9, fontname="hebo" if i == 0 else "helv")
    y += 22 if i == 0 else 15
doc.save(out / "WINCO-Review-Summary.pdf")
