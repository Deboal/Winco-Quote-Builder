import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  db, pool, quotesTable, quoteAircraftTable, quoteLineItemsTable, quoteLinemanDetailTable,
  rateSchedulesTable, rateScheduleItemsTable, rateScheduleValuesTable,
  aircraftTable, largeProjectCostBasisTable, marginTiersTable, type LargeProjectExtras,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index";
import { generateLargeProjectExtras } from "../lib/largeProjectExtras";
import { generatePdf, generateExcel } from "../lib/documents";
import { buildQuotePreview } from "../lib/quotePreview";
import { ObjectStorageService } from "../lib/objectStorage";

const app = express();
app.use(express.json());
const log: any = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return log; } };
app.use((req, _res, next) => {
  (req as any).currentUser = { id: 0, role: req.headers["x-test-viewer"] ? "Viewer" : "Administrator", active: true };
  (req as any).log = log;
  next();
});
app.use("/api", router);
const api = supertest(app);
let scheduleId: number, aircraftId: number, marginId: number;
const itemIds: number[] = [], quoteIds: number[] = [];
const zero: LargeProjectExtras = { scheduleId: null, linemen: 0, trailers: 0, trucks: 0, weeklyTruckMiles: 0, mobTruckMiles: 0, linemanTravelHours: 0, perDiemCrew: 0, weeklyPerDiemDays: 7, mobPerDiemDays: 0 };
beforeAll(async () => {
  const [s] = await db.insert(rateSchedulesTable).values({ name: "Extras regression isolated", active: true }).returning();
  scheduleId = s.id;
  for (const [key, rate] of Object.entries({ linemen_6_10: 1000, trailer_wk: 300, mileage: 5, lineman_st: 100, per_diem: 200 })) {
    const [item] = await db.insert(rateScheduleItemsTable).values({ scheduleId, itemKey: key, label: key, section: "weekly", unit: "week", sortOrder: 0 }).returning();
    itemIds.push(item.id);
    await db.insert(rateScheduleValuesTable).values([2026, 2027].map(year => ({ scheduleItemId: item.id, year, rate: year === 2026 ? rate : rate * 2 })));
  }
  const [ac] = await db.insert(aircraftTable).values({ name: "Extras regression aircraft", active: true }).returning();
  aircraftId = ac.id;
  await db.insert(largeProjectCostBasisTable).values({ aircraftId, baseYear: 2026, hourlyCost: 100, weeklyCost: 1000 });
  const [tier] = await db.insert(marginTiersTable).values({ label: "Extras regression margin", margin: 0.2 }).returning();
  marginId = tier.id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  if (quoteIds.length) {
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, quoteIds));
    await db.delete(quoteLinemanDetailTable).where(inArray(quoteLinemanDetailTable.quoteId, quoteIds));
    await db.delete(quoteAircraftTable).where(inArray(quoteAircraftTable.quoteId, quoteIds));
    await db.delete(quotesTable).where(inArray(quotesTable.id, quoteIds));
  }
  await db.delete(rateScheduleValuesTable).where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds));
  await db.delete(rateScheduleItemsTable).where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
  await db.delete(rateSchedulesTable).where(eq(rateSchedulesTable.id, scheduleId));
  await db.delete(largeProjectCostBasisTable).where(eq(largeProjectCostBasisTable.aircraftId, aircraftId));
  await db.delete(aircraftTable).where(eq(aircraftTable.id, aircraftId));
  await db.delete(marginTiersTable).where(eq(marginTiersTable.id, marginId));
  await pool.end();
});
async function create(extras?: LargeProjectExtras) {
  const res = await api.post("/api/quotes").send({
    customer: "Extras test", project: "Extras regression", pricingPath: "large_project",
    startYear: 2026, numYears: 2, weeksOnProject: 4, marginTierId: marginId,
    largeProjectExtras: extras, crewSize: 6, truckCount: 3, linemanCount: 4, trailerCount: 1,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.quote.id;
  quoteIds.push(id);
  await db.update(quoteAircraftTable).set({ aircraftId, aircraftName: "Extras regression aircraft", avgHoursPerWeek: 2, weeksOnProject: 4 }).where(eq(quoteAircraftTable.quoteId, id));
  return id;
}
async function generate(id: number) {
  const r = await api.post(`/api/quotes/${id}/generate-line-items`).send({});
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

describe("large-project explicit extras", () => {
  it("prices each selected resource using exact yearly schedule sell rates and skips zero quantities", async () => {
    expect(await generateLargeProjectExtras(zero, new Map([[2026, 2]]))).toEqual([]);
    for (const [field, key] of [["linemen", "linemen_6_10"], ["trailers", "trailer_wk"], ["trucks", "mileage"], ["perDiemCrew", "per_diem"]] as const) {
      const lines = await generateLargeProjectExtras({ ...zero, scheduleId, [field]: 2, weeklyTruckMiles: 10 }, new Map([[2026, 1], [2027, 3], [2028, 0]]));
      expect(lines).toHaveLength(2);
      expect(lines[0].sourceNote).toContain(key);
      expect(lines[0].units).toBe(2);
      expect(lines[1].rate).toBe(lines[0].rate * 2);
      expect(lines.map(l => l.weeks)).toEqual([1, 3]);
    }
  });

  it("preserves all-in aircraft and saved crew/custom lines; repeats safely, clones, and removes extras", async () => {
    const id = await create();
    const baseline = await generate(id);
    expect(baseline.lineItems).toHaveLength(4); // Total counts are NOT extras.
    const aircraft = baseline.lineItems.map((l: any) => [l.label, l.year, l.rate, l.extension, l.weeks]);
    const [crew] = await db.insert(quoteLinemanDetailTable).values({ quoteId: id, localId: 0, classificationId: 0, qty: 1, weeklySell: 777 }).returning();
    await db.insert(quoteLineItemsTable).values([
      { quoteId: id, year: 2026, section: "lineman", label: "Saved union crew", extension: 777, rate: 777, weeks: 2, isCustom: true, sourceNote: `lineman-detail:${crew.id}` },
      { quoteId: id, year: 2026, section: "weekly", label: "Custom charge", extension: 123, rate: 123, weeks: 2, isCustom: true },
    ]);
    const extras = { ...zero, scheduleId, linemen: 2, trailers: 1, trucks: 1, weeklyTruckMiles: 10, mobTruckMiles: 100, linemanTravelHours: 2, perDiemCrew: 1, mobPerDiemDays: 2 };
    expect((await api.patch(`/api/quotes/${id}`).send({ largeProjectExtras: extras })).status).toBe(200);
    const first = await generate(id);
    const again = await generate(id);
    expect(again.lineItems).toHaveLength(first.lineItems.length);
    expect(again.lineItems.filter((l: any) => l.label.startsWith("Extras regression aircraft")).map((l: any) => [l.label, l.year, l.rate, l.extension, l.weeks])).toEqual(aircraft);
    expect(again.lineItems.filter((l: any) => l.label === "Saved union crew")).toHaveLength(1);
    expect(again.lineItems.filter((l: any) => l.label === "Custom charge")).toHaveLength(1);
    const extraLines = again.lineItems.filter((l: any) => l.sourceNote?.startsWith("Large project extras"));
    // Per year: weekly (2000 + 300 + 50 + 1400)*2 + mob (500+400+400) = 8800.
    // 2027 rates are double: 17600. No extra margin or weeks applied to mob.
    expect(extraLines.reduce((s: number, l: any) => s + l.extension * (l.section === "mobdemob" ? 1 : l.weeks), 0)).toBe(26400);
    expect((await api.get(`/api/quotes/${id}`)).body.quote.largeProjectExtras).toEqual(extras);
    expect((await api.delete(`/api/rate-schedules/${scheduleId}`)).status).toBe(409);
    const clone = await api.post(`/api/quotes/${id}/duplicate`).send({});
    expect(clone.status).toBe(201);
    quoteIds.push(clone.body.quote.id);
    expect(clone.body.quote.largeProjectExtras).toEqual(extras);
    expect((await generate(clone.body.quote.id)).lineItems.filter((l: any) => l.sourceNote?.startsWith("Large project extras"))).toHaveLength(14);
    await api.patch(`/api/quotes/${id}`).send({ largeProjectExtras: zero });
    const cleared = await generate(id);
    expect(cleared.lineItems.filter((l: any) => l.sourceNote?.startsWith("Large project extras"))).toHaveLength(0);
    expect(cleared.lineItems.some((l: any) => l.label === "Saved union crew")).toBe(true);
    expect((await api.delete(`/api/quote-lineman-detail/${crew.id}`)).status).toBe(200);
    expect((await generate(id)).lineItems.some((l: any) => l.label === "Saved union crew")).toBe(false);
  });

  it("fails explicitly on missing/zero rates, invalid quantities and inactive schedules without destroying lines", async () => {
    const id = await create();
    const baseline = (await generate(id)).lineItems;
    const attempts = [
      { ...zero, trailers: 1 },
      { ...zero, scheduleId, trucks: 1 },
      { ...zero, scheduleId: 2147483647, trailers: 1 },
    ];
    for (const extras of attempts) {
      await api.patch(`/api/quotes/${id}`).send({ largeProjectExtras: extras });
      expect((await api.post(`/api/quotes/${id}/generate-line-items`).send({})).status).toBe(400);
      expect((await api.get(`/api/quotes/${id}`)).body.lineItems).toEqual(baseline);
    }
    expect((await api.patch(`/api/quotes/${id}`).send({ largeProjectExtras: { ...zero, trailers: -1 } })).status).toBe(400);
    expect((await api.patch(`/api/quotes/${id}`).send({ largeProjectExtras: { ...zero, trucks: 1.5 } })).status).toBe(400);
    expect((await api.patch(`/api/quotes/${id}`).set("x-test-viewer", "1").send({ largeProjectExtras: zero })).status).toBe(403);
    await expect(generateLargeProjectExtras({ ...zero, scheduleId, trailers: 1 }, new Map([[2040, 1]]))).rejects.toThrow("2040");
    await db.update(rateSchedulesTable).set({ active: false }).where(eq(rateSchedulesTable.id, scheduleId));
    await expect(generateLargeProjectExtras({ ...zero, scheduleId, trailers: 1 }, new Map([[2026, 1]]))).rejects.toThrow("inactive");
    await db.update(rateSchedulesTable).set({ active: true }).where(eq(rateSchedulesTable.id, scheduleId));
    await db.update(rateScheduleValuesTable).set({ rate: 0 }).where(eq(rateScheduleValuesTable.scheduleItemId, itemIds[1]));
    await expect(generateLargeProjectExtras({ ...zero, scheduleId, trailers: 1 }, new Map([[2026, 1]]))).rejects.toThrow("positive");
    await db.update(rateScheduleValuesTable).set({ rate: 300 }).where(eq(rateScheduleValuesTable.scheduleItemId, itemIds[1]));
  });

  it("carries actual generated extra charges and totals into PDF and Excel", async () => {
    const id = await create({ ...zero, scheduleId, trailers: 2 });
    await generate(id);
    const [quote] = await db.select().from(quotesTable).where(eq(quotesTable.id, id));
    const preview = (await buildQuotePreview(id))!;
    const uploads: Buffer[] = [];
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (_name, bytes) => {
      uploads.push(Buffer.from(bytes)); return "/objects/test";
    });
    await generatePdf(quote, preview, ["Extra resource verification"], 284);
    await generateExcel(quote, preview, ["Extra resource verification"]);
    const dir = mkdtempSync(join(tmpdir(), "winco-extras-"));
    try {
      const pdf = join(dir, "quote.pdf"), xlsx = join(dir, "quote.xlsx");
      writeFileSync(pdf, uploads[0]); writeFileSync(xlsx, uploads[1]);
      const text = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" });
      expect(text.match(/Extra Trailer & Tooling/g)).toHaveLength(2);
      for (const year of preview.years) expect(text).toContain(year.projectTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(xlsx);
      const values: string[] = [];
      wb.getWorksheet("Estimate")!.eachRow(row => values.push(JSON.stringify(row.values)));
      expect(values.filter(v => v.includes("Extra Trailer & Tooling"))).toHaveLength(2);
      for (const year of preview.years) expect(values.some(v => v.includes(String(year.projectTotal)))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
