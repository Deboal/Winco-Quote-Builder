/**
 * Large projects have no weekly flight-hour minimum, and hour-priced lineman
 * lines use the Lineman multiplier (overridable per line item).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  db, pool, quotesTable, quoteAircraftTable, quoteLineItemsTable,
  aircraftTable, largeProjectCostBasisTable, marginTiersTable,
  rateSchedulesTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index";
import { generatePdf, generateExcel, buildHtml } from "../lib/documents";
import { buildQuotePreview } from "../lib/quotePreview";
import { ObjectStorageService } from "../lib/objectStorage";
import { DOCUMENT_TEMPLATE_VERSION } from "../lib/documentRefresh";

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

let aircraftId = 0;
let marginId = 0;
let scheduleId = 0;
const quoteIds: number[] = [];

beforeAll(async () => {
  const [ac] = await db.insert(aircraftTable).values({ name: "Large min regression aircraft", active: true }).returning();
  aircraftId = ac.id;
  await db.insert(largeProjectCostBasisTable).values({ aircraftId, baseYear: 2026, hourlyCost: 100, weeklyCost: 1000 });
  const [tier] = await db.insert(marginTiersTable).values({ label: "Large min regression margin", margin: 0.2 }).returning();
  marginId = tier.id;
  const [schedule] = await db.select().from(rateSchedulesTable).limit(1);
  scheduleId = schedule?.id ?? 0;
});

afterAll(async () => {
  if (quoteIds.length) {
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, quoteIds));
    await db.delete(quoteAircraftTable).where(inArray(quoteAircraftTable.quoteId, quoteIds));
    await db.delete(quotesTable).where(inArray(quotesTable.id, quoteIds));
  }
  await db.delete(largeProjectCostBasisTable).where(eq(largeProjectCostBasisTable.aircraftId, aircraftId));
  await db.delete(aircraftTable).where(eq(aircraftTable.id, aircraftId));
  await db.delete(marginTiersTable).where(eq(marginTiersTable.id, marginId));
  await pool.end();
});

async function createQuote(pricingPath: "standard" | "large_project") {
  const res = await api.post("/api/quotes").send({
    customer: "Minimum regression",
    project: `${pricingPath} hours`,
    aircraftRequested: "Large min regression aircraft",
    pricingPath,
    startYear: 2026,
    numYears: 1,
    weeksOnProject: 2,
    marginTierId: pricingPath === "large_project" ? marginId : undefined,
    rateScheduleId: pricingPath === "standard" ? scheduleId || undefined : undefined,
    crewSize: 6,
    linemanCount: 4,
    truckCount: 3,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  quoteIds.push(res.body.quote.id);
  return res.body;
}

describe("large project weekly minimum", () => {
  it("defaults new large-project aircraft to 0 hours and generates no flight-hour minimum line", async () => {
    const created = await createQuote("large_project");
    expect(created.aircraft[0].avgHoursPerWeek).toBe(0);

    const gen = await api.post(`/api/quotes/${created.quote.id}/generate-line-items`).send({});
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    const labels = (gen.body.lineItems as { label: string; timeDistance: number; extension: number }[]).map((l) => l.label);
    expect(labels.some((l) => /Flight Hours/i.test(l))).toBe(false);
    expect(labels.some((l) => /Weekly Rate/i.test(l))).toBe(true);
    expect(gen.body.lineItems.every((l: { extension: number; label: string }) => !/Flight Hours/i.test(l.label) || l.extension === 0)).toBe(true);

    const loaded = await api.get(`/api/quotes/${created.quote.id}`);
    expect(loaded.body.aircraft[0].avgHoursPerWeek).toBe(0);
    expect(loaded.body.lineItems.some((l: { label: string }) => /Flight Hours/i.test(l.label))).toBe(false);
  });

  it("still bills estimated large-project flight hours when the estimator enters them", async () => {
    const created = await createQuote("large_project");
    const aircraftRowId = created.aircraft[0].id;
    expect((await api.patch(`/api/quote-aircraft/${aircraftRowId}`).send({ avgHoursPerWeek: 6 })).status).toBe(200);
    const gen = await api.post(`/api/quotes/${created.quote.id}/generate-line-items`).send({});
    expect(gen.status).toBe(200);
    const flight = gen.body.lineItems.find((l: { label: string }) => /Flight Hours/i.test(l.label));
    expect(flight).toBeDefined();
    expect(flight.timeDistance).toBe(6);
    expect(flight.extension).toBeGreaterThan(0);
  });

  it("keeps the standard-path 18 hour weekly default", async () => {
    if (!scheduleId) return;
    const created = await createQuote("standard");
    expect(created.aircraft[0].avgHoursPerWeek).toBe(18);
    const gen = await api.post(`/api/quotes/${created.quote.id}/generate-line-items`).send({});
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    const flight = gen.body.lineItems.find((l: { label: string }) => /Flight Hours/i.test(l.label));
    expect(flight).toBeDefined();
    expect(flight.timeDistance).toBe(18);
  });
});

describe("lineman travel wages multiplier noun", () => {
  it("defaults Lineman Travel Wages to Lineman with the quote crew count and persists overrides into PDF, preview, and Excel", async () => {
    const created = await createQuote("large_project");
    const id = created.quote.id as number;
    expect((await api.post(`/api/quotes/${id}/generate-line-items`)).status).toBe(200);

    const added = await api.post(`/api/quotes/${id}/line-items`).send({
      year: 2026,
      section: "mobdemob",
      label: "Lineman Travel Wages",
      timeDistance: 32,
      units: 4,
      rate: 172.8,
      unit: "hr",
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body.noun).toBe("Lineman");
    expect(added.body.units).toBe(4);

    const preview = await api.get(`/api/quotes/${id}/preview`);
    expect(preview.status).toBe(200);
    const previewItem = preview.body.years
      .flatMap((y: any) => y.sections)
      .flatMap((s: any) => s.items)
      .find((it: any) => it.label === "Lineman Travel Wages");
    expect(previewItem.noun).toBe("Lineman");

    const [quote] = await db.select().from(quotesTable).where(eq(quotesTable.id, id));
    const previewData = (await buildQuotePreview(id))!;
    const html = buildHtml(quote, previewData, [], 284, created.aircraft);
    expect(html).toContain("32.00 hours × 4 Linemen");
    expect(html).not.toContain("32.00 hours × 4 Aircraft");

    const overridden = await api.patch(`/api/quote-line-items/${added.body.id}`).send({ noun: "Crew", units: 5 });
    expect(overridden.status).toBe(200);
    expect(overridden.body.noun).toBe("Crew");
    expect(overridden.body.units).toBe(5);

    const reloaded = await api.get(`/api/quotes/${id}`);
    const saved = reloaded.body.lineItems.find((l: any) => l.id === added.body.id);
    expect(saved.noun).toBe("Crew");
    expect(saved.units).toBe(5);

    const uploads: Buffer[] = [];
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (_name, bytes) => {
      uploads.push(Buffer.from(bytes));
      return "/objects/test";
    });
    const previewAfter = (await buildQuotePreview(id))!;
    const [quoteAfter] = await db.select().from(quotesTable).where(eq(quotesTable.id, id));
    await generatePdf(quoteAfter, previewAfter, ["Noun override"], 284);
    await generateExcel(quoteAfter, previewAfter, ["Noun override"]);
    const dir = mkdtempSync(join(tmpdir(), "winco-noun-"));
    try {
      const pdf = join(dir, "quote.pdf"), xlsx = join(dir, "quote.xlsx");
      writeFileSync(pdf, uploads[0]);
      writeFileSync(xlsx, uploads[1]);
      const text = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" });
      expect(text).toContain("Lineman Travel Wages");
      expect(text).toMatch(/32\.00 hours\s+×\s+5 Crew/);
      expect(text).not.toMatch(/32\.00 hours\s+×\s+5 Aircraft/);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(xlsx);
      const values: string[] = [];
      wb.getWorksheet("Estimate")!.eachRow((row) => values.push(JSON.stringify(row.values)));
      expect(values.some((v) => v.includes("32.00 hours × 5 Crew"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      vi.restoreAllMocks();
    }
  });

  it("renders Per Diem / Lodging with Crew rather than Aircraft when noun is missing", async () => {
    const created = await createQuote("large_project");
    const id = created.quote.id as number;
    await db.insert(quoteLineItemsTable).values({
      quoteId: id,
      year: 2026,
      section: "weekly",
      label: "Per Diem / Lodging",
      timeDistance: 7,
      units: 6,
      rate: 200,
      extension: 8400,
      unit: "hr",
      noun: null,
      weeks: 1,
    });
    const [quote] = await db.select().from(quotesTable).where(eq(quotesTable.id, id));
    const previewData = (await buildQuotePreview(id))!;
    const html = buildHtml(quote, previewData, [], 284, created.aircraft);
    expect(html).toContain("7.00 hours × 6 Crew");
    expect(html).not.toContain("7.00 hours × 6 Aircraft");
  });

  it("bumps the document template version for the noun/minimum display change", () => {
    expect(DOCUMENT_TEMPLATE_VERSION).toBe("2026-12-large-min-lineman-noun-1");
  });
});
