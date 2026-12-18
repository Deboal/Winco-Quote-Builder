/**
 * Multi-year lineman crews follow the aircraft week split when a quote has
 * weeks but no project end date, and sell (not cost) escalates when a later
 * year has no published CBA schedule.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import {
  db,
  pool,
  localsTable,
  localRateYearsTable,
  localRoleWagesTable,
  classificationsTable,
  quotesTable,
  quoteLineItemsTable,
  quoteLinemanDetailTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes";
import { DEFAULT_OT_CONFIG } from "../lib/pricing";
import { ensureUnionDateIdentity } from "../lib/unionMigration";
import { buildQuotePreview } from "../lib/quotePreview";
import { buildExcelWorkbook, buildHtml } from "../lib/documents";
import { round2 } from "../lib/money";
import { roundFactor } from "../lib/linemanYears";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as any).currentUser = { id: null, role: "Administrator" };
  (req as any).log = { info() {}, error() {}, warn() {} };
  next();
});
app.use("/api", router);
const api = supertest(app);

let localId: number;
let classificationId: number;
const quoteIds: number[] = [];

const schedule = { wdDays: 5, wdHrs: 8, satHrs: 0, sunHrs: 0, holHrs: 0, weeks: 1 };

function crewBody(overrides: Record<string, unknown> = {}) {
  return {
    localId,
    year: 2027,
    workweekStart: "2027-08-02",
    targetMargin: 0.25,
    escalationPct: 8,
    crew: [{ classificationId, qty: 1, hoursReg: 40 }],
    schedule,
    ...overrides,
  };
}

async function makeQuote(values: Record<string, unknown>) {
  const [quote] = await db.insert(quotesTable).values({
    quoteNumber: `LY-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    customer: "Multi-year fixture",
    project: "Lineman year split",
    startYear: 2027,
    excludeAircraft: true,
    ...values,
  }).returning();
  quoteIds.push(quote.id);
  return quote;
}

beforeAll(async () => {
  await ensureUnionDateIdentity();
  const [cls] = await db.insert(classificationsTable).values({ label: "Multi-year lineman fixture", active: true }).returning();
  classificationId = cls.id;
  const created = await api.post("/api/locals").send({
    localNumber: `ly-${Date.now()}`,
    name: "Local 1245 – Northern CA / Nevada",
    otConfig: DEFAULT_OT_CONFIG,
    rateYears: [{
      year: 2026,
      effectiveDate: "2026-06-01",
      otConfig: DEFAULT_OT_CONFIG,
      source: "Verified Jun 2026 (CBA 2022–2027)",
      verified: true,
      roleWages: [{ classificationId, hourlyWage: 50 }],
    }],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  localId = created.body.id;
});

afterAll(async () => {
  for (const id of quoteIds) {
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, id));
    await db.delete(quoteLinemanDetailTable).where(eq(quoteLinemanDetailTable.quoteId, id));
    await db.delete(quotesTable).where(eq(quotesTable.id, id));
  }
  if (localId) {
    const ids = (await db.select().from(localRateYearsTable).where(eq(localRateYearsTable.localId, localId))).map(r => r.id);
    if (ids.length) await db.delete(localRoleWagesTable).where(inArray(localRoleWagesTable.rateYearId, ids));
    await db.delete(localRateYearsTable).where(eq(localRateYearsTable.localId, localId));
    await db.delete(localsTable).where(eq(localsTable.id, localId));
    await pool.query("DELETE FROM union_schedule_initializations WHERE local_id=$1", [localId]);
  }
  if (classificationId) await db.delete(classificationsTable).where(eq(classificationsTable.id, classificationId));
});

describe("weeks-only multi-year lineman crews", () => {
  it("saves one week in 2027 and one week in 2028, escalating sell 8% and flagging carried-forward cost", async () => {
    const quote = await makeQuote({ numYears: 2, weeksOnProject: 2, project: "Two weeks, no dates" });
    const preview = await api.post("/api/lineman/compute").send({
      ...crewBody(),
      weeks: 2,
      quoteStartYear: 2027,
      quoteNumYears: 2,
      quoteStartDate: null,
      quoteEndDate: null,
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.splitMode).toBe("quote-years");
    expect(preview.body.yearAnchors).toEqual([
      { year: 2027, weeks: 1, workweekStart: "2027-08-02" },
      { year: 2028, weeks: 1, workweekStart: "2028-08-02" },
    ]);
    const y2027 = preview.body.periods.find((p: any) => p.year === 2027);
    const y2028 = preview.body.periods.find((p: any) => p.year === 2028);
    expect(y2027).toMatchObject({
      startDate: "2027-08-02",
      endDate: "2027-08-08",
      effectiveDate: "2026-06-01",
      weeks: 1,
      carriedForward: false,
      escalationFactor: 1,
      scheduleYear: 2026,
    });
    expect(y2028).toMatchObject({
      startDate: "2028-08-02",
      endDate: "2028-08-08",
      effectiveDate: "2026-06-01",
      weeks: 1,
      carriedForward: true,
      escalationYears: 1,
      escalationFactor: 1.08,
      scheduleYear: 2026,
    });
    expect(y2028.crewWeeklyCost).toBe(y2027.crewWeeklyCost);
    expect(y2028.crewWeeklySell).toBe(round2(y2027.unescalatedWeeklySell * 1.08));
    expect(y2028.crewWeeklySell).toBeGreaterThan(y2027.crewWeeklySell);
    expect(preview.body.warnings.join(" ")).toMatch(/2028: no published CBA/);

    const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody());
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.lineman[0].scheduleSnapshot.periods).toEqual(preview.body.periods);
    expect(saved.body.lineman[0].scheduleSnapshot.linemanEscalationPct).toBe(8);
    expect(saved.body.lineman[0].scheduleSnapshot.splitMode).toBe("quote-years");
    const lines = saved.body.lineItems.filter((l: any) => l.section === "lineman");
    expect(lines.map((l: any) => l.year).sort()).toEqual([2027, 2028]);
    expect(lines.find((l: any) => l.year === 2027).label).toContain("2027-08-02 to 2027-08-08; effective 2026-06-01");
    expect(lines.find((l: any) => l.year === 2028).label).toContain("2028-08-02 to 2028-08-08; effective 2026-06-01");
    expect(lines.find((l: any) => l.year === 2027).weeks).toBe(1);
    expect(lines.find((l: any) => l.year === 2028).weeks).toBe(1);

    const doc = (await buildQuotePreview(quote.id))!;
    expect(doc.years.find(y => y.year === 2027)!.sections.some(s => s.section === "lineman")).toBe(true);
    expect(doc.years.find(y => y.year === 2028)!.sections.some(s => s.section === "lineman")).toBe(true);
    expect(doc.years.find(y => y.year === 2028)!.linemanTotal).toBeGreaterThan(doc.years.find(y => y.year === 2027)!.linemanTotal);

    const [row] = await db.select().from(quotesTable).where(eq(quotesTable.id, quote.id));
    const html = buildHtml(row, doc, [], 284, []);
    expect(html).toContain("2027 PROJECT ESTIMATE");
    expect(html).toContain("2028 PROJECT ESTIMATE");
    expect(html).toContain("Lineman Crew");
    expect(html).toContain("2027-08-02");
    expect(html).toContain("2028-08-02");
    expect(html).toContain("effective 2026-06-01");
    expect(html).not.toContain("[rate period]");

    const wb = await buildExcelWorkbook(row, doc, [], [], 284);
    const cells: unknown[] = [];
    wb.worksheets[0].eachRow(r => r.eachCell(c => cells.push(c.value)));
    expect(cells.some(c => typeof c === "string" && c.includes("2027 PROJECT ESTIMATE"))).toBe(true);
    expect(cells.some(c => typeof c === "string" && c.includes("2028 PROJECT ESTIMATE"))).toBe(true);
    expect(cells.some(c => typeof c === "string" && c.includes("2028-08-02"))).toBe(true);
    expect(cells.some(c => typeof c === "string" && c.includes("Lineman"))).toBe(true);
  });

  it("compounds a custom 5% across 2027–2029 and stays flat at 0%", async () => {
    const quote = await makeQuote({ numYears: 3, weeksOnProject: 3, project: "Three years at 5%" });
    const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({ escalationPct: 5 }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const periods = saved.body.lineman[0].scheduleSnapshot.periods;
    expect(periods.map((p: any) => p.year)).toEqual([2027, 2028, 2029]);
    expect(periods.map((p: any) => p.workweekStart ?? p.startDate)).toEqual(["2027-08-02", "2028-08-02", "2029-08-02"]);
    const [y1, y2, y3] = periods;
    expect(y2.crewWeeklyCost).toBe(y1.crewWeeklyCost);
    expect(y3.crewWeeklyCost).toBe(y1.crewWeeklyCost);
    expect(y2.escalationFactor).toBe(1.05);
    expect(y3.escalationFactor).toBe(roundFactor(1.05 ** 2));
    expect(y2.crewWeeklySell).toBe(round2(y1.unescalatedWeeklySell * 1.05));
    expect(y3.crewWeeklySell).toBe(round2(y1.unescalatedWeeklySell * y3.escalationFactor));
    expect(y2.carriedForward).toBe(true);
    expect(y3.carriedForward).toBe(true);

    const flat = await makeQuote({ numYears: 3, weeksOnProject: 3, project: "Three years at 0%" });
    const flatSaved = await api.post(`/api/quotes/${flat.id}/lineman`).send(crewBody({ escalationPct: 0 }));
    const flatPeriods = flatSaved.body.lineman[0].scheduleSnapshot.periods;
    expect(flatPeriods.map((p: any) => p.crewWeeklySell)).toEqual([
      flatPeriods[0].crewWeeklySell,
      flatPeriods[0].crewWeeklySell,
      flatPeriods[0].crewWeeklySell,
    ]);
    expect(flatPeriods[1].carriedForward).toBe(true);
    expect(flatPeriods[1].escalationFactor).toBe(1);
    expect(flatSaved.body.warnings.join(" ")).toMatch(/stays flat/);
  });

  it("uses a published later schedule for cost and sell, then escalates only the year after it", async () => {
    const added = await api.post(`/api/locals/${localId}/rate-years`).send({
      year: 2028,
      effectiveDate: "2028-01-01",
      roleWages: [{ classificationId, hourlyWage: 80 }],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    try {
      const quote = await makeQuote({ numYears: 3, weeksOnProject: 3, project: "Published 2028 CBA" });
      const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({ escalationPct: 8 }));
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      const periods = saved.body.lineman[0].scheduleSnapshot.periods;
      const y2027 = periods.find((p: any) => p.year === 2027);
      const y2028 = periods.find((p: any) => p.year === 2028);
      const y2029 = periods.find((p: any) => p.year === 2029);
      expect(y2027.scheduleYear).toBe(2026);
      expect(y2027.lines[0].wage).toBe(50);
      expect(y2028.carriedForward).toBe(false);
      expect(y2028.scheduleYear).toBe(2028);
      expect(y2028.lines[0].wage).toBe(80);
      expect(y2028.crewWeeklySell).not.toBe(round2(y2027.crewWeeklySell * 1.08));
      expect(y2029.carriedForward).toBe(true);
      expect(y2029.scheduleYear).toBe(2028);
      expect(y2029.escalationYears).toBe(1);
      expect(y2029.crewWeeklyCost).toBe(y2028.crewWeeklyCost);
      expect(y2029.crewWeeklySell).toBe(round2(y2028.unescalatedWeeklySell * 1.08));
    } finally {
      await api.delete(`/api/rate-years/${added.body.id}`);
    }
  });

  it("does not double-escalate a 2027 schedule whose rate year was left at 2026", async () => {
    const created = await api.post("/api/locals").send({
      localNumber: `typo-${Date.now()}`,
      name: "Local 449/291 rate-year typo",
      otConfig: DEFAULT_OT_CONFIG,
      rateYears: [
        {
          year: 2026,
          effectiveDate: "2026-03-01",
          otConfig: DEFAULT_OT_CONFIG,
          roleWages: [{ classificationId, hourlyWage: 40 }],
        },
        {
          year: 2026,
          effectiveDate: "2027-02-01",
          otConfig: DEFAULT_OT_CONFIG,
          roleWages: [{ classificationId, hourlyWage: 55 }],
        },
      ],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const typoLocal = created.body.id as number;
    try {
      const quote = await makeQuote({
        startYear: 2026,
        numYears: 3,
        weeksOnProject: 3,
        project: "Mislabeled 2027 rate year",
      });
      const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({
        localId: typoLocal,
        year: 2026,
        workweekStart: "2026-08-02",
        escalationPct: 8,
      }));
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      const periods = saved.body.lineman[0].scheduleSnapshot.periods;
      const y2026 = periods.find((p: any) => p.year === 2026);
      const y2027 = periods.find((p: any) => p.year === 2027);
      const y2028 = periods.find((p: any) => p.year === 2028);
      expect(periods.map((p: any) => p.startDate)).toEqual(["2026-08-02", "2027-08-02", "2028-08-02"]);
      expect(y2026.effectiveDate).toBe("2026-03-01");
      expect(y2026.lines[0].wage).toBe(40);
      expect(y2027.effectiveDate).toBe("2027-02-01");
      expect(y2027.lines[0].wage).toBe(55);
      expect(y2027.scheduleYear).toBe(2027);
      expect(y2027.carriedForward).toBe(false);
      expect(y2027.escalationFactor).toBe(1);
      expect(y2027.crewWeeklySell).toBe(y2027.unescalatedWeeklySell);
      expect(y2028.effectiveDate).toBe("2027-02-01");
      expect(y2028.lines[0].wage).toBe(55);
      expect(y2028.carriedForward).toBe(true);
      expect(y2028.escalationFactor).toBe(1.08);
      expect(y2028.escalationYears).toBe(1);
      expect(y2028.crewWeeklyCost).toBe(y2027.crewWeeklyCost);
      expect(y2028.crewWeeklySell).toBe(round2(y2027.unescalatedWeeklySell * 1.08));
    } finally {
      const ids = (await db.select().from(localRateYearsTable).where(eq(localRateYearsTable.localId, typoLocal))).map(r => r.id);
      if (ids.length) await db.delete(localRoleWagesTable).where(inArray(localRoleWagesTable.rateYearId, ids));
      await db.delete(localRateYearsTable).where(eq(localRateYearsTable.localId, typoLocal));
      await db.delete(localsTable).where(eq(localsTable.id, typoLocal));
      await pool.query("DELETE FROM union_schedule_initializations WHERE local_id=$1", [typoLocal]);
    }
  });

  it("anchors a leap day on Feb 28 the following year", async () => {
    const quote = await makeQuote({ startYear: 2028, numYears: 2, weeksOnProject: 2, project: "Leap day" });
    const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({
      year: 2028,
      workweekStart: "2028-02-29",
      escalationPct: 0,
    }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const periods = saved.body.lineman[0].scheduleSnapshot.periods;
    expect(periods.map((p: any) => [p.year, p.startDate])).toEqual([
      [2028, "2028-02-29"],
      [2029, "2029-02-28"],
    ]);
  });
});

describe("consecutive weeks stay in place", () => {
  it("walks an explicit Dec–Jan range week by week instead of jumping a calendar year", async () => {
    const quote = await makeQuote({
      startYear: 2027,
      numYears: 2,
      weeksOnProject: 3,
      startDate: "2027-12-18",
      endDate: "2028-01-08",
      project: "Dated Dec to Jan",
    });
    const atZero = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({
      workweekStart: "2027-12-18",
      escalationPct: 0,
    }));
    expect(atZero.status, JSON.stringify(atZero.body)).toBe(201);
    const flat = atZero.body.lineman[0].scheduleSnapshot.periods;
    expect(atZero.body.lineman[0].scheduleSnapshot.splitMode).toBe("consecutive");
    expect(flat.map((p: any) => [p.year, p.startDate, p.weeks])).toEqual([
      [2027, "2027-12-18", 2],
      [2028, "2028-01-01", 1],
    ]);
    expect(flat[1].crewWeeklySell).toBe(flat[0].crewWeeklySell);
    expect(flat.every((p: any) => !String(p.startDate).startsWith("2028-12"))).toBe(true);

    const atEight = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({
      workweekStart: "2027-12-18",
      escalationPct: 8,
    }));
    const escalated = atEight.body.lineman[0].scheduleSnapshot.periods;
    expect(escalated.map((p: any) => [p.startDate, p.weeks])).toEqual([
      ["2027-12-18", 2],
      ["2028-01-01", 1],
    ]);
    expect(escalated[1].carriedForward).toBe(true);
    expect(escalated[1].crewWeeklyCost).toBe(escalated[0].crewWeeklyCost);
    expect(escalated[1].crewWeeklySell).toBe(round2(escalated[0].unescalatedWeeklySell * 1.08));
  });

  it("does not escalate a single-year quote whose consecutive weeks cross into January", async () => {
    const quote = await makeQuote({
      startYear: 2027,
      numYears: 1,
      weeksOnProject: 3,
      project: "Single year across New Year",
    });
    const saved = await api.post(`/api/quotes/${quote.id}/lineman`).send(crewBody({
      workweekStart: "2027-12-18",
      escalationPct: 8,
    }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const periods = saved.body.lineman[0].scheduleSnapshot.periods;
    expect(saved.body.lineman[0].scheduleSnapshot.splitMode).toBe("consecutive");
    expect(periods.map((p: any) => [p.year, p.startDate, p.weeks, p.escalationFactor, p.carriedForward])).toEqual([
      [2027, "2027-12-18", 2, 1, false],
      [2028, "2028-01-01", 1, 1, false],
    ]);
    expect(periods[1].crewWeeklySell).toBe(periods[0].crewWeeklySell);
    const lines = saved.body.lineItems.filter((l: any) => l.section === "lineman");
    expect(lines.map((l: any) => l.year).sort()).toEqual([2027, 2028]);
  });

  it("leaves a previously saved crew without an escalation field untouched", async () => {
    const quote = await makeQuote({ numYears: 1, weeksOnProject: 1, project: "Legacy snapshot" });
    const [detail] = await db.insert(quoteLinemanDetailTable).values({
      quoteId: quote.id,
      localId,
      classificationId,
      qty: 1,
      scheduleSnapshot: {
        workweekStart: "2027-08-02",
        periods: [],
        wdHrs: 8,
        wdDays: 5,
        satHrs: 0,
        sunHrs: 0,
        holHrs: 0,
        weeks: 1,
      },
      costPerHr: 10,
      sellPerHr: 20,
      weeklyCost: 400,
      weeklySell: 800,
      realizedMargin: 0.5,
    }).returning();
    await db.insert(quoteLineItemsTable).values({
      quoteId: quote.id,
      year: 2027,
      section: "lineman",
      label: "Legacy crew [rate period]",
      rate: 800,
      extension: 800,
      units: 1,
      weeks: 1,
      sourceNote: `lineman-detail:${detail.id}`,
      isCustom: true,
    });
    const first = await api.get(`/api/quotes/${quote.id}`);
    const second = await api.get(`/api/quotes/${quote.id}`);
    expect(second.body.lineItems).toEqual(first.body.lineItems);
    expect(second.body.lineItems[0].extension).toBe(800);
    expect(second.body.lineman[0].scheduleSnapshot.linemanEscalationPct).toBeUndefined();
    expect(second.body.lineman[0].weeklySell).toBe(800);
  });
});
