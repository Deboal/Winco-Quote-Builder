/**
 * Customer estimate tables fold lineman crew into the aircraft/weekly table
 * when both exist. Totals stay on one basis (per week or extended) and
 * project/grand totals are never double-counted.
 */
import { afterAll, describe, expect, it } from "vitest";
import { db, pool, quotesTable, quoteLineItemsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { buildQuotePreview } from "../lib/quotePreview";
import { buildExcelWorkbook, buildHtml } from "../lib/documents";
import { round2 } from "../lib/money";

const quoteIds: number[] = [];

afterAll(async () => {
  if (quoteIds.length) {
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, quoteIds));
    await db.delete(quotesTable).where(inArray(quotesTable.id, quoteIds));
  }
  await pool.end();
});

async function makeQuote(values: Record<string, unknown>) {
  const [quote] = await db.insert(quotesTable).values({
    quoteNumber: `ML-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    customer: "Merged table fixture",
    project: "Aircraft + lineman",
    startYear: 2027,
    excludeAircraft: false,
    showProjectTotal: false,
    weeksOnProject: 1,
    daysPerWeek: 5,
    hoursPerDay: 10,
    ...values,
  }).returning();
  quoteIds.push(quote.id);
  return quote;
}

async function addLine(quoteId: number, values: Record<string, unknown>) {
  await db.insert(quoteLineItemsTable).values({
    quoteId,
    year: 2027,
    units: 1,
    timeDistance: 1,
    sortOrder: 0,
    isCustom: true,
    ...values,
  } as any);
}

function excelCells(wb: Awaited<ReturnType<typeof buildExcelWorkbook>>): unknown[] {
  const cells: unknown[] = [];
  wb.worksheets[0].eachRow((row) => row.eachCell((cell) => cells.push(cell.value)));
  return cells;
}

describe("merged aircraft + lineman estimate tables", () => {
  it("puts weekly-indicative multi-year crew rows inside each year's aircraft table", async () => {
    const quote = await makeQuote({ numYears: 2, weeksOnProject: 2, showProjectTotal: false });
    for (const year of [2027, 2028]) {
      const weekly = year === 2027 ? 46364.04 : 48682.24;
      const hours = year === 2027 ? 17878.32 : 18772.2;
      const crew = year === 2027 ? 12364.22 : 13353.36;
      await addLine(quote.id, {
        year, section: "weekly", label: `MD500/530 — Aircraft Weekly Rate all-in`,
        rate: weekly, extension: weekly, weeks: 1, unit: "week", sortOrder: 1,
      });
      await addLine(quote.id, {
        year, section: "weekly", label: `MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)`,
        timeDistance: 18, rate: year === 2027 ? 993.24 : 1042.9, extension: hours, weeks: 1, unit: "hr", sortOrder: 2,
      });
      await addLine(quote.id, {
        year, section: "lineman",
        label: `Journeyman Lineman (Local 1245 – Northern CA / Nevada) — ${year}-08-02 to ${year}-08-08; effective 2026-06-01 [rate period]`,
        rate: crew, extension: crew, weeks: 1, unit: "week_per_lineman", noun: "Lineman", sortOrder: 3,
      });
    }

    const preview = (await buildQuotePreview(quote.id))!;
    expect(preview.years).toHaveLength(2);
    for (const year of preview.years) {
      expect(year.sections.map((s) => s.section)).toEqual(["weekly"]);
      expect(year.sections[0].items.map((i) => i.section)).toEqual(["weekly", "weekly", "lineman"]);
      const aircraftWeekly = year.year === 2027 ? 64242.36 : 67454.44;
      const crew = year.year === 2027 ? 12364.22 : 13353.36;
      expect(year.weeklyTotal).toBe(aircraftWeekly);
      expect(year.linemanTotal).toBe(crew);
      expect(year.sections[0].subtotal).toBe(round2(aircraftWeekly + crew));
      expect(year.projectTotal).toBe(round2(aircraftWeekly + crew));
    }
    expect(preview.grandTotal).toBe(round2(64242.36 + 12364.22 + 67454.44 + 13353.36));

    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, preview, [], 284, []);
    expect(html).toContain("Customer Project Weekly Rate");
    expect(html).not.toContain(">Lineman Crew<");
    expect(html).toContain("Journeyman Lineman");
    expect(html).toContain("$76,606.58");
    expect(html).toContain("$80,807.80");
    expect(html).not.toContain("[rate period]");

    const wb = await buildExcelWorkbook(row, preview, [], [], 284);
    const cells = excelCells(wb);
    expect(cells.some((c) => c === "Lineman Crew")).toBe(false);
    expect(cells.some((c) => typeof c === "string" && c.includes("Journeyman Lineman"))).toBe(true);
    expect(cells).toContain(76606.58);
    expect(cells).toContain(80807.8);
  });

  it("keeps multi-week project-total math on a per-week basis, then extends once", async () => {
    const quote = await makeQuote({
      startYear: 2027, numYears: 1, weeksOnProject: 4, showProjectTotal: true, project: "Four week merge",
    });
    await addLine(quote.id, {
      section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in",
      rate: 1000, extension: 1000, weeks: 4, unit: "week", sortOrder: 1,
    });
    await addLine(quote.id, {
      section: "weekly", label: "MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)",
      timeDistance: 18, rate: 50, extension: 900, weeks: 4, unit: "hr", sortOrder: 2,
    });
    await addLine(quote.id, {
      section: "lineman",
      label: "Journeyman Lineman (Local 1245) — 2027-08-02 to 2027-08-29; effective 2026-06-01 [rate period]",
      rate: 200, extension: 200, weeks: 4, unit: "week_per_lineman", noun: "Lineman", sortOrder: 3,
    });

    const preview = (await buildQuotePreview(quote.id))!;
    const year = preview.years[0];
    expect(year.sections.map((s) => s.section)).toEqual(["weekly"]);
    // Per-week footer must add the weekly crew rate, never the 4-week crew total.
    expect(year.sections[0].subtotal).toBe(2100);
    expect(year.weeklyTotal).toBe(7600);
    expect(year.linemanTotal).toBe(800);
    expect(year.projectTotal).toBe(8400);
    expect(preview.grandTotal).toBe(8400);

    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, preview, [], 284, []);
    expect(html).not.toContain(">Lineman Crew<");
    expect(html).toContain("$2,100.00");
    expect(html).toContain("$8,400.00");
    expect(html).toContain("1.00 week");
    expect(html).not.toContain("4.00 weeks × 1 Lineman");
    // Combined extended total appears once in the weeks row and once as project total.
    expect(html.match(/\$8,400\.00/g)?.length).toBeGreaterThanOrEqual(2);

    const wb = await buildExcelWorkbook(row, preview, [], [], 284);
    const cells = excelCells(wb);
    expect(cells).toContain(2100);
    expect(cells).toContain(8400);
    expect(cells.some((c) => c === "Lineman Crew")).toBe(false);
  });

  it("leaves aircraft-only quotes unchanged", async () => {
    const quote = await makeQuote({ project: "Aircraft only", showProjectTotal: false });
    await addLine(quote.id, {
      section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in",
      rate: 46364.04, extension: 46364.04, weeks: 1, unit: "week",
    });
    const preview = (await buildQuotePreview(quote.id))!;
    expect(preview.years[0].sections.map((s) => s.section)).toEqual(["weekly"]);
    expect(preview.years[0].sections[0].subtotal).toBe(46364.04);
    expect(preview.years[0].linemanTotal).toBe(0);
    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, preview, [], 284, []);
    expect(html).toContain("Customer Project Weekly Rate");
    expect(html).not.toContain("Lineman Crew");
    expect(html).toContain("$46,364.04");
  });

  it("keeps a lineman-only quote in its own crew table with a total", async () => {
    const quote = await makeQuote({
      project: "Lineman only", excludeAircraft: true, showProjectTotal: true, weeksOnProject: 1,
    });
    await addLine(quote.id, {
      section: "lineman",
      label: "Journeyman Lineman (Local 1245) — 2027-08-02 to 2027-08-08; effective 2026-06-01 [rate period]",
      rate: 12364.22, extension: 12364.22, weeks: 1, unit: "week_per_lineman", noun: "Lineman",
    });
    const preview = (await buildQuotePreview(quote.id))!;
    expect(preview.years[0].sections.map((s) => s.section)).toEqual(["lineman"]);
    expect(preview.years[0].sections[0].label).toBe("Lineman Crew");
    expect(preview.years[0].linemanTotal).toBe(12364.22);
    expect(preview.grandTotal).toBe(12364.22);
    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, preview, [], 284, []);
    expect(html).toContain("Lineman Crew");
    expect(html).toContain("Lineman periods total");
    expect(html).toContain("$12,364.22");
  });

  it("extends every merged row when sequential wage periods share a project-total year", async () => {
    const quote = await makeQuote({
      project: "Mid-year wage change", showProjectTotal: true, weeksOnProject: 2.5,
    });
    await addLine(quote.id, {
      section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in",
      rate: 1000, extension: 1000, weeks: 2.5, unit: "week", sortOrder: 1,
    });
    await addLine(quote.id, {
      section: "lineman",
      label: "Journeyman Lineman (Local 1245) — 2027-01-29 to 2027-01-31; effective 2027-01-01 [rate period]",
      rate: 100, extension: 100, weeks: 1, unit: "week_per_lineman", noun: "Lineman", sortOrder: 2,
    });
    await addLine(quote.id, {
      section: "lineman",
      label: "Journeyman Lineman (Local 1245) — 2027-02-01 to 2027-02-15; effective 2027-02-01 [rate period]",
      rate: 120, extension: 120, weeks: 1.5, unit: "week_per_lineman", noun: "Lineman", sortOrder: 3,
    });

    const preview = (await buildQuotePreview(quote.id))!;
    const year = preview.years[0];
    expect(year.sections.map((s) => s.section)).toEqual(["weekly"]);
    expect(year.weeklyTotal).toBe(2500);
    expect(year.linemanTotal).toBe(280);
    expect(year.projectTotal).toBe(2780);
    // Weekly-indicative blended footer is stored on the section; project-total
    // renderers switch to the extended combined total instead of mixing units.
    expect(year.sections[0].subtotal).toBe(1112);

    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, preview, [], 284, []);
    expect(html).not.toContain(">Lineman Crew<");
    expect(html).toContain("Estimated Total");
    expect(html).toContain("$2,780.00");
    expect(html).not.toContain("&times; 2.5 weeks on project");
    expect(html).toContain("2.50 weeks");

    const wb = await buildExcelWorkbook(row, preview, [], [], 284);
    const cells = excelCells(wb);
    expect(cells).toContain(2780);
    expect(cells.some((c) => typeof c === "string" && c.includes("× 2.5 weeks on project"))).toBe(false);
  });
});
