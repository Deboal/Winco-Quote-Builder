import ExcelJS from "exceljs";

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

const COL_WIDTHS = [28, 9, 13, 15, 12, 12, 13, 13, 13, 11, 10, 16, 18, 14, 10];

const CHARCOAL = "FF212934";
const GOLD = "FFFCB033";
const WHITE = "FFFFFFFF";
const SUMMARY_BG = "FFF4F6F8";
const BORDER_COLOR = "FFD8DDE3";

const CURRENCY_FMT = '"$"#,##0.00';
const HOURS_FMT = "0.0";
const PCT_FMT = '0.0"%"';

type ColFormat = "currency" | "hours" | "pct" | "int" | "text";

const COL_FORMATS: ColFormat[] = [
  "text",
  "int",
  "currency",
  "currency",
  "currency",
  "currency",
  "currency",
  "text",
  "currency",
  "hours",
  "hours",
  "currency",
  "currency",
  "currency",
  "pct",
];

function applyNumFmt(cell: ExcelJS.Cell, fmt: ColFormat) {
  if (fmt === "currency") cell.numFmt = CURRENCY_FMT;
  else if (fmt === "hours") cell.numFmt = HOURS_FMT;
  else if (fmt === "pct") cell.numFmt = PCT_FMT;
}

function thinBorder(): Partial<ExcelJS.Borders> {
  const side = { style: "thin" as const, color: { argb: BORDER_COLOR } };
  return { top: side, left: side, bottom: side, right: side };
}

function applyHeaderStyle(cell: ExcelJS.Cell, leftAlign = false) {
  cell.font = { bold: true, color: { argb: WHITE }, size: 10 };
  cell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: CHARCOAL },
  };
  cell.alignment = {
    vertical: "middle",
    horizontal: leftAlign ? "left" : "center",
    wrapText: false,
  };
  cell.border = thinBorder();
}

function applyDataStyle(cell: ExcelJS.Cell, fmt: ColFormat) {
  cell.font = { size: 10 };
  cell.alignment = {
    horizontal: fmt === "text" ? "left" : "right",
    vertical: "middle",
  };
  cell.border = thinBorder();
  applyNumFmt(cell, fmt);
}

function applySummaryStyle(cell: ExcelJS.Cell, isLabel = false) {
  cell.font = { bold: true, size: 10, color: { argb: CHARCOAL } };
  cell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: SUMMARY_BG },
  };
  cell.alignment = { horizontal: isLabel ? "left" : "right", vertical: "middle" };
  cell.border = thinBorder();
}

export async function exportXlsx(
  meta: ExportMeta,
  rows: ExportRow[],
  summary: ExportSummary,
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Winco Powerline Services";
  wb.created = new Date();

  const ws = wb.addWorksheet("Lineman Rate Estimate");

  ws.columns = COL_WIDTHS.map((width) => ({ width }));

  const totalCols = COLUMNS.length;

  const addMergedRow = (
    text: string,
    opts: { bold?: boolean; size?: number; color?: string; bgColor?: string; height?: number } = {},
  ) => {
    const row = ws.addRow([text]);
    ws.mergeCells(row.number, 1, row.number, totalCols);
    const cell = row.getCell(1);
    cell.font = {
      bold: opts.bold ?? false,
      size: opts.size ?? 11,
      color: { argb: opts.color ?? CHARCOAL },
    };
    if (opts.bgColor) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: opts.bgColor } };
    }
    cell.alignment = { vertical: "middle" };
    if (opts.height) row.height = opts.height;
    return row;
  };

  addMergedRow("Winco Powerline Services — Lineman Rate Estimate", {
    bold: true,
    size: 14,
    color: CHARCOAL,
    bgColor: GOLD,
    height: 24,
  });

  const metaEntries: [string, string][] = [
    ["Local", meta.localLabel],
    ...(meta.customer ? ([["Customer", meta.customer]] as [string, string][]) : []),
    ...(meta.estimator ? ([["Estimator", meta.estimator]] as [string, string][]) : []),
    ...(meta.date ? ([["Date", meta.date]] as [string, string][]) : []),
    ["Schedule", meta.scheduleSummary],
    ["OT Rules", meta.otSummary],
  ];

  for (const [label, value] of metaEntries) {
    const row = ws.addRow([label, value]);
    row.getCell(1).font = { bold: true, size: 10, color: { argb: CHARCOAL } };
    row.getCell(2).font = { size: 10 };
    ws.mergeCells(row.number, 2, row.number, totalCols);
    row.height = 16;
  }

  ws.addRow([]);

  const headerRow = ws.addRow(COLUMNS);
  headerRow.height = 18;
  COLUMNS.forEach((_, i) => {
    applyHeaderStyle(headerRow.getCell(i + 1), i === 0);
  });

  for (const r of rows) {
    const dataRow = ws.addRow([
      r.label,
      r.workers,
      r.baseWage,
      r.blendedPerHr,
      r.fringesPerHr,
      r.burdenPerHr,
      r.costPerHr,
      r.priceBasis,
      r.sellPerHr,
      r.hrsPerPerson,
      r.totalHrs,
      r.crewCost,
      r.crewRevenue,
      r.marginDollars,
      r.marginPct,
    ]);
    dataRow.height = 16;
    COL_FORMATS.forEach((fmt, i) => {
      applyDataStyle(dataRow.getCell(i + 1), fmt);
    });
    dataRow.getCell(9).font = { bold: true, color: { argb: "FFB7820F" }, size: 10 };
  }

  ws.addRow([]);

  const summaryLabel = `Weekly Totals & Project Summary`;
  const summLabelRow = ws.addRow([summaryLabel]);
  ws.mergeCells(summLabelRow.number, 1, summLabelRow.number, totalCols);
  summLabelRow.getCell(1).font = { bold: true, size: 11, color: { argb: CHARCOAL } };
  summLabelRow.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: GOLD },
  };
  summLabelRow.getCell(1).alignment = { horizontal: "left", vertical: "middle" };
  summLabelRow.height = 18;

  const addSummRow = (label: string, value: number, fmt: "currency" | "pct" = "currency") => {
    const row = ws.addRow([label, value]);
    row.height = 16;
    applySummaryStyle(row.getCell(1), true);
    applySummaryStyle(row.getCell(2));
    row.getCell(2).numFmt = fmt === "currency" ? CURRENCY_FMT : PCT_FMT;
    ws.mergeCells(row.number, 2, row.number, totalCols);
    return row;
  };

  if (summary.perDiemWeekly > 0) {
    addSummRow("Per Diem (wk)", summary.perDiemWeekly);
  }
  addSummRow("Weekly Cost", summary.weeklyCost);
  addSummRow("Weekly Revenue", summary.weeklyRevenue);
  addSummRow("Weekly Margin", summary.weeklyMargin);
  addSummRow("Weekly Margin %", summary.weeklyMarginPct, "pct");

  ws.addRow([]);

  addSummRow(`Project Total (${meta.weeks} wk) — Cost`, summary.projectCost);
  addSummRow(`Project Total (${meta.weeks} wk) — Revenue`, summary.projectRevenue);
  addSummRow(`Project Total (${meta.weeks} wk) — Margin`, summary.projectMargin);

  const noteRow = ws.addRow([
    "Estimate only. Verify OT rules, fringes, and per diem against the governing CBA and project terms before bidding.",
  ]);
  ws.mergeCells(noteRow.number, 1, noteRow.number, totalCols);
  noteRow.getCell(1).font = { size: 9, italic: true, color: { argb: "FF94A3B8" } };
  noteRow.height = 14;

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `lineman-rate-estimate-${new Date().toISOString().slice(0, 10)}.xlsx`;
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
