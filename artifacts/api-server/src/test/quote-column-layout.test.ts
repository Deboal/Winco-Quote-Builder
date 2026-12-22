import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import type { QuoteRow } from "@workspace/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildExcelWorkbook, buildHtml, generatePdf } from "../lib/documents";
import { ObjectStorageService } from "../lib/objectStorage";

type Preview = Parameters<typeof buildHtml>[1];

const quote = {
  id: 46364,
  quoteNumber: "WQ-LAYOUT-COLS",
  customer: "Column layout customer",
  project: "Rate and total wrapping verification",
  startYear: 2027,
  dailyQuote: false,
  showProjectTotal: true,
  excludeAircraft: false,
  customerLogoPath: null,
  weeksOnProject: 1,
} as QuoteRow;

const preview: Preview = {
  projectWeeks: 1,
  grandTotal: 81843.98,
  years: [{
    year: 2027,
    weeks: 1,
    mobTotal: 0,
    weeklyTotal: 81843.98,
    linemanTotal: 12364.22,
    projectTotal: 81843.98,
    sections: [
      {
        section: "mobdemob",
        label: "Mobilization / Demobilization Requirements",
        subtotal: 3150,
        items: [
          { label: "Line Truck On Site", timeDistance: 600, units: 1, rate: 5.25, extension: 3150, unit: "mi", noun: "Truck" },
        ],
      },
      {
        section: "weekly",
        label: "Customer Project Weekly Rate (Assumes 5-10s)",
        subtotal: 81843.98,
        items: [
          { label: "MD500/530 — Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 46364.04, extension: 46364.04, unit: "week" },
          { label: "MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)", timeDistance: 18, units: 1, rate: 993.24, extension: 17878.32, unit: "hr", noun: "Aircraft" },
          { label: "Lineman Per Diem Weekly", timeDistance: 7, units: 1, rate: 298.2, extension: 2087.4, unit: "day" },
          { label: "Seven-figure weekly total check", timeDistance: 1, units: 1, rate: 1234567.89, extension: 1234567.89, unit: "week" },
          { label: "Journeyman Lineman On Site Weekly (Local 1245 – Northern CA / Nevada) — 2027-08-02 to 2027-08-08; effective 2026-06-01", timeDistance: 1, units: 1, rate: 12364.22, extension: 12364.22, unit: "week_per_lineman", noun: "Lineman", section: "lineman" },
        ],
      },
      {
        section: "lineman",
        label: "Lineman Crew",
        subtotal: 12364.22,
        items: [
          { label: "Foreman weekly crew rate", timeDistance: 1, units: 1, rate: 12364.22, extension: 12364.22, unit: "week_per_lineman", noun: "Lineman" },
        ],
      },
    ],
  }],
};

const euPreview: Preview = {
  projectWeeks: 1,
  grandTotal: 0,
  years: [{
    year: 2027, weeks: 1, mobTotal: 0, weeklyTotal: 0, linemanTotal: 0, projectTotal: 0,
    sections: [{
      section: "eu_rate",
      label: "Exclusive Use Aircraft Rates",
      subtotal: 0,
      items: [
        { label: "MD500/530 — Aircraft Weekly Rate", timeDistance: 1, units: 1, rate: 1234567.89, extension: 0, unit: "week" },
      ],
    }],
  }],
};

const MONEY_ON_ONE_LINE = [
  "$46,364.04/wk",
  "$46,364.04",
  "$993.24/hr",
  "$17,878.32",
  "$298.20/day",
  "$2,087.40",
  "$5.25/mi",
  "$3,150.00",
  "$12,364.22/wk/ea",
  "$12,364.22",
  "$1,234,567.89/wk",
  "$1,234,567.89",
  "$81,843.98",
];

function htmlFor(p: Preview = preview, overrides: Partial<QuoteRow> = {}) {
  return buildHtml({ ...quote, ...overrides }, p, ["Estimate details."], 284, []);
}

function assertMoneyStaysIntact(text: string) {
  for (const amount of MONEY_ON_ONE_LINE) {
    expect(text).toContain(amount);
  }
  // Mid-number wraps split a currency token across lines, e.g. "$46,364.\n04".
  expect(text).not.toMatch(/\$\d{1,3}(?:,\d{3})*\.\s*\n\s*\d{2}/);
  expect(text).not.toMatch(/\/wk\/\s*\n\s*ea/);
  expect(text).not.toMatch(/\/wk\s*\n/);
}

describe("quote estimate table column layout", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives Rate and Total nowrap styling and takes leftover width from Item", () => {
    const html = htmlFor();
    expect(html).toContain("table-layout: fixed");
    expect(html).toContain("white-space: nowrap");
    expect(html).toContain("font-variant-numeric: tabular-nums");
    expect(html).toContain('col class="col-item"');
    expect(html).toContain('col class="col-rate"');
    expect(html).toContain('col class="col-total"');
    expect(html).toContain("table.rate-table-4 col.col-item { width: 42%; }");
    expect(html).toContain("table.rate-table-4 col.col-rate { width: 20%; }");
    expect(html).toContain("table.rate-table-4 col.col-total { width: 16%; }");
    expect(html).toContain('td class="num rate"');
    expect(html).toContain('td class="num total"');
    expect(html).toContain('td class="item"');
    expect(html).not.toContain("td, li { overflow-wrap: anywhere; }");
    expect(html).toContain("$46,364.04/wk");
    expect(html).toContain("$12,364.22/wk/ea");
    expect(html).toContain("$1,234,567.89");
    expect(html).toContain("Mobilization / Demobilization Requirements");
    expect(html).toContain("Customer Project Weekly Rate (Assumes 5-10s)");
    expect(html).toContain("Lineman Crew");
    expect(html).toContain("Estimated Project Total");
  });

  it("keeps exclusive-use Rate cells nowrap on the two-column table", () => {
    const html = htmlFor(euPreview, { showProjectTotal: false });
    expect(html).toContain("rate-table-2");
    expect(html).toContain("table.rate-table-2 col.col-rate { width: 22%; }");
    expect(html).toContain("$1,234,567.89/wk");
    expect(html).toContain('td class="num rate"');
  });

  it("widens Excel Rate and Total columns for 7-figure currency and /wk/ea rates", async () => {
    const wb = await buildExcelWorkbook(quote, preview, ["Estimate details."], [], 284);
    const sheet = wb.getWorksheet("Estimate")!;
    expect(sheet.getColumn(1).width).toBe(40);
    expect(sheet.getColumn(2).width).toBe(26);
    expect(sheet.getColumn(3).width).toBe(20);
    expect(sheet.getColumn(4).width).toBe(18);
    const values: unknown[][] = [];
    sheet.eachRow((row) => values.push([row.getCell(1).value, row.getCell(2).value, row.getCell(3).value, row.getCell(4).value]));
    expect(values.some((row) => row[2] === "$46,364.04/wk" && row[3] === 46364.04)).toBe(true);
    expect(values.some((row) => row[2] === "$12,364.22/wk/ea" && row[3] === 12364.22)).toBe(true);
    expect(values.some((row) => row[2] === "$1,234,567.89/wk" && row[3] === 1234567.89)).toBe(true);
    const rateCell = sheet.getRows(1, sheet.rowCount)!.flatMap((row) => [row.getCell(3)]).find((cell) => cell.value === "$12,364.22/wk/ea");
    expect(rateCell?.alignment?.wrapText).toBe(false);
    const itemCell = sheet.getRows(1, sheet.rowCount)!.flatMap((row) => [row.getCell(1)]).find((cell) => String(cell.value).includes("Journeyman Lineman"));
    expect(itemCell?.alignment?.wrapText).toBe(true);
  });

  it("prints Rate and Total amounts on a single line in a real PDF", async () => {
    let pdf: Buffer | undefined;
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (_name, bytes) => {
      pdf = Buffer.from(bytes);
      return "/objects/column-layout.pdf";
    });
    await generatePdf(quote, preview, ["Estimate details."], 284, []);
    const dir = mkdtempSync(join(tmpdir(), "winco-column-layout-"));
    const pdfPath = join(dir, "column-layout.pdf");
    writeFileSync(pdfPath, pdf!);
    const text = execFileSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
    writeFileSync("/tmp/winco-column-layout.pdf", pdf!);
    assertMoneyStaysIntact(text);
    execFileSync("pdftoppm", ["-png", "-r", "140", pdfPath, join(dir, "page")]);
    console.info(`Column layout PDF: ${pdfPath}`);
    console.info(`Column layout pages: ${dir}`);
  }, 60_000);

  it("keeps exclusive-use 7-figure rates on one PDF line", async () => {
    let pdf: Buffer | undefined;
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (_name, bytes) => {
      pdf = Buffer.from(bytes);
      return "/objects/eu-column-layout.pdf";
    });
    await generatePdf({ ...quote, showProjectTotal: false }, euPreview, ["Estimate details."], 284, []);
    const dir = mkdtempSync(join(tmpdir(), "winco-eu-column-layout-"));
    const pdfPath = join(dir, "eu-column-layout.pdf");
    writeFileSync(pdfPath, pdf!);
    const text = execFileSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
    expect(text).toContain("$1,234,567.89/wk");
    expect(text).not.toMatch(/\$1,234,567\.\s*\n\s*89/);
  }, 60_000);
});
