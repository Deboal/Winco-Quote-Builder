import { Router, type IRouter } from "express";
import { desc } from "drizzle-orm";
import { db, quotesTable, quoteLineItemsTable } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import { mapQuote } from "../lib/serializers";
import { round2 } from "../lib/money";

const router: IRouter = Router();

router.get("/dashboard/summary", requireAuth, async (_req, res) => {
  const quotes = await db.select().from(quotesTable);
  const lineItems = await db.select().from(quoteLineItemsTable);

  const draftCount = quotes.filter((q) => q.status === "draft").length;
  const confirmedCount = quotes.filter((q) => q.status === "confirmed").length;
  const producedCount = quotes.filter((q) => q.status === "produced").length;

  const weeksByQuote = new Map(quotes.map((q) => [q.id, q]));
  let totalQuotedValue = 0;
  const byQuote = new Map<number, { mob: number; recurring: number }>();
  for (const li of lineItems) {
    const acc = byQuote.get(li.quoteId) ?? { mob: 0, recurring: 0 };
    if (li.section === "mobdemob") acc.mob += li.extension;
    else acc.recurring += li.extension;
    byQuote.set(li.quoteId, acc);
  }
  for (const [quoteId, acc] of byQuote) {
    const q = weeksByQuote.get(quoteId);
    const weeks = q?.weeksOnProject && q.weeksOnProject > 0 ? q.weeksOnProject : 1;
    totalQuotedValue += acc.mob + acc.recurring * weeks;
  }

  const recent = await db
    .select()
    .from(quotesTable)
    .orderBy(desc(quotesTable.updatedAt))
    .limit(8);

  res.json({
    totalQuotes: quotes.length,
    draftCount,
    confirmedCount,
    producedCount,
    totalQuotedValue: round2(totalQuotedValue),
    recentQuotes: recent.map(mapQuote),
  });
});

export default router;
