import {
  db,
  quotesTable,
  quoteLineItemsTable,
  quoteAircraftTable,
  quoteLinemanDetailTable,
  quoteDocumentsTable,
  localsTable,
  classificationsTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  mapQuote,
  mapLineItem,
  mapQuoteAircraft,
  mapLinemanDetail,
  mapDocument,
} from "./serializers";

export async function buildQuoteEnvelope(quoteId: number) {
  const [quote] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, quoteId))
    .limit(1);
  if (!quote) return null;

  const [lineItems, aircraftRows, linemanRows, documents, locals, classes] =
    await Promise.all([
      db
        .select()
        .from(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.quoteId, quoteId)),
      db
        .select()
        .from(quoteAircraftTable)
        .where(eq(quoteAircraftTable.quoteId, quoteId)),
      db
        .select()
        .from(quoteLinemanDetailTable)
        .where(eq(quoteLinemanDetailTable.quoteId, quoteId)),
      db
        .select()
        .from(quoteDocumentsTable)
        .where(eq(quoteDocumentsTable.quoteId, quoteId)),
      db.select().from(localsTable),
      db.select().from(classificationsTable),
    ]);

  const localName = new Map(locals.map((l) => [l.id, l.name]));
  const classLabel = new Map(classes.map((c) => [c.id, c.label]));

  return {
    quote: mapQuote(quote),
    estimateDetails: quote.estimateDetails ?? [],
    termsThreshold: quote.termsThreshold ?? null,
    termsOverride: quote.termsOverride ?? [],
    aircraft: aircraftRows
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map(mapQuoteAircraft),
    lineItems: lineItems
      .sort((a, b) => a.year - b.year || a.sortOrder - b.sortOrder)
      .map(mapLineItem),
    lineman: linemanRows.map((r) =>
      mapLinemanDetail(
        r,
        localName.get(r.localId) ?? null,
        classLabel.get(r.classificationId) ?? null,
      ),
    ),
    documents: documents.map(mapDocument),
  };
}
