import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, quotesTable, quoteDocumentsTable, quoteAircraftTable, pricingConfigTable } from "@workspace/db";
import { buildQuotePreview } from "./quotePreview";
import { generatePdf, generateExcel } from "./documents";

// Bump whenever document layout or default wording changes.
export const DOCUMENT_TEMPLATE_VERSION = "2026-12-large-min-lineman-noun-1";
export class DocumentRefreshError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
type Connection = Pick<typeof db, "select">;
async function snapshot(id: number, connection: Connection) {
  const [quote] = await connection.select().from(quotesTable).where(eq(quotesTable.id, id));
  if (!quote) throw new DocumentRefreshError("Quote not found", 404);
  const preview = await buildQuotePreview(id, connection);
  if (!preview) throw new DocumentRefreshError("Quote not found", 404);
  const [config] = await connection.select().from(pricingConfigTable).limit(1);
  const aircraft = (await connection.select().from(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, id)))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const threshold = quote.termsThreshold ?? config?.perDiemDirectbillThreshold ?? 284;
  // Lifecycle metadata does not change the rendered document.
  const { updatedAt, status, createdAt, ...content } = quote;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    version: DOCUMENT_TEMPLATE_VERSION, content, preview, aircraft, threshold,
  })).digest("hex");
  return { quote, preview, aircraft, threshold, fingerprint };
}

export async function latestDocuments(id: number, connection: Connection = db) {
  const rows = await connection.select().from(quoteDocumentsTable)
    .where(eq(quoteDocumentsTable.quoteId, id)).orderBy(desc(quoteDocumentsTable.id));
  return ["pdf", "xlsx"].flatMap(type => {
    const doc = rows.find(row => row.type === type);
    return doc ? [doc] : [];
  });
}

/** Generate from saved line items only. Never calls pricing/line generation. */
export async function refreshDocuments(id: number, userId: number | null, force = false) {
  return db.transaction(async tx => {
    // Cross-process lock prevents download, email and bulk jobs racing on a quote.
    await tx.execute(sql`select pg_advisory_xact_lock(87211, ${id})`);
    await tx.execute(sql`select id from quotes where id = ${id} for update`);
    const before = await snapshot(id, tx);
    const existing = await latestDocuments(id, tx);
    if (!["draft", "produced"].includes(before.quote.status)) {
      return { outcome: "protected" as const, documents: existing };
    }
    if (!force && existing.length === 2 && existing.every(doc => doc.sourceFingerprint === before.fingerprint)) {
      return { outcome: "current" as const, documents: existing };
    }
    const { quote, preview, aircraft, threshold } = before;
    const pdf = await generatePdf(quote, preview, quote.estimateDetails ?? [], threshold, aircraft, quote.termsOverride ?? []);
    const xlsx = await generateExcel(quote, preview, quote.estimateDetails ?? [], aircraft, threshold, quote.termsOverride ?? []);
    // Fail closed if edits or confirmation happened while Chromium was working.
    const after = await snapshot(id, tx);
    if (after.fingerprint !== before.fingerprint || after.quote.status !== quote.status) {
      throw new DocumentRefreshError("Quote changed while documents were generating. Please try again.");
    }
    const documents = await tx.insert(quoteDocumentsTable).values([
      { quoteId: id, type: "pdf", filePath: pdf, generatedBy: userId, sourceFingerprint: before.fingerprint },
      { quoteId: id, type: "xlsx", filePath: xlsx, generatedBy: userId, sourceFingerprint: before.fingerprint },
    ]).returning();
    // Append-only: prior versions remain downloadable and are never overwritten.
    await tx.update(quotesTable).set({ status: "produced" })
      .where(and(eq(quotesTable.id, id), eq(quotesTable.status, quote.status)));
    return { outcome: "refreshed" as const, documents };
  });
}
