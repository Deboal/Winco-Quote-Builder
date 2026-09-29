import { getScheduleRateMap, resolveRate, RateResolutionError, STANDARD_SHARED_OUTLINE, type QuoteAircraftSpec, type GeneratedLine } from "./pricing";
import type { QuoteRow } from "@workspace/db";
import { round2 } from "./money";

// Calendar shares, not rounded weeks. The final allocation absorbs the remainder.
export function splitDailyQuantity(quote: Pick<QuoteRow, "startDate" | "endDate" | "startYear" | "numYears">, total: number): Map<number, number> {
  const years = Array.from({ length: Math.max(1, quote.numYears) }, (_, i) => quote.startYear + i);
  const s = Date.parse(quote.startDate ?? "");
  const e = Date.parse(quote.endDate ?? "");
  const valid = Number.isFinite(s) && Number.isFinite(e) && e >= s;
  const weights = years.map(y => valid
    ? Math.max(0, Math.min(e + 86400000, Date.UTC(y + 1, 0, 1)) - Math.max(s, Date.UTC(y, 0, 1)))
    : 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) throw new RateResolutionError("Quote dates do not overlap the selected years");
  let assigned = 0;
  const last = weights.length - 1 - [...weights].reverse().findIndex(w => w > 0);
  return new Map(years.map((y, i) => {
    const value = i === last ? total - assigned : total * weights[i] / sum;
    assigned += value;
    return [y, value];
  }));
}

export async function generateDailyLines(scheduleId: number, quote: QuoteRow, aircraft: QuoteAircraftSpec[]): Promise<GeneratedLine[]> {
  const { scheduleName, rates } = await getScheduleRateMap(scheduleId);
  const set = { name: scheduleName, method: "schedule", scheduleId };
  const days = splitDailyQuantity(quote, quote.billableDays);
  const activeYears = [...days].filter(([, d]) => d > 0).map(([y]) => y);
  const first = activeYears[0], last = activeYears[activeYears.length - 1];
  const lines: GeneratedLine[] = [];
  async function add(year: number, section: "weekly" | "mobdemob", key: string, label: string, quantity: number, units: number, unit: string, noun?: string) {
    if (quantity === 0 || units === 0) return;
    const rate = await resolveRate(set, { itemKey: key, year, rates });
    if (!Number.isFinite(rate) || rate < 0) throw new RateResolutionError(`Invalid "${key}" rate for ${year}.`);
    lines.push({ year, section, label, timeDistance: quantity, units, rate,
      extension: round2(quantity * units * rate), sourceNote: `${scheduleName} ${year} · ${key}`,
      sortOrder: lines.length, weeks: 1, weeksApplied: false, unit, noun });
  }
  for (const year of activeYears) {
    const d = days.get(year)!;
    await add(year, "weekly", "lineman_day", "Lineman Daily Wages", d, quote.linemanCount, "day", "Lineman");
    await add(year, "weekly", "trailer_day", "Trailer Daily Rate", d, quote.trailerCount, "day", "Trailer");
    await add(year, "weekly", "per_diem", "Per Diem / Lodging", d, quote.crewSize, "day_per_crew", "Crew");
    await add(year, "weekly", "mileage", "Onsite Truck Expense", 100 * d, quote.truckCount, "mi", "Truck");
    // Shared round-trip travel quantities remain combined and are charged once.
    if (year === first) for (const def of STANDARD_SHARED_OUTLINE.filter(d => d.section === "mobdemob" && !d.aircraftLine)) {
      const quantity = def.mobKey === "truckMiles" ? quote.mobTruckMiles
        : def.mobKey === "perDiemDays" ? quote.mobPerDiemDays : quote.mobLinemanHours;
      const units = def.noun === "Truck" ? quote.truckCount : def.noun === "Crew" ? quote.crewSize : quote.linemanCount;
      await add(year, "mobdemob", def.itemKey, def.label, quantity ?? def.timeDistance, units, def.unit!, def.noun);
    }
    for (const ac of aircraft) {
      await add(year, "weekly", "ac_blended_hourly", `${ac.aircraftName} — Aircraft Flight Hours`, splitDailyQuantity(quote, ac.dailyFlightHours ?? 0).get(year)!, 1, "hr");
      if (year === first) await add(year, "mobdemob", "ac_blended_hourly", `${ac.aircraftName} — Aircraft Mobilization`, ac.dailyMobHours ?? 0, 1, "hr");
      if (year === last) await add(year, "mobdemob", "ac_blended_hourly", `${ac.aircraftName} — Aircraft Demobilization`, ac.dailyDemobHours ?? 0, 1, "hr");
    }
  }
  return lines;
}