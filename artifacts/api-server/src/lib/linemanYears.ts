import { splitWeeksByYear } from "./pricing";
import { dateOnly, UnionRateError } from "./unionDates";
import { round2 } from "./money";

/** Winco's default YoY lineman sell escalation. Cost is never escalated. */
export const DEFAULT_LINEMAN_ESCALATION_PCT = 8;

export type LinemanSplitMode = "consecutive" | "quote-years";

export interface QuoteYearContext {
  startYear: number;
  numYears: number;
  startDate?: string | null;
  endDate?: string | null;
}

export interface LinemanYearSlice {
  year: number;
  weeks: number;
  workweekStart: string;
}

/**
 * Same date check the aircraft splitter uses: both ends parse and the end is
 * not before the start. A start date alone (weeks-only quotes) is not a range.
 */
export function quoteHasExplicitDateRange(
  startDate?: string | null,
  endDate?: string | null,
): boolean {
  if (!startDate || !endDate) return false;
  const s = new Date(startDate);
  const e = new Date(endDate);
  return (
    !Number.isNaN(s.getTime()) &&
    !Number.isNaN(e.getTime()) &&
    e.getTime() >= s.getTime()
  );
}

/**
 * Consecutive weeks when the quote has a real start/end range, or when it is
 * a single year (including a December anchor whose weeks run into January).
 * Multi-year quotes with no usable range use the aircraft even-split.
 */
export function linemanSplitMode(ctx: QuoteYearContext): LinemanSplitMode {
  if (quoteHasExplicitDateRange(ctx.startDate, ctx.endDate)) return "consecutive";
  if ((ctx.numYears ?? 1) <= 1) return "consecutive";
  return "quote-years";
}

/** Same month/day, N calendar years later. Feb 29 lands on Feb 28 in non-leap years. */
export function addCalendarYears(day: string, years: number): string {
  const parsed = dateOnly(day);
  if (!parsed) throw new UnionRateError("Choose a valid workweek start date.");
  const shift = Number.isFinite(years) ? Math.trunc(years) : 0;
  const [y, m, d] = parsed.split("-").map(Number);
  const target = y + shift;
  const lastDay = new Date(Date.UTC(target, m, 0)).getUTCDate();
  const clamped = Math.min(d, lastDay);
  return `${String(target).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

export function normalizeEscalationPct(value: unknown): number {
  if (value == null || value === "") return DEFAULT_LINEMAN_ESCALATION_PCT;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_LINEMAN_ESCALATION_PCT;
  return Math.min(100, Math.max(0, Math.round(n * 10000) / 10000));
}

/**
 * Where each block of lineman weeks sits.
 *
 * Quote-year mode (multi-year, no explicit project dates) uses the same week
 * counts as aircraft (`splitWeeksByYear` with no dates). The first quote year
 * keeps the typed workweek anchor. Each later quote year moves that anchor
 * forward by the year gap (2027-08-02 → 2028-08-02).
 *
 * Consecutive mode returns one slice: the typed anchor and the full week
 * count. `unionPeriods` then walks real calendar weeks, which is what a
 * dated project and a single-year December→January quote already do.
 */
export function linemanYearSlices(
  ctx: QuoteYearContext,
  workweekStart: string,
  totalWeeks: number,
): { mode: LinemanSplitMode; slices: LinemanYearSlice[] } {
  const anchor = dateOnly(workweekStart);
  if (!anchor) throw new UnionRateError("Choose a valid workweek start date.");
  const mode = linemanSplitMode(ctx);
  if (mode === "consecutive") {
    return {
      mode,
      slices: [{ year: Number(anchor.slice(0, 4)), weeks: totalWeeks, workweekStart: anchor }],
    };
  }

  const startYear = ctx.startYear;
  const numYears = Math.max(1, ctx.numYears);
  const yearWeeks = splitWeeksByYear(null, null, startYear, numYears, totalWeeks);
  const years = [...yearWeeks.keys()].sort((a, b) => a - b).filter((year) => (yearWeeks.get(year) ?? 0) > 0);
  const firstYear = years[0] ?? startYear;
  const slices: LinemanYearSlice[] = years.map((year) => ({
    year,
    weeks: yearWeeks.get(year) ?? 0,
    workweekStart: year === firstYear ? anchor : addCalendarYears(anchor, year - firstYear),
  }));
  if (slices.length === 0) {
    slices.push({ year: startYear, weeks: totalWeeks, workweekStart: anchor });
  }
  return { mode, slices };
}

export function roundFactor(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

/** Calendar year of an Effective From date, or null when the date is missing or incomplete. */
export function effectiveDateYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  return year > 1900 ? year : null;
}

/**
 * Year a wage schedule covers for carry-forward and sell escalation.
 * The later of the labeled rate year and the Effective From year, so a
 * schedule dated 2027-02-01 still covers 2027 when Rate Year was left at 2026.
 */
export function scheduleCoverageYear(
  labeledYear: number | null | undefined,
  effectiveDate: string | null | undefined,
): number | null {
  const labeled = typeof labeledYear === "number" && Number.isFinite(labeledYear) ? labeledYear : null;
  const effectiveYear = effectiveDateYear(effectiveDate);
  if (labeled == null) return effectiveYear;
  if (effectiveYear == null) return labeled;
  return Math.max(labeled, effectiveYear);
}

export interface SellEscalation {
  /** Later quote year priced from a schedule whose rate year is older than that year. */
  carriedForward: boolean;
  /** Years past max(first quote year, schedule rate year). Zero when sell is not escalated. */
  escalationYears: number;
  /** (1 + pct/100) ^ escalationYears, or 1 when escalation does not apply. */
  escalationFactor: number;
}

/**
 * Sell-side YoY escalation. Cost always stays on the published schedule.
 *
 * Applied only on a multi-year quote, and only for a year after the first
 * quote year whose wage schedule rate year is earlier than that quote year
 * (no published CBA for the year — the latest schedule is carried forward).
 *
 * Exponent = quoteYear - max(firstQuoteYear, scheduleYear), so:
 * - year 1 matches today's unescalated sell, even when its schedule year is older
 * - a later year with its own published schedule (rate year >= quote year) is not escalated
 * - a later carry-forward year compounds once per year past that base
 * - 0% stays flat (factor 1) while still reporting the carry-forward
 *
 * Single-year quotes never escalate, including consecutive weeks that cross
 * December 31. That keeps those saved sells identical.
 */
export function linemanSellEscalation(opts: {
  quoteYear: number;
  firstQuoteYear: number;
  scheduleYear: number | null;
  escalationPct: number;
  numYears: number;
}): SellEscalation {
  const multiYear = opts.numYears > 1;
  const laterYear = opts.quoteYear > opts.firstQuoteYear;
  const scheduleOlder = opts.scheduleYear != null && opts.scheduleYear < opts.quoteYear;
  const carriedForward = multiYear && laterYear && scheduleOlder;
  const baseYear = Math.max(opts.firstQuoteYear, opts.scheduleYear ?? opts.firstQuoteYear);
  const escalationYears = carriedForward ? Math.max(0, opts.quoteYear - baseYear) : 0;
  const escalationFactor =
    escalationYears > 0 && opts.escalationPct > 0
      ? roundFactor((1 + opts.escalationPct / 100) ** escalationYears)
      : 1;
  return { carriedForward, escalationYears, escalationFactor };
}

export function formatEscalationFactor(factor: number): string {
  return factor.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

export function carryForwardWarning(opts: {
  quoteYear: number;
  scheduleYear: number | null;
  effectiveDate: string;
  escalationPct: number;
  escalationYears: number;
  escalationFactor: number;
}): string {
  const sell =
    opts.escalationFactor === 1
      ? `Sell escalation is ${opts.escalationPct}%, so the sell rate stays flat with the carried-forward schedule.`
      : `Sell is escalated ${opts.escalationPct}% compounded for ${opts.escalationYears} year${opts.escalationYears === 1 ? "" : "s"} (×${formatEscalationFactor(opts.escalationFactor)}).`;
  return `${opts.quoteYear}: no published CBA schedule for this year. Cost carries forward rate year ${opts.scheduleYear ?? "unknown"} (effective ${opts.effectiveDate}). ${sell}`;
}

export function escalateSellLine<
  T extends {
    weeklySell: number;
    weeklyCost: number;
    sellPerHr: number;
    weeklyHours?: number;
    qty: number;
    realizedMargin: number;
  },
>(line: T, factor: number): T {
  if (factor === 1) return line;
  const weeklySell = round2(line.weeklySell * factor);
  const hours = (line.weeklyHours ?? 0) * line.qty;
  const sellPerHr = hours > 0 ? round2(weeklySell / hours) : round2(line.sellPerHr * factor);
  const realizedMargin = weeklySell > 0 ? round2((weeklySell - line.weeklyCost) / weeklySell) : 0;
  return { ...line, weeklySell, sellPerHr, realizedMargin };
}
