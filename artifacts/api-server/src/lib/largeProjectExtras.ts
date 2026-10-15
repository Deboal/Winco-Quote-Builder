import { db, rateSchedulesTable, type LargeProjectExtras } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getScheduleRateMap, resolveRate, RateResolutionError, type GeneratedLine } from "./pricing";
import { round2 } from "./money";

export function validateLargeProjectExtras(extras: LargeProjectExtras | null | undefined): string | null {
  if (!extras) return null;
  if (Object.entries(extras).some(([key, n]) => key !== "scheduleId" && (!Number.isFinite(n) || Number(n) < 0)) ||
    [extras.linemen, extras.trailers, extras.trucks, extras.perDiemCrew].some(n => !Number.isInteger(n)) ||
    extras.weeklyPerDiemDays > 7 ||
    (extras.scheduleId !== null && (!Number.isInteger(extras.scheduleId) || extras.scheduleId < 1))) {
    return "Extra resources require nonnegative quantities, whole resource counts, a valid schedule, and at most 7 per-diem days per week.";
  }
  return null;
}

// Extras are opt-in quantities, NEVER total headcounts or inferred allowances.
// Schedule rates are already sell prices: do not apply the aircraft margin.
export async function generateLargeProjectExtras(
  extras: LargeProjectExtras | null | undefined,
  yearWeeks: Map<number, number>,
): Promise<GeneratedLine[]> {
  if (!extras) return [];
  const invalid = validateLargeProjectExtras(extras);
  if (invalid) throw new RateResolutionError(invalid);
  const defs = [
    { key: "linemen_6_10", label: "Extra Linemen (schedule weekly wages)", section: "weekly", qty: extras.linemen, td: 1, unit: "week_per_lineman", noun: "Lineman" },
    { key: "trailer_wk", label: "Extra Trailer & Tooling", section: "weekly", qty: extras.trailers, td: 1, unit: "week", noun: "Trailer" },
    { key: "mileage", label: "Extra Onsite Truck Mileage", section: "weekly", qty: extras.trucks, td: extras.weeklyTruckMiles, unit: "mi", noun: "Truck" },
    { key: "mileage", label: "Extra Truck Mob/Demob", section: "mobdemob", qty: extras.trucks, td: extras.mobTruckMiles, unit: "mi", noun: "Truck" },
    { key: "lineman_st", label: "Extra Lineman Travel Wages", section: "mobdemob", qty: extras.linemen, td: extras.linemanTravelHours, unit: "hr", noun: "Lineman" },
    { key: "per_diem", label: "Extra Per Diem / Lodging", section: "weekly", qty: extras.perDiemCrew, td: extras.weeklyPerDiemDays, unit: "day_per_crew", noun: "Crew" },
    { key: "per_diem", label: "Extra Per Diem / Lodging (mob+demob)", section: "mobdemob", qty: extras.perDiemCrew, td: extras.mobPerDiemDays, unit: "day_per_crew", noun: "Crew" },
  ] as const;
  if (extras.trucks > 0 && extras.weeklyTruckMiles === 0 && extras.mobTruckMiles === 0) {
    throw new RateResolutionError("Extra trucks require weekly onsite miles or round-trip mobilization miles. Set the extra truck count to zero if no additional mileage is billable.");
  }
  if (extras.perDiemCrew > 0 && extras.weeklyPerDiemDays === 0 && extras.mobPerDiemDays === 0) {
    throw new RateResolutionError("Extra per-diem crew require weekly or mobilization days.");
  }
  const active = defs.filter(d => d.qty > 0 && d.td > 0);
  if (!active.length) return [];
  if (extras.scheduleId == null) throw new RateResolutionError("Select a standard rate schedule for large-project extra resources.");
  const [schedule] = await db.select().from(rateSchedulesTable).where(eq(rateSchedulesTable.id, extras.scheduleId));
  if (!schedule?.active) throw new RateResolutionError("The extra-resource rate schedule is missing or inactive. Select an active schedule.");
  const { rates } = await getScheduleRateMap(schedule.id);
  const lines: GeneratedLine[] = [];
  for (const [year, weeks] of yearWeeks) {
    if (weeks <= 0) continue;
    for (const def of active) {
      const rate = await resolveRate({ name: schedule.name, method: "schedule", scheduleId: schedule.id }, { itemKey: def.key, year, rates });
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new RateResolutionError(`Extra resources: "${schedule.name}" needs a positive "${def.key}" rate for ${year}.`);
      }
      lines.push({
        year, section: def.section, label: def.label, timeDistance: def.td,
        units: def.qty, rate, extension: round2(rate * def.td * def.qty),
        sourceNote: `Large project extras · ${schedule.name} ${year} · ${def.key}`,
        sortOrder: 1000 + lines.length, weeksApplied: false,
        weeks: def.section === "mobdemob" ? 1 : weeks, unit: def.unit, noun: def.noun,
      });
    }
  }
  return lines;
}
