import { db, quotesTable, quoteLineItemsTable, quoteLinemanDetailTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { round2 } from "./money";
import { mapLineItem } from "./serializers";
import { splitDailyQuantity } from "./dailyPricing";
import { mergeLinemanIntoWeeklySections } from "./estimateTableMerge";

function weeklyScheduleLabel(
  snap: { wdHrs: number; wdDays: number } | null | undefined,
  fallback?: { days?: number | null; hours?: number | null },
): string {
  if (snap && snap.wdHrs && snap.wdDays) return `${snap.wdDays}-${snap.wdHrs}s`;
  const days = fallback?.days && fallback.days > 0 ? fallback.days : 6;
  const hours = fallback?.hours && fallback.hours > 0 ? fallback.hours : 10;
  return `${days}-${hours}s`;
}

const SECTION_ORDER = ["eu_rate", "mobdemob", "weekly", "lineman"];

export async function buildQuotePreview(quoteId: number, connection: Pick<typeof db, "select"> = db) {
  const [quote] = await connection
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, quoteId))
    .limit(1);
  if (!quote) return null;

  const [items, linemanRows] = await Promise.all([
    connection
      .select()
      .from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quoteId, quoteId)),
    connection
      .select({ scheduleSnapshot: quoteLinemanDetailTable.scheduleSnapshot })
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, quoteId))
      .limit(1),
  ]);

  const savedSchedule = linemanRows[0]?.scheduleSnapshot ?? null;
  const scheduleLabel = weeklyScheduleLabel(savedSchedule, {
    days: quote.daysPerWeek,
    hours: quote.hoursPerDay,
  });
  const SECTION_LABELS: Record<string, string> = {
    eu_rate: "Exclusive Use Aircraft Rates",
    mobdemob: "Mobilization / Demobilization Requirements",
    weekly: quote.dailyQuote ? "Customer Project Daily Pricing" : `Customer Project Weekly Rate (Assumes ${scheduleLabel})`,
    // On exclusive-use quotes the lineman crew is quoted as a weekly rate of
    // its own, so its section header carries the assumed schedule.
    lineman:
      quote.pricingPath === "exclusive_use"
        ? `Lineman Crew Weekly Rate (Assumes ${scheduleLabel})`
        : "Lineman Crew",
  };

  const projectWeeks =
    quote.weeksOnProject && quote.weeksOnProject > 0 ? quote.weeksOnProject : 1;
  // Per-line weeks: mobilization lines are one-time (never multiplied); every
  // other line contributes extension × its own `weeks` factor exactly once.
  const normWeeks = (w: number | null | undefined) => (w && w > 0 ? w : 1);
  const effExt = (i: { section: string; extension: number; weeks: number | null }) =>
    i.section === "mobdemob" ? i.extension : i.extension * normWeeks(i.weeks);

  const years: number[] = [];
  // Exclusive-use quotes carry rate lines on the start year only; emitting the
  // remaining header-range years would render empty year blocks on the
  // preview/PDF/Excel. Show only years that actually have line items.
  if (quote.pricingPath !== "exclusive_use") {
    for (let i = 0; i < quote.numYears; i++) years.push(quote.startYear + i);
  }
  // Include any item years not covered by the header range.
  for (const it of items) if (!years.includes(it.year)) years.push(it.year);
  if (years.length === 0) years.push(quote.startYear);
  years.sort((a, b) => a - b);

  let grandTotal = 0;
  const yearDays = quote.dailyQuote ? splitDailyQuantity(quote, quote.billableDays) : null;
  const yearPreviews = years.map((year) => {
    const yearItems = items.filter((i) => i.year === year);
    const sections = SECTION_ORDER.filter((s) =>
      yearItems.some((i) => i.section === s),
    ).map((section) => {
      const secItems = yearItems
        .filter((i) => i.section === section)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const dated = secItems.some(i => i.label.includes("[rate period]"));
      const subtotal = round2(
        secItems.reduce((sum, i) => sum + (dated ? effExt(i) : i.extension), 0),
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

    // Per-year duration shown in the banner and project-total label is the
    // weeks that fall in THIS calendar year, derived from the year's non-mob
    // line `weeks` (the largest such value = the project's weeks in that year;
    // per-aircraft weeks may be smaller). Falls back to the whole-project weeks
    // for legacy years that carry no per-year split.
    const nonMobWeeks = yearItems
      .filter((i) => i.section !== "mobdemob")
      .map((i) => normWeeks(i.weeks));
    // Dated crew rows are sequential periods, not concurrent weekly resources.
    // Sum once per saved classification, then take the largest crew/resource span.
    const crewSpans = new Map<string, number>();
    for (const it of yearItems.filter(i => i.label.includes("[rate period]"))) {
      const key = it.sourceNote ?? String(it.id);
      crewSpans.set(key, (crewSpans.get(key) ?? 0) + it.weeks);
    }
    const yearWeeks = nonMobWeeks.length
      ? round2(Math.max(...nonMobWeeks, ...crewSpans.values()))
      : projectWeeks;

    // Customer documents show lineman crew inside the aircraft/weekly table
    // when both exist. Component totals stay split so project/grand totals
    // are never recomputed from the merged footer.
    const displaySections = mergeLinemanIntoWeeklySections(sections, {
      excludeAircraft: quote.excludeAircraft,
      dailyQuote: quote.dailyQuote,
      linemanTotal,
      yearWeeks,
    });

    return {
      year,
      weeks: yearWeeks,
      ...(yearDays ? { days: yearDays.get(year) ?? 0 } : {}),
      mobTotal,
      weeklyTotal,
      linemanTotal,
      projectTotal,
      sections: displaySections,
    };
  });

  return {
    quoteId,
    projectWeeks,
    ...(quote.dailyQuote ? { projectDays: quote.billableDays } : {}),
    grandTotal: round2(grandTotal),
    years: yearPreviews,
  };
}
