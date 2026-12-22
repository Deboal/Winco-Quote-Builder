import { readFileSync } from "node:fs";

// Both source and bundle resolve the packaged asset relative to their module.
export const reverseLogo = `data:image/jpeg;base64,${readFileSync(new URL("./pdf-assets/winco-reverse.jpg", import.meta.url)).toString("base64")}`;
export const pdfBrandStyles = `
  @page { size: Letter; margin: 18pt 0 36pt; }
  @page :first { margin-top: 0; }
  body { font-family: 'DejaVu Sans', sans-serif; color: #000; font-size: 8.25pt; }
  .band { position: relative; display: block; height: 98pt; padding: 0; background: #000; border-bottom: 3pt solid #FBB034; }
  .band img { position: absolute; top: 10.8pt; right: 18pt; width: 190pt; height: auto; }
  .addr { position: absolute; left: 18pt; top: 20pt; text-align: left; color: #fff; font-family: Helvetica, Arial, sans-serif; font-size: 8pt; line-height: 14pt; }
  .addr strong { font-size: 10pt; }
  .subband { background: none; color: #FDC382; padding: 0; margin-top: 4pt; font-size: 7pt; letter-spacing: .5pt; line-height: 10pt; }
  .content { padding: 0 18pt 0; }
  .title { font-size: 15pt; color: #000; margin: 15pt 0 12pt; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 18pt; }
  .meta-table { width: auto; max-width: 100%; font-size: 7.5pt; border-collapse: collapse; }
  .meta-table td { padding: 2pt 5pt; border: .5pt solid #CECACB; }
  .meta-k { background: #F1EEEF; font-weight: 700; }
  .prepared-box { width: 152pt; min-width: 152pt; border: 1pt solid #FDC382; padding: 8pt; }
  .prepared-box img { max-width: 134pt; max-height: 70pt; }
  .section-title { color: #000; font-size: 9pt; margin: 10pt 0 5pt; }
  ul.details { margin: 3pt 0 10pt 15pt; padding: 0; }
  ul.details li { margin-bottom: 2pt; }
  .year-banner { background: #FDC382; color: #000; font-size: 10pt; padding: 6pt; margin: 12pt 0 6pt; letter-spacing: 1pt; }
  table.rate-table { margin-bottom: 6pt; font-size: 8.25pt; table-layout: fixed; width: 100%; }
  table.rate-table th, table.rate-table td { padding: 3pt 5pt; border: .5pt solid #CECACB; }
  td.rate, td.total, th.rate, th.total { white-space: nowrap; font-variant-numeric: tabular-nums; }
  td.item, th.item { overflow-wrap: break-word; word-break: normal; }
  .section-head th { background: #000; font-size: 8.25pt; color: #fff; }
  .col-head th { background: #555555; color: #fff; font-size: 7.5pt; }
  tr.subtotal td, tr.subtotal-ext td, tr.project-total td { background: #F1EEEF; color: #000; font-weight: 700; }
  .terms { font-size: 7.5pt; padding-left: 28pt; }
  .terms li { margin-bottom: 4pt; }
  .sig .line { border-color: #000; font-size: 7.5pt; }
  .footer-band { background: #000; margin-top: 24pt; color: #fff; font-size: 7pt; }
`;

export function pdfFooter(quoteNumber: string) {
  const safe = String(quoteNumber ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  return `<div style="width:100%;margin:0 18pt;font:7pt Arial,sans-serif;color:#000;border-top:1pt solid #FDC382;padding-top:6pt;text-align:right;">${safe} | <span class="pageNumber"></span> / <span class="totalPages"></span></div>`;
}
