import { db, quotesTable, quoteLineItemsTable, quoteLinemanDetailTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { round2 } from "./money";
import { mapLineItem } from "./serializers";

function weeklyScheduleLabel(snap: { wdHrs: number; wdDays: number } | null | undefined): string {
  if (!snap || !snap.wdHrs || !snap.wdDays) return "6-10s";
  return `${snap.wdDays}-${snap.wdHrs}s`;
}

const SECTION_ORDER = ["mobdemob", "weekly", "lineman"];

export async function buildQuotePreview(quoteId: number) {
  const [quote] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, quoteId))
    .limit(1);
  if (!quote) return null;

  const [items, linemanRows] = await Promise.all([
    db
      .select()
      .from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quoteId, quoteId)),
    db
      .select({ scheduleSnapshot: quoteLinemanDetailTable.scheduleSnapshot })
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, quoteId))
      .limit(1),
  ]);

  const savedSchedule = linemanRows[0]?.scheduleSnapshot ?? null;
  const SECTION_LABELS: Record<string, string> = {
    mobdemob: "Mobilization / Demobilization Requirements",
    weekly: `Customer Project Weekly Rate (Assumes ${weeklyScheduleLabel(savedSchedule)})`,
    lineman: "Lineman Crew",
  };

  const projectWeeks =
    quote.weeksOnProject && quote.weeksOnProject > 0 ? quote.weeksOnProject : 1;
  // Per-line weeks: mobilization lines are one-time (never multiplied); every
  // other line contributes extension × its own `weeks` factor exactly once.
  const normWeeks = (w: number | null | undefined) => (w && w > 0 ? w : 1);
  const effExt = (i: { section: string; extension: number; weeks: number | null }) =>
    i.section === "mobdemob" ? i.extension : i.extension * normWeeks(i.weeks);

  const years: number[] = [];
  for (let i = 0; i < quote.numYears; i++) years.push(quote.startYear + i);
  // Include any item years not covered by the header range.
  for (const it of items) if (!years.includes(it.year)) years.push(it.year);
  years.sort((a, b) => a - b);

  let grandTotal = 0;
  const yearPreviews = years.map((year) => {
    const yearItems = items.filter((i) => i.year === year);
    const sections = SECTION_ORDER.filter((s) =>
      yearItems.some((i) => i.section === s),
    ).map((section) => {
      const secItems = yearItems
        .filter((i) => i.section === section)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const subtotal = round2(
        secItems.reduce((sum, i) => sum + i.extension, 0),
      );
      return {
        section,
        label: SECTION_LABELS[section] ?? section,
        subtotal,
        items: secItems.map(mapLineItem),
      };
    });

    const mobTotal = round2(
      yearItems
        .filter((i) => i.section === "mobdemob")
        .reduce((s, i) => s + effExt(i), 0),
    );
    const weeklyTotal = round2(
      yearItems
        .filter((i) => i.section === "weekly")
        .reduce((s, i) => s + effExt(i), 0),
    );
    const linemanTotal = round2(
      yearItems
        .filter((i) => i.section === "lineman")
        .reduce((s, i) => s + effExt(i), 0),
    );
    const projectTotal = round2(
      yearItems.reduce((s, i) => s + effExt(i), 0),
    );
    grandTotal += projectTotal;

    // Canonical project duration for the banner and project-total label is
    // always the quote's own weeksOnProject.  Per-aircraft weeks may differ in
    // multi-aircraft jobs, but they are used only for each aircraft line's
    // contribution to projectTotal (via effExt), not for the displayed duration.

    return {
      year,
      weeks: projectWeeks,
      mobTotal,
      weeklyTotal,
      linemanTotal,
      projectTotal,
      sections,
    };
  });

  return {
    quoteId,
    projectWeeks,
    grandTotal: round2(grandTotal),
    years: yearPreviews,
  };
}
