"""Render the approved reference and extract its original, unmodified header image."""
from pathlib import Path
import fitz

root = Path(__file__).resolve().parents[1]
out = root / "generated-artifacts/quote-review"
out.mkdir(parents=True, exist_ok=True)
doc = fitz.open(root / "attached_assets/WINCO-Quote-Clean-Sample_1793226850697.pdf")
for i, page in enumerate(doc):
    page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5)).save(out / f"reference-{i+1}.png")
for image in doc[0].get_images(full=True):
    if image[2:4] == (536, 203):
        pix = fitz.Pixmap(doc, image[0])
        if image[1]:
            pix = fitz.Pixmap(pix, fitz.Pixmap(doc, image[1]))
        pix.save(out / "customer.png")
    if image[2:4] == (2484, 931):
        data = doc.extract_image(image[0])
        asset = root / "artifacts/api-server/src/lib/pdf-assets/winco-reverse.jpg"
        asset.parent.mkdir(parents=True, exist_ok=True)
        asset.write_bytes(data["image"])
        print(f"Extracted unchanged {image[2]}x{image[3]} {data['ext']}: {asset}")
