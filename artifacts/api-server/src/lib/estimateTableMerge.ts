import { round2 } from "./money";

export const RATE_PERIOD_TOKEN = "[rate period]";

export interface MergeableItem {
  section?: string;
  label: string;
  extension: number;
  weeks?: number | null;
}

export interface MergeableSection<T extends MergeableItem = MergeableItem> {
  section: string;
  label: string;
  subtotal: number;
  items: T[];
}

export function isRatePeriodLabel(label: string): boolean {
  return label.includes(RATE_PERIOD_TOKEN);
}

export function isLinemanItem(it: MergeableItem): boolean {
  return it.section === "lineman" || isRatePeriodLabel(it.label);
}

/** Weekly aircraft/operating table that absorbed lineman crew rows. */
export function isMergedWeeklySection(sec: { section: string; items: MergeableItem[] }): boolean {
  return sec.section === "weekly" && sec.items.some(isLinemanItem);
}

/**
 * Unmerged dated lineman tables keep the sequential-period layout.
 * Merged weekly tables handle dated crew rows per item so aircraft
 * amounts stay on the weekly (or extended) basis of the whole table.
 */
export function sectionUsesDatedPeriodLayout(sec: { section: string; items: MergeableItem[] }): boolean {
  return !isMergedWeeklySection(sec) && sec.items.some((it) => isRatePeriodLabel(it.label));
}

export function ratePeriodKey(label: string): string {
  const stripped = label.replace(RATE_PERIOD_TOKEN, "").trim();
  const dated = /—\s*(.+)$/.exec(stripped);
  return dated?.[1]?.trim() || stripped;
}

export function datedPeriodCount(items: MergeableItem[]): number {
  const keys = new Set(
    items.filter((it) => isRatePeriodLabel(it.label)).map((it) => ratePeriodKey(it.label)),
  );
  return keys.size;
}

/**
 * Sequential mid-year wage periods cannot be added as concurrent weekly
 * rates. Project-total documents extend every row so the table stays in
 * one unit; weekly-indicative documents keep weekly rates and use a
 * blended weekly crew amount in the footer.
 */
export function mergedTableUsesExtendedRows(
  sec: { section: string; items: MergeableItem[] },
  showProjectTotal: boolean,
): boolean {
  return isMergedWeeklySection(sec) && showProjectTotal && datedPeriodCount(sec.items) > 1;
}

export function itemWeeks(it: { weeks?: number | null }): number {
  return it.weeks != null && it.weeks > 0 ? it.weeks : 1;
}

export function extendedAmount(it: { extension: number; weeks?: number | null }): number {
  return round2(it.extension * itemWeeks(it));
}

function weeklyContribution(items: MergeableItem[]): number {
  return round2(items.reduce((sum, it) => sum + it.extension, 0));
}

/**
 * Per-week footer for a merged weekly table. Concurrent crew rows
 * (legacy weekly lines, or a single dated period) add their weekly
 * extensions. Multiple sequential periods contribute the blended
 * weekly amount `linemanTotal / yearWeeks`.
 */
export function mergedWeeklySubtotal(
  weeklyItems: MergeableItem[],
  linemanItems: MergeableItem[],
  linemanTotal: number,
  yearWeeks: number,
): number {
  const weeklyPerWeek = weeklyContribution(weeklyItems);
  const dated = linemanItems.some((it) => isRatePeriodLabel(it.label));
  const periods = datedPeriodCount(linemanItems);
  const linemanPerWeek =
    dated && periods > 1
      ? round2(linemanTotal / (yearWeeks > 0 ? yearWeeks : 1))
      : weeklyContribution(linemanItems);
  return round2(weeklyPerWeek + linemanPerWeek);
}

export function mergedExtendedTotal(weeklyTotal: number, linemanTotal: number): number {
  return round2(weeklyTotal + linemanTotal);
}

/**
 * When a year has both an aircraft/weekly estimate table and lineman
 * crew rows, fold the crew into that table. Lineman-only years and
 * daily quotes keep their existing section layout.
 */
export function mergeLinemanIntoWeeklySections<T extends MergeableItem>(
  sections: MergeableSection<T>[],
  opts: {
    excludeAircraft?: boolean | null;
    dailyQuote?: boolean | null;
    linemanTotal: number;
    yearWeeks: number;
  },
): MergeableSection<T>[] {
  if (opts.excludeAircraft || opts.dailyQuote) return sections;
  const weekly = sections.find((s) => s.section === "weekly");
  const lineman = sections.find((s) => s.section === "lineman");
  if (!weekly || !lineman) return sections;

  const mergedItems = [...weekly.items, ...lineman.items];
  const merged: MergeableSection<T> = {
    ...weekly,
    items: mergedItems,
    subtotal: mergedWeeklySubtotal(weekly.items, lineman.items, opts.linemanTotal, opts.yearWeeks),
  };
  return sections
    .filter((s) => s.section !== "lineman")
    .map((s) => (s.section === "weekly" ? merged : s));
}
