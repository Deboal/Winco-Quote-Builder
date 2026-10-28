"""Repeatable reference comparison; run after the opt-in quote-brand-review export."""
from pathlib import Path
from collections import Counter
import re
import json
import zipfile
import pymupdf as fitz

root = Path(__file__).resolve().parents[1]
out = root / "generated-artifacts/quote-review"
reference = fitz.open(root / "attached_assets/WINCO-Quote-Clean-Sample_1793226850697.pdf")
baseline = fitz.open(out / "baseline.pdf")
actual = fitz.open(out / "WINCO-Team-Review.pdf")
text = lambda doc: "\n".join(p.get_text() for p in doc)
old, new = text(baseline), text(actual)
new = re.sub(r"WQ-2027-0160\s*\|\s*\d+\s*/\s*\d+", "", new)
# Text extraction can split letter-spaced headings into individual characters.
# Compare the ordered business content, not the restyled/repositioned company header.
compact = lambda s: re.sub(r"\W", "", s).lower()
def business(s):
    s = compact(s)
    header = "wincopowerlineservices22300yellowgatelaneneauroraor970025036786060wwwwincoservicescomaquantaservicescompanyindustryleadingprecision"
    s = s.replace(header, "")
    s = s[s.index("2027projectestimate"):]
    return s.removesuffix("wincopowerlineservicesaquantaservicescompany")
checks = {
    "Ordered business text unchanged from baseline": business(old) == business(new),
    "Currency amounts unchanged": Counter(re.findall(r"\$[\d,]+\.\d{2}", old)) == Counter(re.findall(r"\$[\d,]+\.\d{2}", new)),
    "Letter page dimensions": all(p.rect.width == 612 and p.rect.height == 792 for p in actual),
    "Three-page representative export": len(actual) == 3,
    "All six sample subtotals present": all(v in new for v in ["25,159.20", "71,567.16", "26,413.38", "75,143.98", "27,740.91", "78,904.03"]),
    "Existing minimum and threshold retained": "2-hour daily minimum" in new and "$284.00" in new,
    "Dynamic page numbering": all(re.search(rf"WQ-2027-0160\s*\|\s*{i+1}\s*/\s*{len(actual)}", p.get_text()) for i,p in enumerate(actual)),
    "Embedded original logo dimensions": any(im[2:4] == (2484, 931) for im in actual[0].get_images()),
    "No large header on continuation pages": all("22300" not in p.get_text() for p in list(actual)[1:]),
}
with zipfile.ZipFile(out / "baseline.xlsx") as a, zipfile.ZipFile(out / "WINCO-Team-Review.xlsx") as b:
    sheets = [name for name in a.namelist() if name.startswith("xl/worksheets/") or name in ["xl/styles.xml", "xl/sharedStrings.xml"]]
    checks["Excel sheet contents and styling unchanged"] = all(a.read(n) == b.read(n) for n in sheets)
comparison = fitz.open()
for i in range(max(len(reference), len(actual))):
    page = comparison.new_page(width=1254, height=834)
    page.insert_text((18, 18), f"Original supplied sample — page {i+1}", fontsize=11)
    page.insert_text((645, 18), f"System export — page {i+1}", fontsize=11)
    if i < len(reference): page.show_pdf_page(fitz.Rect(6, 30, 618, 822), reference, i)
    if i < len(actual): page.show_pdf_page(fitz.Rect(636, 30, 1248, 822), actual, i)
    page.get_pixmap(matrix=fitz.Matrix(1, 1)).save(out / f"comparison-{i+1}.png")
    actual[i].get_pixmap(colorspace=fitz.csGRAY).save(out / f"grayscale-{i+1}.png")
comparison.save(out / "WINCO-Style-Comparison.pdf")
(out / "automated-checks.json").write_text(json.dumps(checks, indent=2))
for name, passed in checks.items():
    print(f"{'PASS' if passed else 'FAIL'}: {name}")
if not all(checks.values()):
    raise SystemExit("Comparison checks failed")
