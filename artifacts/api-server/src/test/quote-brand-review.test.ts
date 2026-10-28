import { afterAll, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { db, pool, quotesTable, quoteLineItemsTable, quoteDocumentsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import router from "../routes";
import { ObjectStorageService } from "../lib/objectStorage";

// Explicit opt-in: produces a real App Storage export through the existing routes.
// Review data transcribed from the user's reference; never used by the renderer.
it.skipIf(!process.env.QUOTE_BRAND_REVIEW)("exports the reference review through normal produce/download routes", async () => {
  const app = express(); app.use(express.json());
  const log: any = { info() {}, warn() {}, error() {} };
  app.use((req, _res, next) => {
    (req as any).currentUser = { id: null, role: "Administrator" };
    (req as any).log = log; next();
  });
  app.use("/api", router);
  const api = supertest(app);
  const [quote] = await db.insert(quotesTable).values({
    quoteNumber: "WQ-2027-0160", customer: "PAR Electric", contactName: "Michael Wedge",
    project: "PAR New Holland 345kV", owner: "AES Ohio", aircraftRequested: "MD500/530",
    startYear: 2027, numYears: 3, showProjectTotal: false, excludeAircraft: false,
    dateRange: "Dec 2027/Jan 2028 - Dec 2029", duration: "~ 1 year",
    workProcedure: "Pulling sock line, clipping conductor, clipping fiber, spacers",
    issuedBy: "Ainsley Like", contactEmail: "mwedge@ParElectric.com", contactPhone: "-",
    wincoContactEmail: "alike@wincoservices.com", wincoContactPhone: "503.678.6060", dateIssued: "October 26, 2026",
    termsThreshold: 284, signatoryName: "Trever Walker", signatoryLabel: "President",
    signatoryTitle: "President", signatoryEntity: "Winco, Inc.",
    signatory2Name: "Ainsley Like", signatory2Label: "Project Manager",
    signatory2Title: "Project Manager", signatory2Entity: "Winco, Inc.",
    customerLogoPath: path.resolve("../../generated-artifacts/quote-review/customer.png"),
  }).returning();
  const stored: string[] = [];
  try {
    for (const [year, flight, mileage, diem, weekly] of [
      [2027, 993.24, 5.25, 298.2, 46364.04], [2028, 1042.9, 5.51, 313.11, 48682.24],
      [2029, 1095.05, 5.79, 328.77, 51116.35],
    ]) {
      const rows = [
        ["mobdemob", "Aircraft Mob/Demob", 15, 1, flight, "hr"],
        ["mobdemob", "Truck Mob/Demob", 1500, 1, mileage, "mi"],
        ["mobdemob", "Per Diem / Lodging", 4, 2, diem, "day_per_crew"],
        ["weekly", "Aircraft Weekly Rate", 1, 1, weekly, "week"],
        ["weekly", "Aircraft Flight Hours (18 hr min/wk)", 18, 1, flight, "hr"],
        ["weekly", "Per Diem / Lodging", 7, 2, diem, "day_per_crew"],
        ["weekly", "Onsite Truck Mileage", 600, 1, mileage, "mi"],
      ] as const;
      await db.insert(quoteLineItemsTable).values(rows.map(([section, label, timeDistance, units, rate, unit], sortOrder) => ({
        quoteId: quote.id, year, section, label, timeDistance, units, rate, unit, sortOrder,
        extension: Math.round(timeDistance * units * rate * 100) / 100, weeks: 1,
      })));
    }
    const before = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id));
    const produced = await api.post(`/api/quotes/${quote.id}/produce`).send({});
    expect(produced.status, JSON.stringify(produced.body)).toBe(200);
    const docs = produced.body.documents as { id: number; type: string; filePath: string }[];
    stored.push(...docs.map(d => d.filePath));
    const pdfDoc = docs.find(d => d.type === "pdf")!;
    const downloaded = await api.get(`/api/documents/${pdfDoc.id}/download`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on("data", c => chunks.push(c)); res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(downloaded.status).toBe(200);
    expect(await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id))).toEqual(before);
    const folder = path.resolve("../../generated-artifacts/quote-review"); mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `${process.env.QUOTE_BRAND_REVIEW}.pdf`), downloaded.body);
    const storage = new ObjectStorageService();
    const excel = docs.find(d => d.type === "xlsx")!;
    const file = await storage.getObjectEntityFile(excel.filePath);
    writeFileSync(path.join(folder, `${process.env.QUOTE_BRAND_REVIEW}.xlsx`), (await file.download())[0]);
  } finally {
    const storage = new ObjectStorageService();
    for (const objectPath of stored) await (await storage.getObjectEntityFile(objectPath)).delete();
    await db.delete(quoteDocumentsTable).where(eq(quoteDocumentsTable.quoteId, quote.id));
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id));
    await db.delete(quotesTable).where(eq(quotesTable.id, quote.id));
  }
}, 120000);
afterAll(async () => { await pool.end(); });
