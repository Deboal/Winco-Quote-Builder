import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
import { db, pool, localsTable, localRateYearsTable, localRoleWagesTable, classificationsTable, quotesTable, quoteLinemanDetailTable, quoteLineItemsTable, quoteDocumentsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes";
import { DEFAULT_OT_CONFIG } from "../lib/pricing";
import { ensureUnionDateIdentity } from "../lib/unionMigration";
import { buildQuotePreview } from "../lib/quotePreview";
import { buildHtml, generateExcel, generatePdf } from "../lib/documents";
import { ObjectStorageService } from "../lib/objectStorage";
import ExcelJS from "exceljs";
import { unionQuoteDraft } from "@workspace/api-zod";

let role = "Administrator";
const app = express(); app.use(express.json());
app.use((req, _res, next) => {
  (req as any).currentUser = { id: null, role };
  (req as any).log = { info() {}, error() {}, warn() {} };
  next();
});
app.use("/api", router);
const api = supertest(app);
let localId: number, classificationId: number, quoteId: number, firstId: number, nextId: number;
const quoteIds: number[] = [];
const objects: string[] = [];
const storage = new ObjectStorageService();
const uploads = new Map<string, Buffer>();
const body = () => ({
  localId, year: 2027, workweekStart: "2027-01-29",
  targetMargin: 0.25, weeks: 2.5,
  crew: [{ classificationId, qty: 2, hoursReg: 40, hoursOt: 10 }],
  schedule: { wdDays: 5, wdHrs: 10, satHrs: 0, sunHrs: 0, holHrs: 0, weeks: 2.5 },
});
beforeAll(async () => {
  vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (name, bytes) => {
    const path = `/objects/${name}`;
    uploads.set(path, Buffer.from(bytes));
    return path;
  });
  vi.spyOn(ObjectStorageService.prototype, "readObjectBytes").mockImplementation(async (path) => {
    const bytes = uploads.get(path);
    if (!bytes) throw new Error(`Missing uploaded object ${path}`);
    return bytes;
  });
  await ensureUnionDateIdentity();
  const [cls] = await db.insert(classificationsTable).values({ label: "Union date fixture", active: true }).returning();
  classificationId = cls.id;
  const res = await api.post("/api/locals").send({
    localNumber: `date-${Date.now()}`, name: "Union date fixture", otConfig: DEFAULT_OT_CONFIG,
    rateYears: [{ year: 2027, effectiveDate: "2027-01-01", otConfig: DEFAULT_OT_CONFIG, roleWages: [{ classificationId, hourlyWage: 50 }] }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201); localId = res.body.id;
  firstId = (await api.get(`/api/locals/${localId}/rate-years`)).body[0].id;
  const second = await api.post(`/api/locals/${localId}/rate-years`).send({ year: 2027, effectiveDate: "2027-02-01", roleWages: [{ classificationId, hourlyWage: 60 }] });
  expect(second.status, JSON.stringify(second.body)).toBe(201); nextId = second.body.id;
  const [q] = await db.insert(quotesTable).values({
    quoteNumber: "UNION-DATE-TEST", customer: "Fixture", project: "Week-start rate validation",
    startYear: 2027, weeksOnProject: 2.5, excludeAircraft: true, startDate: "2027-01-29", endDate: "2027-02-15",
  }).returning(); quoteId = q.id; quoteIds.push(q.id);
});
afterAll(async () => {
  role = "Administrator";
  vi.restoreAllMocks();
  uploads.clear();
  for (const id of quoteIds) {
    await db.delete(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, id));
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

describe("effective-dated union schedule and quote lifecycle", () => {
  it("persists multiple schedules per year and rejects duplicate dates / invalid dates", async () => {
    const rows = (await api.get(`/api/locals/${localId}/rate-years`)).body;
    expect(rows.map((r: any) => r.effectiveDate.slice(0, 10))).toEqual(["2027-01-01", "2027-02-01"]);
    expect((await api.post(`/api/locals/${localId}/rate-years`).send({ year: 2028, effectiveDate: "2027-02-01" })).status).toBe(409);
    expect((await api.patch(`/api/rate-years/${nextId}`).send({ effectiveDate: "2027-01-01" })).status).toBe(409);
    expect((await api.patch(`/api/rate-years/${nextId}`).send({ effectiveDate: "2027-02-30" })).status).toBe(400);
    expect((await api.post(`/api/locals/${localId}/rate-years`).send({ year: 2028 })).status).toBe(400);
  });
  it("keeps viewer permissions and allows estimator date edits", async () => {
    role = "Viewer";
    expect((await api.patch(`/api/rate-years/${nextId}`).send({ effectiveDate: "2027-02-02" })).status).toBe(403);
    expect((await api.delete(`/api/rate-years/${nextId}`)).status).toBe(403);
    role = "Estimator";
    expect((await api.patch(`/api/rate-years/${nextId}`).send({ effectiveDate: "2027-02-01" })).status).toBe(200);
    role = "Administrator";
  });
  it("preview → save → reopen agrees and repeated apply replaces rather than duplicates", async () => {
    const preview = await api.post("/api/lineman/compute").send(body());
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.periods.map((p: any) => [p.weeks, p.lines[0].wage])).toEqual([[1, 50], [1.5, 60]]);
    for (let i = 0; i < 2; i++) {
      const saved = await api.post(`/api/quotes/${quoteId}/lineman`).send(body());
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      expect(saved.body.lineItems).toHaveLength(2);
      expect(saved.body.lineman).toHaveLength(1);
      expect(saved.body.lineman[0].scheduleSnapshot.workweekStart).toBe("2027-01-29");
      expect(saved.body.lineman[0].scheduleSnapshot.periods).toEqual(preview.body.periods);
    }
    const quotePreview = await buildQuotePreview(quoteId);
    expect(quotePreview!.grandTotal).toBe(preview.body.totalSell);
    expect(quotePreview!.years[0].weeks).toBe(2.5);
    expect(quotePreview!.years[0].sections[0].subtotal).toBe(preview.body.totalSell);
  });
  it("missing wage/coverage cannot replace an already saved crew", async () => {
    const before = (await api.get(`/api/quotes/${quoteId}`)).body.lineItems;
    const noWage = { ...body(), crew: [{ classificationId: 9999999, qty: 1, hoursReg: 40 }] };
    expect((await api.post(`/api/quotes/${quoteId}/lineman`).send(noWage)).status).toBe(400);
    expect((await api.post(`/api/quotes/${quoteId}/lineman`).send({ ...body(), workweekStart: "2026-12-31" })).status).toBe(400);
    expect((await api.get(`/api/quotes/${quoteId}`)).body.lineItems).toEqual(before);
  });
  it("resolves changing OT rules identically in live periods and saved crew, with explicit override support", async () => {
    const changedOt = { ...DEFAULT_OT_CONFIG, otMult: 2, satMult: 2 };
    await api.patch(`/api/rate-years/${nextId}`).send({ otConfig: changedOt });
    // Frontend's crew buckets initially use 1.5x. The raw schedule must be
    // allocated again per period, rather than freezing those first-week buckets.
    const input = { ...body(), crew: [{ classificationId, qty: 2, hoursReg: 40, premiums: [{ multiplier: 1.5, hours: 10 }] }] };
    const live = await api.post("/api/lineman/compute").send(input);
    const override = await api.post("/api/lineman/compute").send({ ...input, otConfigOverride: DEFAULT_OT_CONFIG });
    expect(live.status).toBe(200);
    expect(live.body.periods[1].crewWeeklyCost).toBeGreaterThan(override.body.periods[1].crewWeeklyCost);
    for (const [request, preview] of [[input, live], [{ ...input, otConfigOverride: DEFAULT_OT_CONFIG }, override]] as const) {
      const save = await api.post(`/api/quotes/${quoteId}/lineman`).send(request);
      expect(save.status, JSON.stringify(save.body)).toBe(201);
      expect(save.body.lineman[0].scheduleSnapshot.periods).toEqual(preview.body.periods);
      expect((await buildQuotePreview(quoteId))!.grandTotal).toBe(preview.body.totalSell);
    }
    await api.patch(`/api/rate-years/${nextId}`).send({ otConfig: DEFAULT_OT_CONFIG });
    await api.post(`/api/quotes/${quoteId}/lineman`).send(body());
  });
  it.each([1.14, 2.5])("standalone new quote preserves exactly %s weeks and preview totals", async weeks => {
    const draft = unionQuoteDraft("Standalone fixture", "Exact fractional weeks", "2027-01-29", weeks);
    expect(draft).not.toHaveProperty("endDate");
    const created = await api.post("/api/quotes").send({ ...draft, excludeAircraft: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.quote.id; quoteIds.push(id);
    expect(created.body.quote.weeksOnProject).toBe(weeks);
    const request = { ...body(), weeks, schedule: { ...body().schedule, weeks } };
    const preview = await api.post("/api/lineman/compute").send(request);
    const saved = await api.post(`/api/quotes/${id}/lineman`).send(request);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.lineman[0].scheduleSnapshot.periods).toEqual(preview.body.periods);
    expect((await buildQuotePreview(id))!.grandTotal).toBe(preview.body.totalSell);
  });
  it("clones snapshots; schedule edits/deletion leave saved prices and preview intact", async () => {
    const before = (await api.get(`/api/quotes/${quoteId}`)).body;
    const clone = await api.post(`/api/quotes/${quoteId}/duplicate`).send({});
    expect(clone.status, JSON.stringify(clone.body)).toBe(201);
    const id = clone.body.quote.id; quoteIds.push(id);
    expect(clone.body.lineman[0].scheduleSnapshot).toEqual(before.lineman[0].scheduleSnapshot);
    expect((await buildQuotePreview(id))!.grandTotal).toBe((await buildQuotePreview(quoteId))!.grandTotal);
    expect((await api.patch(`/api/rate-years/${firstId}`).send({ roleWages: [{ classificationId, hourlyWage: 55 }] })).status).toBe(200);
    expect((await api.delete(`/api/rate-years/${nextId}`)).status).toBe(204);
    const after = (await api.get(`/api/quotes/${quoteId}`)).body;
    expect(after.lineItems).toEqual(before.lineItems);
    expect(after.lineman).toEqual(before.lineman);
  });
  it("renders saved period quantities and extensions in PDF HTML and real Excel/PDF exports", async () => {
    const [quote] = await db.select().from(quotesTable).where(eq(quotesTable.id, quoteId));
    const preview = (await buildQuotePreview(quoteId))!;
    const html = buildHtml(quote, preview, [], 284, []);
    expect(html).toContain("effective 2027-02-01");
    expect(html).toContain("1.50 weeks");
    expect(html).toContain("Lineman periods total");
    expect(html).not.toContain("[rate period]");
    expect(html).not.toContain("&times; 2.5 weeks on project");
    const excel = await generateExcel(quote, preview, [], [], 284);
    objects.push(excel);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await storage.readObjectBytes(excel) as any);
    const cells: any[] = []; wb.worksheets[0].eachRow(row => row.eachCell(cell => cells.push(cell.value)));
    expect(cells).toContain(preview.grandTotal);
    expect(cells.some(c => typeof c === "string" && c.includes("1.50 weeks"))).toBe(true);
    const pdf = await generatePdf(quote, preview, [], 284, []);
    objects.push(pdf);
    expect((await storage.readObjectBytes(pdf)).subarray(0, 4).toString()).toBe("%PDF");
  }, 120000);
  it("protects confirmed quotes from explicit reapply", async () => {
    await db.update(quotesTable).set({ status: "confirmed" }).where(eq(quotesTable.id, quoteId));
    expect((await api.post(`/api/quotes/${quoteId}/lineman`).send(body())).status).toBe(409);
  });
});
