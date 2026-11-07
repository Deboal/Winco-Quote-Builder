import { db, localRateYearsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { computeLineman, type LinemanCrewLineInput } from "./pricing";
import type { OtConfig } from "@workspace/db";
import { unionPeriods, UnionRateError } from "./unionDates";
import { round2 } from "./money";
import { computeUnionHourBuckets, type UnionWorkSchedule } from "@workspace/api-zod";

export async function computeUnionPeriods(localId: number, crew: LinemanCrewLineInput[], margin: number, tooling: number, ot: OtConfig | undefined, start: string, weeks: number, schedule?: UnionWorkSchedule) {
  if (!crew.length || crew.some(c => !Number.isInteger(c.qty) || c.qty <= 0)) throw new UnionRateError("Add at least one crew classification with a positive quantity.");
  if (new Set(crew.map(c => c.classificationId)).size !== crew.length) throw new UnionRateError("Each classification may appear once per local crew.");
  const schedules = await db.select().from(localRateYearsTable).where(eq(localRateYearsTable.localId, localId));
  const periods = [];
  const cache = new Map<number, Awaited<ReturnType<typeof computeLineman>>>();
  for (const period of unionPeriods(schedules, start, weeks)) {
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
    }
    if (result.lines.length !== crew.length) throw new UnionRateError("Each crew classification needs positive working hours.");
    periods.push({ ...period, ...result });
  }
  return { ...periods[0], periods, totalSell: round2(periods.reduce((sum, p) => sum + round2(p.crewWeeklySell * p.weeks), 0)) };
}
