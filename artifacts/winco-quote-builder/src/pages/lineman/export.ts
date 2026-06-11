const CURRENCY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (v: number) => CURRENCY.format(v ?? 0);
const pct = (v: number) => `${(v ?? 0).toFixed(1)}%`;

export interface ExportMeta {
  localLabel: string;
  customer: string;
  estimator: string;
  date: string;
  otSummary: string;
  scheduleSummary: string;
  weeks: number;
}

export interface ExportRow {
  label: string;
  workers: number;
  baseWage: number;
  blendedPerHr: number;
  fringesPerHr: number;
  burdenPerHr: number;
  costPerHr: number;
  priceBasis: string;
  sellPerHr: number;
  hrsPerPerson: number;
  totalHrs: number;
  crewCost: number;
  crewRevenue: number;
  marginDollars: number;
  marginPct: number;
}

export interface ExportSummary {
  perDiemWeekly: number;
  weeklyCost: number;
  weeklyRevenue: number;
  weeklyMargin: number;
  weeklyMarginPct: number;
  projectCost: number;
  projectRevenue: number;
  projectMargin: number;
}

const COLUMNS = [
  "Classification",
  "Workers",
  "Base Wage",
  "Blended Wage/hr",
  "Fringes/hr",
  "Burden/hr",
  "Total Cost/hr",
  "Price Basis",
  "Sell Rate/hr",
  "Hrs/Person",
  "Total Hrs",
  "Crew Cost (wk)",
  "Crew Revenue (wk)",
  "Margin $ (wk)",
  "Margin %",
];

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(
  meta: ExportMeta,
  rows: ExportRow[],
  summary: ExportSummary,
) {
  const lines: string[] = [];
  lines.push(csvCell("Winco Powerline Services — Lineman Rate Estimate"));
  lines.push([csvCell("Local"), csvCell(meta.localLabel)].join(","));
  if (meta.customer)
    lines.push([csvCell("Customer"), csvCell(meta.customer)].join(","));
  if (meta.estimator)
    lines.push([csvCell("Estimator"), csvCell(meta.estimator)].join(","));
  if (meta.date) lines.push([csvCell("Date"), csvCell(meta.date)].join(","));
  lines.push([csvCell("Schedule"), csvCell(meta.scheduleSummary)].join(","));
  lines.push([csvCell("OT Rules"), csvCell(meta.otSummary)].join(","));
  lines.push("");
  lines.push(COLUMNS.map(csvCell).join(","));

  for (const r of rows) {
    lines.push(
      [
        r.label,
        r.workers,
        r.baseWage.toFixed(2),
        r.blendedPerHr.toFixed(2),
        r.fringesPerHr.toFixed(2),
        r.burdenPerHr.toFixed(2),
        r.costPerHr.toFixed(2),
        r.priceBasis,
        r.sellPerHr.toFixed(2),
        r.hrsPerPerson.toFixed(1),
        r.totalHrs.toFixed(1),
        r.crewCost.toFixed(2),
        r.crewRevenue.toFixed(2),
        r.marginDollars.toFixed(2),
        r.marginPct.toFixed(1),
      ]
        .map(csvCell)
        .join(","),
    );
  }

  lines.push("");
  if (summary.perDiemWeekly > 0)
    lines.push(
      [csvCell("Per Diem (wk)"), csvCell(summary.perDiemWeekly.toFixed(2))].join(
        ",",
      ),
    );
  lines.push(
    [csvCell("Weekly Cost"), csvCell(summary.weeklyCost.toFixed(2))].join(","),
  );
  lines.push(
    [csvCell("Weekly Revenue"), csvCell(summary.weeklyRevenue.toFixed(2))].join(
      ",",
    ),
  );
  lines.push(
    [csvCell("Weekly Margin"), csvCell(summary.weeklyMargin.toFixed(2))].join(
      ",",
    ),
  );
  lines.push(
    [
      csvCell(`Project Total (${meta.weeks} wk) Cost`),
      csvCell(summary.projectCost.toFixed(2)),
    ].join(","),
  );
  lines.push(
    [
      csvCell(`Project Total (${meta.weeks} wk) Revenue`),
      csvCell(summary.projectRevenue.toFixed(2)),
    ].join(","),
  );
  lines.push(
    [
      csvCell(`Project Total (${meta.weeks} wk) Margin`),
      csvCell(summary.projectMargin.toFixed(2)),
    ].join(","),
  );

  const blob = new Blob([lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `lineman-rate-estimate-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportPdf(
  meta: ExportMeta,
  rows: ExportRow[],
  summary: ExportSummary,
) {
  const esc = (s: string) =>
    s.replace(
      /[&<>"]/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c,
    );

  const bodyRows = rows
    .map(
      (r) => `<tr>
      <td class="l">${esc(r.label)}</td>
      <td>${r.workers}</td>
      <td>${money(r.baseWage)}</td>
      <td>${money(r.blendedPerHr)}</td>
      <td>${money(r.fringesPerHr)}</td>
      <td>${money(r.burdenPerHr)}</td>
      <td>${money(r.costPerHr)}</td>
      <td>${esc(r.priceBasis)}</td>
      <td class="sell">${money(r.sellPerHr)}</td>
      <td>${r.hrsPerPerson.toFixed(1)}</td>
      <td>${r.totalHrs.toFixed(1)}</td>
      <td>${money(r.crewCost)}</td>
      <td>${money(r.crewRevenue)}</td>
      <td>${money(r.marginDollars)}</td>
      <td>${pct(r.marginPct)}</td>
    </tr>`,
    )
    .join("");

  const metaLines = [
    meta.customer ? `<div><span>Customer</span>${esc(meta.customer)}</div>` : "",
    meta.estimator
      ? `<div><span>Estimator</span>${esc(meta.estimator)}</div>`
      : "",
    meta.date ? `<div><span>Date</span>${esc(meta.date)}</div>` : "",
    `<div><span>Local</span>${esc(meta.localLabel)}</div>`,
    `<div><span>Schedule</span>${esc(meta.scheduleSummary)}</div>`,
    `<div><span>OT Rules</span>${esc(meta.otSummary)}</div>`,
  ]
    .filter(Boolean)
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8" />
  <title>Lineman Rate Estimate</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Open Sans', Arial, sans-serif; color: #212934; margin: 32px; }
    .head { display:flex; justify-content:space-between; align-items:flex-start; border-bottom: 4px solid #FCB033; padding-bottom: 12px; margin-bottom: 16px; }
    .head h1 { margin: 0; font-size: 20px; }
    .head .brand { color:#212934; font-weight:700; }
    .head .brand b { color:#FCB033; }
    .meta { display:grid; grid-template-columns: repeat(2, 1fr); gap: 4px 32px; font-size: 12px; margin-bottom: 16px; }
    .meta div span { display:inline-block; width:90px; color:#64748b; }
    table { width:100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #d8dde3; padding: 5px 6px; text-align: right; }
    th { background:#212934; color:#fff; font-weight:600; }
    td.l, th.l { text-align: left; }
    td.sell { font-weight:700; color:#b7820f; }
    tfoot td { font-weight:700; background:#f4f6f8; }
    .totals { margin-top: 18px; display:grid; grid-template-columns: repeat(3,1fr); gap:12px; }
    .totals .card { border:1px solid #d8dde3; border-radius:8px; padding:10px 14px; }
    .totals .card span { display:block; font-size:11px; color:#64748b; }
    .totals .card b { font-size:18px; }
    .note { margin-top:18px; font-size:10px; color:#94a3b8; }
    @media print { body { margin: 12px; } }
  </style></head>
  <body>
    <div class="head">
      <div>
        <h1>Lineman Rate Estimate</h1>
        <div class="brand">WINCO <b>POWERLINE</b> SERVICES</div>
      </div>
    </div>
    <div class="meta">${metaLines}</div>
    <table>
      <thead><tr>
        <th class="l">Classification</th><th>Workers</th><th>Base Wage</th>
        <th>Blended/hr</th><th>Fringes/hr</th><th>Burden/hr</th><th>Cost/hr</th>
        <th>Price Basis</th><th>Sell/hr</th><th>Hrs/Per</th><th>Total Hrs</th>
        <th>Crew Cost</th><th>Crew Rev</th><th>Margin $</th><th>Margin %</th>
      </tr></thead>
      <tbody>${bodyRows}</tbody>
      <tfoot><tr>
        <td class="l">Weekly Total</td>
        <td colspan="10"></td>
        <td>${money(summary.weeklyCost)}</td>
        <td>${money(summary.weeklyRevenue)}</td>
        <td>${money(summary.weeklyMargin)}</td>
        <td>${pct(summary.weeklyMarginPct)}</td>
      </tr></tfoot>
    </table>
    <div class="totals">
      <div class="card"><span>Project Cost (${meta.weeks} wk)</span><b>${money(summary.projectCost)}</b></div>
      <div class="card"><span>Project Revenue (${meta.weeks} wk)</span><b>${money(summary.projectRevenue)}</b></div>
      <div class="card"><span>Project Margin (${meta.weeks} wk)</span><b>${money(summary.projectMargin)}</b></div>
    </div>
    <div class="note">Estimate only. Verify OT rules, fringes, and per diem against the governing CBA and project terms before bidding.</div>
  </body></html>`;

  const w = window.open("", "_blank", "width=1100,height=800");
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 350);
}
