import { beforeAll, afterAll, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { db, pool, quotesTable, quoteAircraftTable, quoteLineItemsTable, rateSchedulesTable, rateScheduleItemsTable, rateScheduleValuesTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index";
import { splitDailyQuantity } from "../lib/dailyPricing";

const app = express();
app.use(express.json());
const log: any = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return log; } };
app.use((req, _res, next) => {
  (req as any).currentUser = { id: 0, role: "Administrator", active: true };
  (req as any).log = log;
  next();
});
app.use("/api", router);
const api = supertest(app);
let scheduleId: number;
const quoteIds: number[] = [];
let itemIds: number[] = [];
beforeAll(async () => {
  const [schedule] = await db.insert(rateSchedulesTable).values({ name: "Daily regression isolated", isDefault: false, active: true }).returning();
  scheduleId = schedule.id;
  const rates = { ac_blended_hourly: 3797.777777777778, lineman_day: 2304, trailer_day: 300, per_diem: 200, mileage: 5, lineman_st: 100 };
  for (const [key, rate] of Object.entries(rates)) {
    const [item] = await db.insert(rateScheduleItemsTable).values({ scheduleId, itemKey: key, label: key, section: "weekly", unit: "day", sortOrder: 0 }).returning();
    itemIds.push(item.id);
    await db.insert(rateScheduleValuesTable).values([2026, 2027].map(year => ({ scheduleItemId: item.id, year, rate: year === 2026 ? rate : rate * 2 })));
  }
});
afterAll(async () => {
  if (quoteIds.length) {
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, quoteIds));
    await db.delete(quoteAircraftTable).where(inArray(quoteAircraftTable.quoteId, quoteIds));
    await db.delete(quotesTable).where(inArray(quotesTable.id, quoteIds));
  }
  if (itemIds.length) await db.delete(rateScheduleValuesTable).where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds));
  if (scheduleId) {
    await db.delete(rateScheduleItemsTable).where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
    await db.delete(rateSchedulesTable).where(eq(rateSchedulesTable.id, scheduleId));
  }
  await pool.end();
});
async function create(extra: Record<string, unknown> = {}) {
  const result = await api.post("/api/quotes").send({ customer: "Daily test", project: "Daily test", pricingPath: "standard", startYear: 2026, dailyQuote: true, billableDays: 3, trailerCount: 2, linemanCount: 2, crewSize: 0, truckCount: 0, mobLinemanHours: 0, rateScheduleId: scheduleId, ...extra });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  quoteIds.push(result.body.quote.id);
  return result.body;
}
describe("explicit daily quotes", () => {
  it("allocates exact calendar shares and an even fallback without weekly rounding", () => {
    const base = { startYear: 2026, numYears: 2, startDate: "2026-12-31", endDate: "2027-01-02" };
    expect([...splitDailyQuantity(base, 3).values()]).toEqual([1, 2]);
    const values = [...splitDailyQuantity({ ...base, startDate: null, endDate: null }, 0.3).values()];
    expect(values.reduce((s, n) => s + n, 0)).toBe(0.3);
  });
  it("persists, edits, generates and duplicates full quantities with no hidden multipliers", async () => {
    const created = await create();
    const id = created.quote.id;
    expect(created.quote).toMatchObject({ dailyQuote: true, billableDays: 3, trailerCount: 2, useDailyRate: false });
    const ac = created.aircraft[0];
    const patched = await api.patch(`/api/quote-aircraft/${ac.id}`).send({ dailyFlightHours: 2, dailyMobHours: 1, dailyDemobHours: 0.5 });
    expect(patched.status).toBe(200);
    const generate = await api.post(`/api/quotes/${id}/generate-line-items`).send({});
    expect(generate.status, JSON.stringify(generate.body)).toBe(200);
    const detail = (await api.get(`/api/quotes/${id}`)).body;
    expect(detail.aircraft[0]).toMatchObject({ dailyFlightHours: 2, dailyMobHours: 1, dailyDemobHours: 0.5 });
    const lines = detail.lineItems;
    expect(lines.every((l: any) => l.weeks === 1)).toBe(true);
    expect(lines.find((l: any) => l.label === "Lineman Daily Wages").extension).toBe(13824);
    expect(lines.find((l: any) => l.label === "Trailer Daily Rate").extension).toBe(1800);
    expect(lines.find((l: any) => l.label.includes("Flight Hours")).extension).toBe(7595.56);
    const preview = (await api.get(`/api/quotes/${id}/preview`)).body;
    expect(preview.projectDays).toBe(3);
    expect(preview.grandTotal).toBe(28916.23);
    const duplicate = await api.post(`/api/quotes/${id}/duplicate`).send({});
    expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(201);
    const dupId = duplicate.body.quote.id;
    quoteIds.push(dupId);
    expect(duplicate.body.quote).toMatchObject({ dailyQuote: true, billableDays: 3, trailerCount: 2 });
    expect(duplicate.body.aircraft[0].dailyFlightHours).toBe(2);
    expect((await api.post(`/api/quotes/${dupId}/generate-line-items`).send({})).status).toBe(200);
    expect((await api.get(`/api/quotes/${dupId}/preview`)).body.grandTotal).toBe(preview.grandTotal);
    expect((await api.patch(`/api/quotes/${id}`).send({ billableDays: 4 })).body.quote.billableDays).toBe(4);
    const add = await api.post(`/api/quotes/${id}/aircraft`).send({ aircraftName: "Second aircraft", weeksOnProject: 1, avgHoursPerWeek: 18, dailyFlightHours: 0.75, dailyMobHours: 0.25, dailyDemobHours: 0.5 });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    const second = add.body.aircraft.find((a: any) => a.aircraftName === "Second aircraft");
    expect(second.dailyFlightHours).toBe(0.75);
    expect((await api.patch(`/api/quote-aircraft/${second.id}`).send({ dailyFlightHours: -1 })).status).toBe(400);
    expect((await api.delete(`/api/quote-aircraft/${second.id}`)).status).toBe(200);
  });
  it("uses each year's rates, puts mob first and demob last, and supports no-total display", async () => {
    const q = await create({ startDate: "2026-12-31", endDate: "2027-01-02", quoteType: "weekly_indicative" });
    expect(q.quote.showProjectTotal).toBe(false);
    await api.patch(`/api/quote-aircraft/${q.aircraft[0].id}`).send({ dailyFlightHours: 3, dailyMobHours: 1, dailyDemobHours: 1 });
    expect((await api.post(`/api/quotes/${q.quote.id}/generate-line-items`).send({})).status).toBe(200);
    const preview = (await api.get(`/api/quotes/${q.quote.id}/preview`)).body;
    expect(preview.years.map((y: any) => y.days)).toEqual([1, 2]);
    expect(preview.years[0].weeklyTotal).toBe(9005.78);
    expect(preview.years[1].weeklyTotal).toBe(36023.11);
    expect(preview.years[0].mobTotal).toBe(3797.78);
    expect(preview.years[1].mobTotal).toBe(7595.56);
  });
  it("rejects unsupported modes, negative quantities and missing active rates without deleting saved lines", async () => {
    expect((await api.post("/api/quotes").send({ customer: "X", project: "X", pricingPath: "standard", startYear: 2026, dailyQuote: true, useDailyRate: true })).status).toBe(400);
    const q = await create({ excludeAircraft: true });
    const id = q.quote.id;
    expect((await api.patch(`/api/quotes/${id}`).send({ billableDays: 0 })).status).toBe(400);
    expect((await api.patch(`/api/quotes/${id}`).send({ trailerCount: -1 })).status).toBe(400);
    expect((await api.patch(`/api/quotes/${id}`).send({ pricingPath: "large_project" })).status).toBe(400);
    await api.post(`/api/quotes/${id}/generate-line-items`).send({});
    const before = (await api.get(`/api/quotes/${id}`)).body.lineItems;
    await api.patch(`/api/quotes/${id}`).send({ startYear: 2036 });
    expect((await api.post(`/api/quotes/${id}/generate-line-items`).send({})).status).toBe(400);
    expect((await api.get(`/api/quotes/${id}`)).body.lineItems).toEqual(before);
    await api.patch(`/api/quotes/${id}`).send({ linemanCount: 0, trailerCount: 0 });
    expect((await api.post(`/api/quotes/${id}/generate-line-items`).send({})).status).toBe(200);
  });
});