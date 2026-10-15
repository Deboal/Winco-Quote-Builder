import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import type { QuoteRow } from "@workspace/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHtml, generateExcel, generatePdf, type DocAircraft } from "../lib/documents";
import { ObjectStorageService } from "../lib/objectStorage";

// Document renderers consume the persisted quote and buildQuotePreview's section
// shape. These values are the full-project daily quantities, not per-week rates.
const quote = {
  id: 2026,
  customer: "Daily document customer",
  project: "Daily document project",
  startYear: 2026,
  dailyQuote: true,
  billableDays: 2,
  duration: null,
  showProjectTotal: true,
  excludeAircraft: false,
  customerLogoPath: null,
} as QuoteRow;

const aircraft: DocAircraft[] = [{
  aircraftName: "Test Helicopter",
  weeksOnProject: 1,
  avgHoursPerWeek: 0,
  dailyFlightHours: 3,
  dailyMobHours: 1,
  dailyDemobHours: 1,
}];

type Preview = Parameters<typeof buildHtml>[1];
const preview: Preview = {
  projectWeeks: 1,
  grandTotal: 24196.89,
  years: [{
    year: 2026,
    days: 2,
    weeks: 1,
    mobTotal: 7595.56,
    weeklyTotal: 16601.33,
    linemanTotal: 0,
    projectTotal: 24196.89,
    sections: [
      {
        section: "mobdemob",
        label: "Mobilization / Demobilization Requirements",
        subtotal: 7595.56,
        items: [
          { label: "Test Helicopter — Aircraft Mobilization", timeDistance: 1, units: 1, rate: 3797.777777777778, extension: 3797.78, unit: "hr" },
          { label: "Test Helicopter — Aircraft Demobilization", timeDistance: 1, units: 1, rate: 3797.777777777778, extension: 3797.78, unit: "hr" },
        ],
      },
      {
        section: "weekly",
        label: "Customer Project Daily Pricing",
        subtotal: 16601.33,
        items: [
          { label: "Lineman Daily Wages", timeDistance: 2, units: 1, rate: 2304, extension: 4608, unit: "day", noun: "Lineman" },
          { label: "Trailer Daily Rate", timeDistance: 2, units: 1, rate: 300, extension: 600, unit: "day", noun: "Trailer" },
          { label: "Test Helicopter — Aircraft Flight Hours", timeDistance: 3, units: 1, rate: 3797.777777777778, extension: 11393.33, unit: "hr" },
        ],
      },
    ],
  }],
};

const defaultDetails = ["Two billable days of aircraft and crew."];

afterEach(() => vi.restoreAllMocks());

describe("daily customer documents", () => {
  it("uses complete daily quantities and totals, with no default weekly language in HTML", () => {
    const html = buildHtml(quote, preview, defaultDetails, 284, aircraft);
    expect(html).toContain("2 billable days");
    expect(html).toContain("3 flight hours, 1 mob hours, 1 demob hours");
    expect(html).toContain("Customer Project Daily Pricing");
    expect(html).toContain("2.00 days × 1 Lineman");
    expect(html).toContain("$2,304.00/day");
    expect(html).toContain("$4,608.00");
    expect(html).toContain("$300.00/day");
    expect(html).toContain("$600.00");
    expect(html).toContain("3.00 hours × 1 Aircraft");
    expect(html).toContain("$3,797.78/hr");
    expect(html).toContain("$11,393.33");
    expect(html).toContain("$24,196.89");
    expect(html).toContain("Estimated Project Total (2026, 2 billable days)");
    expect(html).not.toMatch(/weekly|per week|weeks on project|7 day\/week/i);
  });

  it("preserves customer wording verbatim and leaves non-daily rules intact", () => {
    const custom = "Customer requests weekly minimums and 7 day/week availability.";
    const daily = buildHtml({ ...quote, duration: "Custom weekly duration" }, preview, [custom], 284, aircraft, [custom]);
    expect(daily).toContain("Custom weekly duration");
    expect(daily.match(/Customer requests weekly minimums and 7 day\/week availability\./g)).toHaveLength(2);

    const weekly = buildHtml({ ...quote, dailyQuote: false, duration: "Two weeks" }, preview, defaultDetails, 284, aircraft);
    expect(weekly).toContain("Two weeks");
    expect(weekly).toContain("weeks on project");
    expect(weekly).toContain("Estimated Weekly Total");
    expect(weekly).toContain("weekly minimum requirements");
    expect(weekly).toContain("7 day/week availability");
  });

  it("generates real chromium PDF and reopens real Excel workbook without applying hidden weeks", async () => {
    const uploads = new Map<string, Buffer>();
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (name, bytes, contentType) => {
      expect(contentType).toBe(name.endsWith(".pdf")
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      uploads.set(name, Buffer.from(bytes));
      return `/objects/${name}`;
    });

    const pdfPath = await generatePdf(quote, preview, defaultDetails, 284, aircraft);
    const pdf = uploads.get(pdfPath.replace(/^\/objects\//, ""));
    expect(pdf?.subarray(0, 5).toString()).toBe("%PDF-");
    writeFileSync("/tmp/daily-verification.pdf", pdf!);
    const text = execFileSync("pdftotext", ["-layout", "/tmp/daily-verification.pdf", "-"], { encoding: "utf8" });
    expect(text).toContain("2 billable days");
    expect(text).toContain("Customer Project Daily Pricing");
    for (const amount of ["4,608.00", "600.00", "11,393.33", "16,601.33", "7,595.56", "24,196.89"]) {
      expect(text).toContain(amount);
    }
    expect(text).toContain("2.00 days");
    expect(text).toContain("3.00 hours");
    expect(text).toContain("3,797.78/hr");
    expect(text).not.toMatch(/weekly|per week|weeks on project|7 day\/week/i);

    const excelPath = await generateExcel(quote, preview, defaultDetails, aircraft);
    const excel = uploads.get(excelPath.replace(/^\/objects\//, ""));
    expect(excel?.subarray(0, 2).toString()).toBe("PK");
    const workbook = new ExcelJS.Workbook();
    writeFileSync("/tmp/daily-verification.xlsx", excel!);
    await workbook.xlsx.readFile("/tmp/daily-verification.xlsx");
    const sheet = workbook.getWorksheet("Estimate")!;
    const rows = Array.from({ length: sheet.rowCount }, (_, i) => [
      sheet.getCell(i + 1, 1).value,
      sheet.getCell(i + 1, 2).value,
      sheet.getCell(i + 1, 3).value,
      sheet.getCell(i + 1, 4).value,
    ]);
    expect(rows.some(row => row[0] === "Duration" && row[1] === "2 billable days")).toBe(true);
    expect(rows.some(row => String(row[0]).includes("2026 PROJECT ESTIMATE — 2 billable days"))).toBe(true);
    expect(rows).toContainEqual(["Lineman Daily Wages", "2.00 days × 1 Lineman", "$2,304.00/day", 4608]);
    expect(rows).toContainEqual(["Trailer Daily Rate", "2.00 days × 1 Trailer", "$300.00/day", 600]);
    expect(rows).toContainEqual(["Test Helicopter — Aircraft Flight Hours", "3.00 hours × 1 Aircraft", "$3,797.78/hr", 11393.33]);
    expect(rows.filter(row => row[0] === "Estimated Total").map(row => row[3])).toEqual([7595.56, 16601.33]);
    expect(rows.some(row => String(row[0]).includes("Estimated Project Total (2026, 2 billable days)") && row[3] === 24196.89)).toBe(true);
    expect(rows.map(row => row.filter(v => v != null).join(" ")).join("\n")).not.toMatch(/weekly|per week|weeks on project|7 day\/week/i);
  }, 60_000);
});