import { db, localRateYearsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { computeLineman, type LinemanClassResult, type LinemanCrewLineInput } from "./pricing";
import type { OtConfig } from "@workspace/db";
import { unionPeriods, UnionRateError } from "./unionDates";
import { round2 } from "./money";
import { computeUnionHourBuckets, type UnionWorkSchedule } from "@workspace/api-zod";
import {
  carryForwardWarning,
  escalateSellLine,
  linemanSellEscalation,
  linemanYearSlices,
  normalizeEscalationPct,
  scheduleCoverageYear,
  type LinemanSplitMode,
  type LinemanYearSlice,
  type QuoteYearContext,
} from "./linemanYears";

export interface PricedUnionPeriod {
  startDate: string;
  endDate: string;
  effectiveDate: string;
  scheduleId: number;
  year: number;
  weeks: number;
  lines: LinemanClassResult[];
  crewWeeklySell: number;
  crewWeeklyCost: number;
  scheduleYear: number | null;
  carriedForward: boolean;
  escalationPct: number;
  escalationYears: number;
  escalationFactor: number;
  unescalatedWeeklySell: number;
}

export interface UnionPeriodResult extends PricedUnionPeriod {
  periods: PricedUnionPeriod[];
  totalSell: number;
  splitMode: LinemanSplitMode;
  yearAnchors: LinemanYearSlice[];
  warnings: string[];
  rateYear: number | null;
  requestedYearMatched: boolean;
}

export async function computeUnionPeriods(
  localId: number,
  crew: LinemanCrewLineInput[],
  margin: number,
  tooling: number,
  ot: OtConfig | undefined,
  start: string,
  weeks: number,
  schedule?: UnionWorkSchedule,
  options?: {
    /** Percent. Omit to use the 8% default. Pass 0 to keep sell flat. */
    escalationPct?: number | null;
    /** Omit for a single consecutive span (standalone rate builder, legacy callers). */
    quote?: QuoteYearContext | null;
  },
): Promise<UnionPeriodResult> {
  if (!crew.length || crew.some(c => !Number.isInteger(c.qty) || c.qty <= 0)) throw new UnionRateError("Add at least one crew classification with a positive quantity.");
  if (new Set(crew.map(c => c.classificationId)).size !== crew.length) throw new UnionRateError("Each classification may appear once per local crew.");
  const schedules = await db.select().from(localRateYearsTable).where(eq(localRateYearsTable.localId, localId));
  const escalationPct = normalizeEscalationPct(options?.escalationPct);
  const anchorYear = Number(start.slice(0, 4));
  const quote: QuoteYearContext = options?.quote ?? {
    startYear: Number.isFinite(anchorYear) ? anchorYear : new Date().getUTCFullYear(),
    numYears: 1,
  };
  const { mode, slices } = linemanYearSlices(quote, start, weeks);
  const periods: PricedUnionPeriod[] = [];
  const cache = new Map<number, Awaited<ReturnType<typeof computeLineman>>>();
  let anchorMeta: { rateYear: number | null; requestedYearMatched: boolean } | null = null;
  const warnings: string[] = [];
  const warnedYears = new Set<number>();

  for (const slice of slices) {
    for (const period of unionPeriods(schedules, slice.workweekStart, slice.weeks)) {
      let result = cache.get(period.scheduleId);
      if (!result) {
        const effectiveOt = ot ?? schedules.find(s => s.id === period.scheduleId)!.otConfig;
        let periodCrew = crew;
        if (schedule) {
          const buckets = computeUnionHourBuckets(schedule, effectiveOt);
          const premiums = Object.entries(buckets).filter(([m]) => Number(m) !== 1).map(([m, hours]) => ({ multiplier: Number(m), hours }));
          periodCrew = crew.map(c => ({ classificationId: c.classificationId, qty: c.qty, hoursReg: buckets[1] ?? 0, hoursOt: 0, hoursDt: 0, premiums }));
        }
        result = await computeLineman(localId, periodCrew, margin, tooling, effectiveOt, undefined, period.startDate);
        cache.set(period.scheduleId, result);
        anchorMeta ??= { rateYear: result.rateYear, requestedYearMatched: result.requestedYearMatched };
      }
      if (result.lines.length !== crew.length) throw new UnionRateError("Each crew classification needs positive working hours.");

      const quoteYear = mode === "quote-years" ? slice.year : period.year;
      const scheduleRow = schedules.find(s => s.id === period.scheduleId);
      // Coverage is the later of the labeled rate year and the Effective From
      // year. A 2027-02-01 schedule whose Rate Year was left at 2026 still
      // covers 2027, so those wages are not escalated a second time.
      const scheduleYear = scheduleCoverageYear(
        scheduleRow?.year ?? result.rateYear ?? null,
        period.effectiveDate,
      );
      const escalation = linemanSellEscalation({
        quoteYear,
        firstQuoteYear: quote.startYear,
        scheduleYear,
        escalationPct,
        numYears: quote.numYears,
      });
      const lines = result.lines.map(line => escalateSellLine(line, escalation.escalationFactor));
      const crewWeeklySell = round2(lines.reduce((sum, line) => sum + line.weeklySell, 0));
      const priced: PricedUnionPeriod = {
        startDate: period.startDate,
        endDate: period.endDate,
        effectiveDate: period.effectiveDate,
        scheduleId: period.scheduleId,
        year: quoteYear,
        weeks: period.weeks,
        lines,
        crewWeeklyCost: result.crewWeeklyCost,
        crewWeeklySell,
        scheduleYear,
        carriedForward: escalation.carriedForward,
        escalationPct,
        escalationYears: escalation.escalationYears,
        escalationFactor: escalation.escalationFactor,
        unescalatedWeeklySell: result.crewWeeklySell,
      };

      // A quote-year slice can cross a calendar boundary. unionPeriods splits
      // on that boundary; fold those pieces back into the quote year when the
      // schedule and escalation did not change, so the year block is one row.
      const prev = periods.at(-1);
      if (
        prev &&
        prev.scheduleId === priced.scheduleId &&
        prev.year === priced.year &&
        prev.escalationFactor === priced.escalationFactor &&
        prev.carriedForward === priced.carriedForward
      ) {
        prev.weeks = Math.round((prev.weeks + priced.weeks) * 1e8) / 1e8;
        prev.endDate = priced.endDate;
      } else {
        periods.push(priced);
      }

      if (escalation.carriedForward && !warnedYears.has(quoteYear)) {
        warnedYears.add(quoteYear);
        warnings.push(carryForwardWarning({
          quoteYear,
          scheduleYear,
          effectiveDate: period.effectiveDate,
          escalationPct,
          escalationYears: escalation.escalationYears,
          escalationFactor: escalation.escalationFactor,
        }));
      }
    }
  }

  if (!periods.length) throw new UnionRateError("Quoted weeks must be greater than zero and at most 5200.");
  return {
    ...periods[0],
    rateYear: anchorMeta?.rateYear ?? periods[0].scheduleYear,
    requestedYearMatched: anchorMeta?.requestedYearMatched ?? false,
    periods,
    totalSell: round2(periods.reduce((sum, p) => sum + round2(p.crewWeeklySell * p.weeks), 0)),
    splitMode: mode,
    escalationPct,
    yearAnchors: slices,
    warnings,
  };
}
