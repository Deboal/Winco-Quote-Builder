import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, quotesTable, quoteLineItemsTable, quoteDocumentsTable } from "@workspace/db";
import { randomUUID } from "node:crypto";
import router from "../routes";
import * as documents from "../lib/documents";
import { refreshDocuments } from "../lib/documentRefresh";
import { ObjectStorageService } from "../lib/objectStorage";

const app = express();
app.use(express.json());
const log: any = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } };
app.use((req, _res, next) => {
  (req as any).currentUser = { id: null, name: "Refresh tester", role: req.headers["x-role"] ?? "Administrator", active: true };
  (req as any).log = log; next();
});
app.use("/api", router);
const api = supertest(app);
const ids: number[] = [];
async function fixture(status = "draft") {
  const [quote] = await db.insert(quotesTable).values({
    quoteNumber: `REFRESH-${randomUUID()}`, customer: "Refresh fixture", project: "Document triggers",
    startYear: 2026, status, termsThreshold: 284,
  }).returning();
  ids.push(quote.id);
  await db.insert(quoteLineItemsTable).values({ quoteId: quote.id, year: 2026, section: "weekly", label: "Saved price", rate: 123, extension: 246, weeks: 2 });
  return quote;
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(documents, "generatePdf").mockImplementation(async () => `/objects/${randomUUID()}.pdf`);
  vi.spyOn(documents, "generateExcel").mockImplementation(async () => `/objects/${randomUUID()}.xlsx`);
  vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockImplementation(async path => path as any);
  vi.spyOn(ObjectStorageService.prototype, "downloadObject").mockImplementation(async file =>
    new Response(String(file), { headers: { "Content-Type": "text/plain", "Cache-Control": "public, max-age=3600" } }));
});
afterAll(async () => {
  vi.restoreAllMocks();
  if (ids.length) {
    await db.delete(quoteDocumentsTable).where(inArray(quoteDocumentsTable.quoteId, ids));
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, ids));
    await db.delete(quotesTable).where(inArray(quotesTable.id, ids));
  }
  await pool.end();
});

describe("document refresh triggers", () => {
  it("reuses current documents, versions changed content and never regenerates prices", async () => {
    const quote = await fixture();
    const saved = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id));
    const first = await refreshDocuments(quote.id, null);
    expect(first.outcome).toBe("refreshed");
    expect((await refreshDocuments(quote.id, null)).outcome).toBe("current");
    await db.update(quotesTable).set({ termsOverride: ["Updated legal text"], pageBreaks: ["2026:weekly"], signatoryName: "Updated signer" }).where(eq(quotesTable.id, quote.id));
    const next = await refreshDocuments(quote.id, null);
    expect(next.outcome).toBe("refreshed");
    expect(await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, quote.id))).toHaveLength(4);
    expect(await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id))).toEqual(saved);
    // The existing preview extends the saved weekly line by its two-week factor.
    expect(vi.mocked(documents.generatePdf).mock.calls[1][1].years[0].weeklyTotal).toBe(492);
    expect(vi.mocked(documents.generatePdf).mock.calls[1][1]).toEqual(vi.mocked(documents.generatePdf).mock.calls[0][1]);
  });

  it("refreshes old-template and legacy records before download; original downloads remain immutable", async () => {
    const quote = await fixture();
    const [old] = await db.insert(quoteDocumentsTable).values({ quoteId: quote.id, type: "pdf", filePath: "/objects/legacy.pdf" }).returning();
    const response = await api.get(`/api/documents/${old.id}/download`).set("x-role", "Viewer");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.text).not.toContain("legacy.pdf");
    expect((await api.get(`/api/documents/${old.id}/original`)).text).toContain("legacy.pdf");
    const current = await refreshDocuments(quote.id, null);
    expect(current.outcome).toBe("current");
    await db.update(quoteDocumentsTable).set({ sourceFingerprint: "previous-template" }).where(eq(quoteDocumentsTable.quoteId, quote.id));
    expect((await refreshDocuments(quote.id, null)).outcome).toBe("refreshed");
  });

  it("blocks stale downloads and email preparation on renderer failure and preserves prior versions", async () => {
    const quote = await fixture();
    const first = await refreshDocuments(quote.id, null);
    await db.update(quotesTable).set({ project: "Changed project" }).where(eq(quotesTable.id, quote.id));
    vi.mocked(documents.generateExcel).mockRejectedValue(new Error("Storage unavailable"));
    expect((await api.get(`/api/documents/${first.documents[0].id}/download`)).status).toBe(500);
    expect((await api.post(`/api/quotes/${quote.id}/prepare-email`)).status).toBe(500);
    expect(await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, quote.id))).toHaveLength(2);
    expect((await api.get(`/api/documents/${first.documents[0].id}/original`)).status).toBe(200);
  });

  it("protects confirmed quotes including explicit produce, and cannot prepare missing protected documents", async () => {
    const quote = await fixture();
    const first = await refreshDocuments(quote.id, null);
    await db.update(quotesTable).set({ status: "confirmed", project: "Changed but protected" }).where(eq(quotesTable.id, quote.id));
    expect((await refreshDocuments(quote.id, null, true)).outcome).toBe("protected");
    expect((await api.get(`/api/documents/${first.documents[0].id}/download`)).text).toBe(first.documents[0].filePath);
    expect((await api.post(`/api/quotes/${quote.id}/prepare-email`)).status).toBe(200);
    expect((await api.post(`/api/quotes/${quote.id}/produce`)).status).toBe(409);
    expect(documents.generatePdf).toHaveBeenCalledTimes(1);
    const empty = await fixture("confirmed");
    expect((await api.post(`/api/quotes/${empty.id}/prepare-email`)).status).toBe(409);
  });

  it("prepares missing email files, enforces editor/admin permissions and reports partial bulk failures", async () => {
    const quote = await fixture();
    const protectedQuote = await fixture("confirmed");
    expect((await api.post(`/api/quotes/${quote.id}/prepare-email`).set("x-role", "Viewer")).status).toBe(403);
    const email = await api.post(`/api/quotes/${quote.id}/prepare-email`).set("x-role", "Estimator");
    expect(email.status).toBe(200);
    expect(email.body.documents).toHaveLength(2);
    expect((await api.post("/api/quotes/documents/refresh").set("x-role", "Estimator").send({ quoteIds: [quote.id] })).status).toBe(403);
    expect((await api.post("/api/quotes/documents/refresh").send({ quoteIds: [] })).status).toBe(400);
    expect((await api.post("/api/quotes/documents/refresh").send({ quoteIds: [1.5] })).status).toBe(400);
    const bulk = await api.post("/api/quotes/documents/refresh").send({ quoteIds: [quote.id, protectedQuote.id, 2147483647] });
    expect(bulk.status).toBe(200);
    expect(bulk.body.map((r: any) => r.outcome)).toEqual(["current", "protected", "failed"]);
  });

  it("coalesces concurrent refresh requests into a single new version", async () => {
    const quote = await fixture();
    const results = await Promise.all([refreshDocuments(quote.id, null), refreshDocuments(quote.id, null)]);
    expect(results.map(r => r.outcome).sort()).toEqual(["current", "refreshed"]);
    expect(documents.generatePdf).toHaveBeenCalledTimes(1);
  });

  it("detects edits to saved lines during rendering instead of publishing a mixed version", async () => {
    const quote = await fixture();
    vi.mocked(documents.generatePdf).mockImplementationOnce(async () => {
      await db.update(quoteLineItemsTable).set({ rate: 200, extension: 400 }).where(eq(quoteLineItemsTable.quoteId, quote.id));
      return "/objects/interrupted.pdf";
    });
    await expect(refreshDocuments(quote.id, null)).rejects.toThrow("Quote changed");
    expect(await db.select().from(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, quote.id))).toHaveLength(0);
  });
});
