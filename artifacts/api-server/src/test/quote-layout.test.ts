import { afterAll, describe, expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
import { db, pool, quotesTable, quoteAircraftTable, quoteLineItemsTable, quoteDocumentsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index";
import { ObjectStorageService } from "../lib/objectStorage";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";

const app = express();
app.use(express.json());
const log: any = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } };
app.use((req, _res, next) => {
  (req as any).currentUser = { id: 0, name: "Layout tester", role: req.headers["x-test-viewer"] ? "Viewer" : "Estimator", active: true };
  (req as any).log = log; next();
});
app.use("/api", router);
const api = supertest(app);
const ids: number[] = [];
afterAll(async () => {
  vi.restoreAllMocks();
  if (ids.length) {
    await db.delete(quoteDocumentsTable).where(inArray(quoteDocumentsTable.quoteId, ids));
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, ids));
    await db.delete(quoteAircraftTable).where(inArray(quoteAircraftTable.quoteId, ids));
    await db.delete(quotesTable).where(inArray(quotesTable.id, ids));
  }
  await pool.end();
});

describe("saved PDF layout", () => {
  it("validates, persists, clones and clears breaks without changing pricing or stored documents", async () => {
    const created = await api.post("/api/quotes").send({
      customer: "Layout fixture", project: "Saved page-break verification",
      pricingPath: "large_project", excludeAircraft: true, startYear: 2026,
    });
    expect(created.status).toBe(201);
    const id = created.body.quote.id;
    ids.push(id);
    expect(created.body.quote.pageBreaks).toEqual([]);
    await db.insert(quoteLineItemsTable).values({ quoteId: id, year: 2026, section: "weekly", label: "LAYOUT-ITEM", rate: 100, extension: 100, weeks: 2, isCustom: true });
    const original = (await api.get(`/api/quotes/${id}`)).body;
    const beforePreview = (await api.get(`/api/quotes/${id}/preview`)).body;
    const uploads = new Map<string, Buffer>();
    vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (name, bytes) => {
      const key = `/objects/${name}`; uploads.set(key, Buffer.from(bytes)); return key;
    });
    expect((await api.post(`/api/quotes/${id}/produce`).send({})).status).toBe(200);
    const originalDocs = await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, id));
    const originalPdf = uploads.get(originalDocs.find(d => d.type === "pdf")!.filePath)!;
    const originalExcel = uploads.get(originalDocs.find(d => d.type === "xlsx")!.filePath)!;
    const breaks = ["2026:year", "2026:weekly", "2035:lineman"];
    expect((await api.patch(`/api/quotes/${id}`).send({ pageBreaks: ["invalid"] })).status).toBe(400);
    expect((await api.patch(`/api/quotes/${id}`).set("x-test-viewer", "1").send({ pageBreaks: breaks })).status).toBe(403);
    expect((await api.patch(`/api/quotes/${id}`).send({ pageBreaks: breaks })).status).toBe(200);
    const saved = (await api.get(`/api/quotes/${id}`)).body;
    expect(saved.quote.pageBreaks).toEqual(breaks);
    expect(saved.quote.pricingInputsUpdatedAt).toEqual(original.quote.pricingInputsUpdatedAt);
    expect(saved.lineItems).toEqual(original.lineItems);
    expect((await api.get(`/api/quotes/${id}/preview`)).body).toEqual(beforePreview);
    expect(await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, id))).toEqual(originalDocs);
    const duplicate = await api.post(`/api/quotes/${id}/duplicate`).send({});
    expect(duplicate.status).toBe(201);
    ids.push(duplicate.body.quote.id);
    expect(duplicate.body.quote.pageBreaks).toEqual(breaks);
    // Generating lines must never rewrite year/section presentation identities.
    expect((await api.post(`/api/quotes/${id}/generate-line-items`).send({})).status).toBe(200);
    expect((await api.get(`/api/quotes/${id}`)).body.quote.pageBreaks).toEqual(breaks);
    expect((await api.post(`/api/quotes/${id}/produce`).send({})).status).toBe(200);
    const latestDocs = await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, id));
    const latestPdf = uploads.get(latestDocs.filter(d => d.type === "pdf").sort((a,b) => b.id-a.id)[0].filePath)!;
    const latestExcel = uploads.get(latestDocs.filter(d => d.type === "xlsx").sort((a,b) => b.id-a.id)[0].filePath)!;
    const dir = mkdtempSync(join(tmpdir(), "layout-api-"));
    try {
      const text = (bytes: Buffer, name: string) => {
        const path = join(dir, name); writeFileSync(path, bytes);
        return execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" }).split("\f").filter(p => p.trim());
      };
      expect(text(originalPdf, "before.pdf").findIndex(p => p.includes("LAYOUT-ITEM"))).toBe(0);
      expect(text(latestPdf, "after.pdf").findIndex(p => p.includes("LAYOUT-ITEM"))).toBe(1);
      const excelValues = async (bytes: Buffer, name: string) => {
        const path = join(dir, name); writeFileSync(path, bytes);
        const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(path);
        const rows: unknown[] = []; wb.getWorksheet("Estimate")!.eachRow(r => rows.push(r.values));
        return rows;
      };
      expect(await excelValues(latestExcel, "after.xlsx")).toEqual(await excelValues(originalExcel, "before.xlsx"));
    } finally { rmSync(dir, { recursive: true, force: true }); }
    await api.patch(`/api/quotes/${id}`).send({ pageBreaks: [] });
    expect((await api.get(`/api/quotes/${id}`)).body.quote.pageBreaks).toEqual([]);
  });
});
