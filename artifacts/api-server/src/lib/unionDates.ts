/** Calendar-only arithmetic: UTC is used solely to count days, never local time. */
export function dateOnly(value: unknown): string | null {
  if (value instanceof Date && !Number.isFinite(value.getTime())) return null;
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text ? text : null;
}

export function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
}

export class UnionRateError extends Error {}

export function selectUnionSchedule<T extends { effectiveDate: Date | string | null }>(schedules: T[], start: string): T {
  if (!dateOnly(start)) throw new UnionRateError("Choose a valid workweek start date.");
  const eligible = schedules.filter(s => {
    const date = dateOnly(s.effectiveDate);
    return date != null && date <= start;
  }).sort((a, b) => dateOnly(a.effectiveDate)!.localeCompare(dateOnly(b.effectiveDate)!));
  if (!eligible.length) throw new UnionRateError(`No dated union schedule covers ${start}. Set Effective From on a schedule covering this workweek in Administration → Union Locals.`);
  return eligible[eligible.length - 1];
}

/** Each week keeps its starting schedule; year boundaries do not reset weeks. */
export function unionPeriods<T extends { id: number; effectiveDate: Date | string | null }>(schedules: T[], start: string, weeks: number) {
  if (!dateOnly(start)) throw new UnionRateError("Choose a valid workweek start date.");
  if (!Number.isFinite(weeks) || weeks <= 0 || weeks > 5200) throw new UnionRateError("Quoted weeks must be greater than zero and at most 5200.");
  const periods: { startDate: string; endDate: string; effectiveDate: string; scheduleId: number; year: number; weeks: number }[] = [];
  for (let i = 0; i < Math.ceil(weeks); i++) {
    const weekStart = addDays(start, i * 7);
    const schedule = selectUnionSchedule(schedules, weekStart);
    const quantity = Math.min(1, weeks - i);
    const year = Number(weekStart.slice(0, 4));
    const endDate = addDays(weekStart, Math.max(0, Math.ceil(quantity * 7) - 1));
    const prev = periods.at(-1);
    if (prev && prev.scheduleId === schedule.id && prev.year === year) {
      prev.weeks = Math.round((prev.weeks + quantity) * 1e8) / 1e8;
      prev.endDate = endDate;
    } else periods.push({ startDate: weekStart, endDate, effectiveDate: dateOnly(schedule.effectiveDate)!, scheduleId: schedule.id, year, weeks: quantity });
  }
  return periods;
}
