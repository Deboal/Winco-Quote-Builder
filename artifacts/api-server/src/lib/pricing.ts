import {
  db,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  largeProjectCostBasisTable,
  pricingConfigTable,
  localsTable,
  localRateYearsTable,
  localRoleWagesTable,
  burdenConfigTable,
  classificationsTable,
  marginTiersTable,
  aircraftTable,
  quoteAircraftTable,
  type OtConfig,
  type QuoteRow,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { round2 } from "./money";
import { selectUnionSchedule, UnionRateError } from "./unionDates";

export const DEFAULT_OT_CONFIG: OtConfig = {
  mode: "daily",
  dailyReg: 8,
  otMult: 1.5,
  dailyDT: 16,
  dtMult: 2,
  satMult: 1.5,
  sunMult: 2,
  holMult: 2,
};

// A standard 6x10 week under daily OT (8h reg, 2h OT/day x 6 days) = 48 reg + 12 OT.
const DEFAULT_WEEK = { hoursReg: 48, hoursOt: 12, hoursDt: 0 };

export interface StandardLineDef {
  itemKey: string;
  label: string;
  section: "mobdemob" | "weekly";
  timeDistance: number;
  units: number;
  minNote?: string;
  unit?: string;
  noun?: string;
  // Distinguishes lines that share an itemKey (e.g. aircraft mob vs demob)
  // so their generated sourceNote stays unique.
  noteSuffix?: string;
  // Identifies which MobConfig field overrides this line's timeDistance.
  // Only set on the consolidated mob/demob lines (truck, per-diem, lineman).
  mobKey?: "truckMiles" | "perDiemDays" | "linemanHours";
  // Marks lines priced per-workday: stored timeDistance is the per-day quantity
  // and the extension multiplies it by the quote's Days Per Week. When absent,
  // treated as 1 (no day expansion). Per Diem is NOT day-driven (independent).
  dayFactor?: boolean;
  // Marks aircraft-dependent lines (e.g. aircraft mob/demob). Skipped entirely
  // when the quote carries no aircraft (lineman-only / excludeAircraft quotes).
  aircraftLine?: boolean;
}

// Configurable per-quote mob/demob quantities. Stored on the quote so an
// estimator can adjust for projects with different travel distances or durations.
// Values represent COMBINED totals (mob + demob in a single pass):
//   truckMiles  — total round-trip truck miles  (default 2000 = 1000 each way)
//   perDiemDays — total per-diem days mob+demob (default 4 = 2 each way)
//   linemanHours— total lineman travel hours    (default 32 = 16 each way)
export interface MobConfig {
  truckMiles?: number | null;
  perDiemDays?: number | null;
  linemanHours?: number | null;
}

// Shared outline for the standard pricing path (mob + non-aircraft weekly
// items), mapped to rate-schedule columns. Aircraft-specific lines
// (weekly_ac, ac_hourly) are generated per-aircraft separately so each
// aircraft can carry its own weeks-on-project and average flight hours.
//
// Mob/demob lines for truck, per-diem, and lineman travel use COMBINED
// round-trip totals (2000 mi / 4 days / 32 hrs) so each appears as a single
// line on the customer quote, matching the Winco PDF format. The aircraft
// mobilization and demobilization remain as separate lines to allow
// independent labeling and potential per-aircraft splitting in the future.
export const STANDARD_SHARED_OUTLINE: StandardLineDef[] = [
  { itemKey: "ac_hourly_mob", label: "Aircraft Mobilization",          section: "mobdemob", timeDistance: 10,   units: 1, unit: "hr",           noteSuffix: "mob",  aircraftLine: true },
  { itemKey: "ac_hourly_mob", label: "Aircraft Demobilization",        section: "mobdemob", timeDistance: 10,   units: 1, unit: "hr",           noteSuffix: "demob", aircraftLine: true },
  { itemKey: "mileage",       label: "Truck Mob/Demob",                section: "mobdemob", timeDistance: 2000, units: 3, unit: "mi",           noun: "Truck",  mobKey: "truckMiles"   },
  { itemKey: "per_diem",      label: "Per Diem / Lodging (mob+demob)", section: "mobdemob", timeDistance: 4,    units: 6, unit: "day_per_crew", noun: "Crew",   mobKey: "perDiemDays"  },
  { itemKey: "lineman_st",    label: "Lineman Travel Wages (mob+demob)",section: "mobdemob", timeDistance: 32,   units: 4, unit: "hr",           noun: "Lineman",mobKey: "linemanHours" },
  { itemKey: "per_diem",      label: "Per Diem / Lodging",             section: "weekly",   timeDistance: 7,    units: 6, unit: "day_per_crew", noun: "Crew"   },
  { itemKey: "mileage",       label: "Onsite Truck Expense",           section: "weekly",   timeDistance: 100,  units: 3, unit: "mi", noun: "Truck", dayFactor: true },
  { itemKey: "linemen_6_10",  label: "Linemen Rate (6 days/week)",     section: "weekly",   timeDistance: 1,    units: 4, unit: "week_per_lineman", noun: "Lineman" },
  { itemKey: "trailer_wk",    label: "Trailer & Tooling",              section: "weekly",   timeDistance: 1,    units: 1, unit: "week"           },
];

// Fallback average flight hours per week when an aircraft has none set.
// Standard / exclusive-use quotes keep the historical 18 hr/week minimum.
export const DEFAULT_AVG_HOURS = 18;
// Large projects have no weekly flight-hour minimum.
export const LARGE_PROJECT_AVG_HOURS = 0;

export function defaultAvgHoursForPricingPath(pricingPath?: string | null): number {
  return pricingPath === "large_project" ? LARGE_PROJECT_AVG_HOURS : DEFAULT_AVG_HOURS;
}

export interface QuoteAircraftSpec {
  dailyFlightHours?: number;
  dailyMobHours?: number;
  dailyDemobHours?: number;
  aircraftId: number | null;
  aircraftName: string;
  weeksOnProject: number;
  avgHoursPerWeek: number;
}

export interface GeneratedLine {
  year: number;
  section: "mobdemob" | "weekly" | "lineman" | "eu_rate";
  label: string;
  timeDistance: number;
  units: number;
  rate: number;
  extension: number;
  sourceNote: string;
  sortOrder: number;
  weeksApplied: boolean;
  weeks: number;
  unit?: string;
  noun?: string;
}

function normWeeks(w: number): number {
  return w > 0 ? w : 1;
}

function normHours(h: number): number {
  return h > 0 ? h : DEFAULT_AVG_HOURS;
}

// Allocate a per-aircraft (or any) total across the project years in proportion
// to each year's share of the project weeks, summing exactly to `total`. The
// final year absorbs the rounding remainder so the parts always reconstitute
// the whole. For the default aircraft (weeks == project weeks) this yields each
// year's project-week count exactly.
function allocateByYearShare(
  total: number,
  yearWeeks: Map<number, number>,
  totalWeeks: number,
): Map<number, number> {
  const years = [...yearWeeks.keys()].sort((a, b) => a - b);
  const result = new Map<number, number>();
  if (years.length === 0) return result;
  if (totalWeeks <= 0) {
    for (const y of years) result.set(y, 0);
    return result;
  }
  let assigned = 0;
  for (let i = 0; i < years.length; i++) {
    const y = years[i];
    if (i === years.length - 1) {
      result.set(y, round2(total - assigned));
    } else {
      // Use the raw per-year week share (never min-1 here): a year with zero
      // weeks must receive a zero allocation, or trailing/empty years would be
      // overcharged with phantom weeks and the parts would exceed the whole.
      const share = Math.max(0, yearWeeks.get(y) ?? 0);
      const v = round2(total * (share / totalWeeks));
      result.set(y, v);
      assigned += v;
    }
  }
  return result;
}

export async function getScheduleRateMap(
  scheduleId: number,
): Promise<{ scheduleName: string; rates: Map<string, Map<number, number>> }> {
  const [schedule] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, scheduleId))
    .limit(1);
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
  const itemIds = items.map((i) => i.id);
  const values = itemIds.length
    ? await db
        .select()
        .from(rateScheduleValuesTable)
        .where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds))
    : [];
  const byItemId = new Map<number, string>();
  for (const it of items) byItemId.set(it.id, it.itemKey);
  const rates = new Map<string, Map<number, number>>();
  for (const v of values) {
    const key = byItemId.get(v.scheduleItemId);
    if (!key) continue;
    if (!rates.has(key)) rates.set(key, new Map());
    rates.get(key)!.set(v.year, v.rate);
  }
  return { scheduleName: schedule?.name ?? "Rate Schedule", rates };
}

// Given a rate schedule and the calendar years a quote actually covers, return
// the years that have NO rate values entered at all. The standard (soft) pricing
// path silently prices uncovered years at $0; surfacing them lets the caller warn
// the estimator instead of shipping a wrong total. Returns the years in order.
export async function findYearsMissingRates(
  scheduleId: number,
  years: number[],
): Promise<number[]> {
  const { rates } = await getScheduleRateMap(scheduleId);
  const covered = new Set<number>();
  for (const yearMap of rates.values()) {
    for (const y of yearMap.keys()) covered.add(y);
  }
  const seen = new Set<number>();
  const missing: number[] = [];
  for (const y of years) {
    if (seen.has(y)) continue;
    seen.add(y);
    if (!covered.has(y)) missing.push(y);
  }
  return missing;
}

// Raised when a rate cannot be resolved (e.g. a "schedule" set is missing a
// value for a requested year). Callers that want soft behavior pass
// `missing: "zero"`; otherwise the failure is surfaced rather than guessed.
export class RateResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateResolutionError";
  }
}

// Minimal shape `resolveRate` needs — satisfied by a `rate_sets` row or an
// in-memory descriptor (used by the standard generator and computeLargeProjectRate).
export interface RateSetLike {
  name: string;
  method: string; // "schedule" | "escalator"
  scheduleId?: number | null;
  baseYear?: number | null;
  annualRate?: number | null;
}

// The single escalation formula for the whole app: a base-year value compounded
// forward by an annual rate. Never lives anywhere else — both the Large Project
// engine and any "escalator" rate set resolve through here.
export function escalate(
  base: number,
  annualRate: number,
  baseYear: number,
  year: number,
): number {
  return base * Math.pow(1 + annualRate, Math.max(0, year - baseYear));
}

// THE single rate-resolution function used by both line generators and the
// preview/explain endpoints. A "schedule" set is an exact per-year lookup
// (missing year → error, unless `missing:"zero"` is passed for back-compatible
// soft behavior in the standard generator); an "escalator" set compounds a
// caller-supplied base value forward via `escalate`.
export async function resolveRate(
  set: RateSetLike,
  args: {
    itemKey?: string;
    baseValue?: number;
    year: number;
    rates?: Map<string, Map<number, number>>;
    missing?: "throw" | "zero";
  },
): Promise<number> {
  if (set.method === "escalator") {
    if (args.baseValue == null) {
      throw new RateResolutionError(
        `Escalator rate set "${set.name}" requires a base value to resolve.`,
      );
    }
    return escalate(
      args.baseValue,
      set.annualRate ?? 0,
      set.baseYear ?? args.year,
      args.year,
    );
  }
  // "schedule" method.
  if (args.itemKey == null) {
    throw new RateResolutionError(
      `Schedule rate set "${set.name}" requires an item key to resolve.`,
    );
  }
  let rates = args.rates;
  if (!rates) {
    if (set.scheduleId == null) {
      throw new RateResolutionError(
        `Schedule rate set "${set.name}" is not linked to a rate schedule.`,
      );
    }
    rates = (await getScheduleRateMap(set.scheduleId)).rates;
  }
  const rate = rates.get(args.itemKey)?.get(args.year);
  if (rate == null) {
    if (args.missing === "zero") return 0;
    throw new RateResolutionError(
      `Rate set "${set.name}" has no "${args.itemKey}" rate for ${args.year}.`,
    );
  }
  return rate;
}

// Daily aircraft rate for short jobs. ISOLATED on purpose: the formula
// (Weekly Rate + Hourly Rate × 5) is taken literally from the change request
// and is being validated on a call the week of 6/29, so it must be adjustable
// in exactly one place. Inputs are the selected schedule's weekly (W) and
// hourly (H) aircraft rates.
export function computeDailyRate(weekly: number, hourly: number): number {
  return round2(weekly + hourly * 5);
}

export async function generateStandardLines(
  scheduleId: number,
  startYear: number,
  numYears: number,
  aircraft: QuoteAircraftSpec[],
  yearWeeks: Map<number, number>,
  totalWeeks: number,
  crewSize?: number | null,
  linemanCount?: number | null,
  truckCount?: number | null,
  mobConfig?: MobConfig | null,
  strictMissing?: boolean,
  daysPerWeek?: number | null,
  useDailyRate?: boolean,
): Promise<GeneratedLine[]> {
  // When an explicit schedule-backed rate set is selected, a missing year/item
  // rate is a configuration error and must surface clearly rather than silently
  // pricing at $0. The legacy default path keeps the soft "zero" behavior so the
  // golden regression suite is untouched.
  const missingMode: "throw" | "zero" = strictMissing ? "throw" : "zero";
  const effectiveCrew = (crewSize != null && crewSize > 0) ? crewSize : 6;
  const effectiveLineman = (linemanCount != null && linemanCount > 0) ? linemanCount : 4;
  const effectiveTruck = (truckCount != null && truckCount > 0) ? truckCount : 3;
  // Days Per Week drives per-workday lines (e.g. onsite truck mileage and the
  // optional daily aircraft rate). Defaults to 6, matching the historical
  // hardcoded day factor so existing quotes price identically.
  const effectiveDaysPerWeek = (daysPerWeek != null && daysPerWeek > 0) ? daysPerWeek : 6;

  function resolveUnits(def: StandardLineDef): number {
    if (def.noun === "Crew") return effectiveCrew;
    if (def.noun === "Lineman") return effectiveLineman;
    if (def.noun === "Truck") return effectiveTruck;
    return def.units;
  }

  // Apply per-quote mob/demob overrides for the consolidated lines (truck,
  // per-diem, lineman). Null/undefined falls back to the outline default.
  function resolveMobTimeDistance(def: StandardLineDef): number {
    if (!def.mobKey || !mobConfig) return def.timeDistance;
    const override = mobConfig[def.mobKey];
    return override != null && override > 0 ? override : def.timeDistance;
  }

  const { scheduleName, rates } = await getScheduleRateMap(scheduleId);
  const setLike: RateSetLike = {
    name: scheduleName,
    method: "schedule",
    scheduleId,
  };
  // Weekly per-diem coverage is admin-configurable (replaces the old hardcoded
  // 7 days/week). Defaults keep historical pricing identical: enabled, 7 days.
  const [pricingConfig] = await db
    .select()
    .from(pricingConfigTable)
    .limit(1);
  const weeklyPerDiemEnabled = pricingConfig?.weeklyPerDiemEnabled ?? true;
  const weeklyPerDiemDays = pricingConfig?.weeklyPerDiemDays ?? 7;
  // Per-aircraft weeks split across the project years (proportional to each
  // year's share of the project weeks), so a multi-year job carries only that
  // year's weeks on each line instead of the full project duration every year.
  const acAlloc = aircraft.map((ac) =>
    allocateByYearShare(normWeeks(ac.weeksOnProject), yearWeeks, totalWeeks),
  );
  const lines: GeneratedLine[] = [];
  for (let y = 0; y < numYears; y++) {
    const year = startYear + y;
    // Raw per-year weeks (NOT min-1): a calendar year that the project does not
    // actually span should contribute zero. Skip such trailing/empty years
    // entirely so they don't emit phantom $0 lines, but always keep the start
    // year (it carries the mobilization).
    const yearW = Math.max(0, yearWeeks.get(year) ?? 0);
    if (year !== startYear && yearW <= 0) continue;
    let sort = 0;
    // Shared mob + crew/per-diem/trailer lines. Extension is the per-week (or
    // one-time, for mob) base amount; the project/year totals apply each line's
    // own `weeks` factor exactly once. Mob lines are never multiplied by weeks.
    // Mob/demob is emitted for EVERY project year: Winco crews mobilize each
    // season and rates escalate year-over-year, so each year carries its own
    // mob section at that year's schedule values.
    for (const def of STANDARD_SHARED_OUTLINE) {
      // Aircraft-dependent lines (aircraft mob/demob) are omitted when the
      // quote has no aircraft (lineman-only / excludeAircraft quotes).
      if (def.aircraftLine && aircraft.length === 0) continue;
      const isWeeklyPerDiem =
        def.section === "weekly" && def.itemKey === "per_diem";
      // Admin can disable the weekly per-diem line entirely.
      if (isWeeklyPerDiem && !weeklyPerDiemEnabled) continue;
      const units = resolveUnits(def);
      const timeDistance = isWeeklyPerDiem
        ? weeklyPerDiemDays
        : resolveMobTimeDistance(def);
      const rate = await resolveRate(setLike, {
        itemKey: def.itemKey,
        year,
        rates,
        missing: missingMode,
      });
      const dayMult = def.dayFactor ? effectiveDaysPerWeek : 1;
      const extension = round2(timeDistance * dayMult * units * rate);
      lines.push({
        year,
        section: def.section,
        label: def.minNote ? `${def.label} (${def.minNote})` : def.label,
        timeDistance,
        units,
        rate,
        extension,
        sourceNote: `${scheduleName} ${year} · ${def.itemKey}${def.noteSuffix ? ` · ${def.noteSuffix}` : ""}`,
        sortOrder: sort++,
        weeksApplied: false,
        weeks: def.section === "mobdemob" ? 1 : yearW,
        unit: def.unit,
        noun: def.noun,
      });
    }
    // Per-aircraft weekly + flight-hour lines. Extension is per-week (weeks are
    // NOT baked into the Time/Dist or Units columns); each aircraft carries its
    // own per-year `weeks` factor, applied once in the totals.
    const weeklyRate = await resolveRate(setLike, {
      itemKey: "weekly_ac",
      year,
      rates,
      missing: missingMode,
    });
    const hourlyRate = await resolveRate(setLike, {
      itemKey: "ac_hourly",
      year,
      rates,
      missing: missingMode,
    });
    // Optional short-job daily aircraft pricing. When enabled, the aircraft is
    // billed at a per-workday rate (Days Per Week × daily rate) instead of the
    // weekly + flight-hour pair. The rate itself is isolated in computeDailyRate.
    const dailyRate = computeDailyRate(weeklyRate, hourlyRate);
    for (let acIdx = 0; acIdx < aircraft.length; acIdx++) {
      const ac = aircraft[acIdx];
      const weeks = Math.max(0, acAlloc[acIdx].get(year) ?? 0);
      const avgHours = normHours(ac.avgHoursPerWeek);
      if (useDailyRate) {
        lines.push({
          year,
          section: "weekly",
          label: `${ac.aircraftName} — Aircraft Daily Rate`,
          timeDistance: effectiveDaysPerWeek,
          units: 1,
          rate: dailyRate,
          extension: round2(effectiveDaysPerWeek * dailyRate),
          sourceNote: `${scheduleName} ${year} · daily_ac · ${ac.aircraftName}`,
          sortOrder: sort++,
          weeksApplied: false,
          weeks,
          unit: "day",
        });
        continue;
      }
      lines.push({
        year,
        section: "weekly",
        label: `${ac.aircraftName} — Aircraft Weekly Rate`,
        timeDistance: 1,
        units: 1,
        rate: weeklyRate,
        extension: round2(weeklyRate),
        sourceNote: `${scheduleName} ${year} · weekly_ac · ${ac.aircraftName}`,
        sortOrder: sort++,
        weeksApplied: false,
        weeks,
        unit: "week",
      });
      lines.push({
        year,
        section: "weekly",
        label: `${ac.aircraftName} — Aircraft Flight Hours (${round2(avgHours)} hr/wk)`,
        timeDistance: avgHours,
        units: 1,
        rate: hourlyRate,
        extension: round2(avgHours * hourlyRate),
        sourceNote: `${scheduleName} ${year} · ac_hourly · ${ac.aircraftName}`,
        sortOrder: sort++,
        weeksApplied: false,
        weeks,
        unit: "hr",
      });
    }
  }
  return lines;
}

export interface LargeProjectRate {
  year: number;
  margin: number;
  hourlyCost: number;
  weeklyCost: number;
  hourlySell: number;
  weeklySell: number;
}

export async function computeLargeProjectRate(
  aircraftId: number,
  year: number,
  margin: number,
  // When a Large Project quote selects an explicit escalator rate set, that set
  // is the authoritative source of the escalation parameters (its admin-edited
  // base year + annual rate drive every per-year cost). Without an override the
  // legacy path uses the cost basis base year + pricing_config inflation so
  // existing quotes (and the golden suite) price identically.
  escalator?: { name?: string; baseYear: number; annualRate: number },
): Promise<LargeProjectRate | null> {
  const [basis] = await db
    .select()
    .from(largeProjectCostBasisTable)
    .where(eq(largeProjectCostBasisTable.aircraftId, aircraftId))
    .limit(1);
  if (!basis) return null;
  const [config] = await db.select().from(pricingConfigTable).limit(1);
  const inflation = config?.annualInflation ?? 0.05;
  // Large Project is an "escalator" rate set: per-year cost is the base-year
  // cost compounded forward. Resolve through the single escalation path so the
  // formula lives in exactly one place (resolveRate → escalate).
  const escalatorSet: RateSetLike = {
    name: escalator?.name ?? "Large Project",
    method: "escalator",
    baseYear: escalator?.baseYear ?? basis.baseYear,
    annualRate: escalator?.annualRate ?? inflation,
  };
  const hourlyCost = await resolveRate(escalatorSet, {
    baseValue: basis.hourlyCost,
    year,
  });
  const weeklyCost = await resolveRate(escalatorSet, {
    baseValue: basis.weeklyCost,
    year,
  });
  const divisor = 1 - margin;
  const hourlySell = divisor > 0 ? hourlyCost / divisor : hourlyCost;
  const weeklySell = divisor > 0 ? weeklyCost / divisor : weeklyCost;
  return {
    year,
    margin,
    hourlyCost: round2(hourlyCost),
    weeklyCost: round2(weeklyCost),
    hourlySell: round2(hourlySell),
    weeklySell: round2(weeklySell),
  };
}

export interface GeneratedLinesResult {
  lines: GeneratedLine[];
  warnings: string[];
}

export async function generateLargeProjectLines(
  aircraft: QuoteAircraftSpec[],
  marginTierId: number | null,
  startYear: number,
  numYears: number,
  yearWeeks: Map<number, number>,
  totalWeeks: number,
  // Optional escalator rate set whose base year + annual rate drive the per-year
  // cost escalation. Omitted for legacy quotes (uses cost basis + config).
  escalator?: { name?: string; baseYear: number; annualRate: number },
): Promise<GeneratedLinesResult> {
  if (marginTierId == null) {
    return {
      lines: [],
      warnings: [
        "No margin tier is selected for this Large Project quote. Choose a margin tier on the Pricing tab before generating.",
      ],
    };
  }
  const [tier] = await db
    .select()
    .from(marginTiersTable)
    .where(eq(marginTiersTable.id, marginTierId))
    .limit(1);
  if (!tier) {
    return {
      lines: [],
      warnings: [
        "The selected margin tier no longer exists. Choose a margin tier on the Pricing tab before generating.",
      ],
    };
  }

  // Pre-validate each aircraft once (cost basis is not year-scoped), recording a
  // clear reason for every aircraft that cannot be priced so callers can warn.
  const warnings: string[] = [];
  const priceable: QuoteAircraftSpec[] = [];
  for (const ac of aircraft) {
    if (ac.aircraftId == null) {
      warnings.push(
        `"${ac.aircraftName}" is not linked to the rate catalog, so it was skipped. Pick a catalog aircraft for this row.`,
      );
      continue;
    }
    const [basis] = await db
      .select()
      .from(largeProjectCostBasisTable)
      .where(eq(largeProjectCostBasisTable.aircraftId, ac.aircraftId))
      .limit(1);
    if (!basis) {
      warnings.push(
        `"${ac.aircraftName}" has no Large Project cost basis, so it was skipped. Add a cost basis for this aircraft.`,
      );
      continue;
    }
    priceable.push(ac);
  }

  // Per-aircraft weeks split across the project years so each year's lines carry
  // only that year's weeks instead of the full project duration every year.
  const acAlloc = priceable.map((ac) =>
    allocateByYearShare(normWeeks(ac.weeksOnProject), yearWeeks, totalWeeks),
  );

  const lines: GeneratedLine[] = [];
  for (let y = 0; y < numYears; y++) {
    const year = startYear + y;
    // Skip trailing/empty calendar years (zero weeks) so they don't emit
    // phantom $0 lines; keep the start year regardless.
    const yearW = Math.max(0, yearWeeks.get(year) ?? 0);
    if (year !== startYear && yearW <= 0) continue;
    let sort = 0;
    for (let acIdx = 0; acIdx < priceable.length; acIdx++) {
      const ac = priceable[acIdx];
      const rate = await computeLargeProjectRate(
        ac.aircraftId!,
        year,
        tier.margin,
        escalator,
      );
      if (!rate) continue;
      const weeks = Math.max(0, acAlloc[acIdx].get(year) ?? 0);
      // Large projects bill only the hours entered on the aircraft. Zero means
      // no weekly minimum and no flight-hour line or charge.
      const avgHours = ac.avgHoursPerWeek > 0 ? ac.avgHoursPerWeek : 0;
      const note = `Large project: ${ac.aircraftName} / ${tier.label} margin`;
      lines.push({
        year,
        section: "weekly",
        label: `${ac.aircraftName} — Aircraft Weekly Rate all-in`,
        timeDistance: 1,
        units: 1,
        rate: rate.weeklySell,
        extension: round2(rate.weeklySell),
        sourceNote: note,
        sortOrder: sort++,
        weeksApplied: false,
        weeks,
        unit: "week",
      });
      if (avgHours > 0) {
        lines.push({
          year,
          section: "weekly",
          label: `${ac.aircraftName} — Aircraft Flight Hours all-in (${round2(avgHours)} hr/wk)`,
          timeDistance: avgHours,
          units: 1,
          rate: rate.hourlySell,
          extension: round2(avgHours * rate.hourlySell),
          sourceNote: note,
          sortOrder: sort++,
          weeksApplied: false,
          weeks,
          unit: "hr",
          noun: "Aircraft",
        });
      }
    }
  }
  return { lines, warnings };
}

// Exclusive-use pricing: the customer takes the aircraft on an exclusive basis,
// so the quote shows ONLY the two aircraft rates (weekly + hourly) with no
// time/distance extension, no hour minimums, and no per-diem/mileage/truck
// lines. Rates default from the Large Project pricing basis (aircraft + margin
// tier) and can be overridden per quote. Lines carry extension 0 so they never
// contribute to any subtotal or project total; the renderers show the rate only.
export async function generateExclusiveUseLines(
  aircraft: QuoteAircraftSpec[],
  marginTierId: number | null,
  startYear: number,
  overrides: { weeklyRate?: number | null; hourlyRate?: number | null },
): Promise<GeneratedLinesResult> {
  const warnings: string[] = [];
  const hasWeeklyOverride = overrides.weeklyRate != null;
  const hasHourlyOverride = overrides.hourlyRate != null;
  const needsBasis = !hasWeeklyOverride || !hasHourlyOverride;

  let margin: number | null = null;
  if (needsBasis) {
    if (marginTierId == null) {
      return {
        lines: [],
        warnings: [
          "No margin tier is selected for this Exclusive Use quote. Choose a margin tier (or enter both override rates) on the Pricing tab before generating.",
        ],
      };
    }
    const [tier] = await db
      .select()
      .from(marginTiersTable)
      .where(eq(marginTiersTable.id, marginTierId))
      .limit(1);
    if (!tier) {
      return {
        lines: [],
        warnings: [
          "The selected margin tier no longer exists. Choose a margin tier on the Pricing tab before generating.",
        ],
      };
    }
    margin = tier.margin;
  }

  const lines: GeneratedLine[] = [];
  let sort = 0;
  for (const ac of aircraft) {
    let weeklyRate = overrides.weeklyRate ?? null;
    let hourlyRate = overrides.hourlyRate ?? null;
    if (weeklyRate == null || hourlyRate == null) {
      if (ac.aircraftId == null) {
        warnings.push(
          `"${ac.aircraftName}" is not linked to the rate catalog, so it was skipped. Pick a catalog aircraft for this row, or enter both override rates.`,
        );
        continue;
      }
      const rate = await computeLargeProjectRate(
        ac.aircraftId,
        startYear,
        margin!,
      );
      if (!rate) {
        warnings.push(
          `"${ac.aircraftName}" has no Large Project cost basis, so it was skipped. Add a cost basis for this aircraft, or enter both override rates.`,
        );
        continue;
      }
      weeklyRate = weeklyRate ?? rate.weeklySell;
      hourlyRate = hourlyRate ?? rate.hourlySell;
    }
    const note = `Exclusive use: ${ac.aircraftName}`;
    lines.push({
      year: startYear,
      section: "eu_rate",
      label: `${ac.aircraftName} — Aircraft Weekly Rate`,
      timeDistance: 1,
      units: 1,
      rate: round2(weeklyRate),
      extension: 0,
      sourceNote: note,
      sortOrder: sort++,
      weeksApplied: false,
      weeks: 1,
      unit: "week",
    });
    lines.push({
      year: startYear,
      section: "eu_rate",
      label: `${ac.aircraftName} — Aircraft Hourly Rate`,
      timeDistance: 1,
      units: 1,
      rate: round2(hourlyRate),
      extension: 0,
      sourceNote: note,
      sortOrder: sort++,
      weeksApplied: false,
      weeks: 1,
      unit: "hr",
    });
  }
  return { lines, warnings };
}

// ---- Schedule + aircraft helpers ----

// Derive startYear / numYears / baseline weeks from project start & end dates.
// Returns an empty object when either date is missing or unparseable so callers
// can fall back to explicitly provided values.
export function deriveSchedule(
  startDate?: string | null,
  endDate?: string | null,
): { startYear?: number; numYears?: number; weeks?: number } {
  if (!startDate || !endDate) return {};
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return {};
  const startYear = s.getUTCFullYear();
  const endYear = e.getUTCFullYear();
  const numYears = Math.max(1, endYear - startYear + 1);
  const dayMs = 86_400_000;
  const daysInclusive = Math.floor((e.getTime() - s.getTime()) / dayMs) + 1;
  const weeks = Math.round(Math.max(0, daysInclusive) / 7);
  return { startYear, numYears, weeks: weeks > 0 ? weeks : undefined };
}

// Split the total project weeks across each calendar year by how many weeks of
// the start/end date range actually fall in that year. The per-year counts sum
// EXACTLY to the total project weeks (the last year absorbs any rounding
// remainder). When dates are missing/unparseable it falls back to an even split
// (remainder on the last year). Single-year quotes get the full total on the
// start year, so single-year totals are unchanged.
export function splitWeeksByYear(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  startYear: number,
  numYears: number,
  totalWeeks: number,
): Map<number, number> {
  const total = normWeeks(totalWeeks);
  const years: number[] = [];
  for (let y = 0; y < Math.max(1, numYears); y++) years.push(startYear + y);
  const result = new Map<number, number>();
  if (years.length <= 1) {
    result.set(years[0], round2(total));
    return result;
  }

  const s = startDate ? new Date(startDate) : null;
  const e = endDate ? new Date(endDate) : null;
  const datesValid =
    s != null &&
    e != null &&
    !Number.isNaN(s.getTime()) &&
    !Number.isNaN(e.getTime()) &&
    e.getTime() >= s.getTime();

  if (datesValid) {
    const dayMs = 86_400_000;
    let prevCum = 0;
    for (let i = 0; i < years.length; i++) {
      const year = years[i];
      if (i === years.length - 1) {
        result.set(year, round2(Math.max(0, total - prevCum)));
        break;
      }
      // Weeks completed through Dec 31 of this calendar year.
      const yearEnd = new Date(Date.UTC(year, 11, 31));
      const clampEnd = e!.getTime() < yearEnd.getTime() ? e! : yearEnd;
      const daysThrough = Math.max(
        0,
        Math.floor((clampEnd.getTime() - s!.getTime()) / dayMs) + 1,
      );
      let cum = Math.round(daysThrough / 7);
      if (cum > total) cum = total;
      if (cum < prevCum) cum = prevCum;
      result.set(year, round2(cum - prevCum));
      prevCum = cum;
    }
    return result;
  }

  // No usable dates: even split with the remainder on the last year.
  let assigned = 0;
  for (let i = 0; i < years.length; i++) {
    const year = years[i];
    if (i === years.length - 1) {
      result.set(year, round2(Math.max(0, total - assigned)));
    } else {
      const v = round2(total / years.length);
      result.set(year, v);
      assigned += v;
    }
  }
  return result;
}

// Build a single default aircraft spec for a quote, matching the quote's
// requested aircraft name to a fleet row when possible (needed for the large
// project path, which prices by aircraftId).
export async function buildDefaultAircraftSpec(
  quote: QuoteRow,
): Promise<QuoteAircraftSpec> {
  let aircraftId: number | null = null;
  let aircraftName = quote.aircraftRequested?.trim() || "";
  const aircraft = await db.select().from(aircraftTable);
  if (quote.aircraftRequested) {
    const match = aircraft.find(
      (a) =>
        a.name.toLowerCase() === quote.aircraftRequested!.toLowerCase() ||
        quote.aircraftRequested!.toLowerCase().includes(a.name.toLowerCase()),
    );
    if (match) {
      aircraftId = match.id;
      aircraftName = match.name;
    }
  }
  // No explicit (or no matching) aircraft requested: default to MD500/530 if it
  // exists in the catalog, otherwise the first catalog aircraft, so a new quote
  // is seeded with a real, rate-linked aircraft instead of an unlinked name.
  if (aircraftId == null) {
    const preferred =
      aircraft.find((a) => /md\s*5(00|30)/i.test(a.name)) ?? aircraft[0];
    if (preferred) {
      aircraftId = preferred.id;
      aircraftName = preferred.name;
    } else if (!aircraftName) {
      aircraftName = "Aircraft 1";
    }
  }
  return {
    aircraftId,
    aircraftName,
    weeksOnProject:
      quote.weeksOnProject && quote.weeksOnProject > 0 ? quote.weeksOnProject : 1,
    avgHoursPerWeek: defaultAvgHoursForPricingPath(quote.pricingPath),
  };
}

// Load a quote's aircraft rows as pricing specs, synthesizing a single default
// aircraft for legacy quotes that predate the quote_aircraft table.
export async function resolveAircraftSpecs(
  quote: QuoteRow,
): Promise<QuoteAircraftSpec[]> {
  // Lineman-only quotes carry no aircraft at all — never synthesize a default.
  if (quote.excludeAircraft) return [];
  const rows = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.quoteId, quote.id));
  if (rows.length) {
    return rows
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map((r) => ({
        aircraftId: r.aircraftId ?? null,
        aircraftName: r.aircraftName,
        weeksOnProject: r.weeksOnProject,
        avgHoursPerWeek: r.avgHoursPerWeek,
        dailyFlightHours: r.dailyFlightHours,
        dailyMobHours: r.dailyMobHours,
        dailyDemobHours: r.dailyDemobHours,
      }));
  }
  return [await buildDefaultAircraftSpec(quote)];
}

// ---- Lineman rate builder ----

export interface LinemanPremiumHoursInput {
  multiplier: number;
  hours: number;
}

export interface LinemanCrewLineInput {
  classificationId: number;
  qty: number;
  hoursReg?: number;
  hoursOt?: number;
  hoursDt?: number;
  premiums?: LinemanPremiumHoursInput[];
}

export interface LinemanClassResult {
  classificationId: number;
  label: string;
  qty: number;
  wage: number;
  costPerHr: number;
  sellPerHr: number;
  weeklyHours: number;
  weeklyCost: number;
  weeklySell: number;
  realizedMargin: number;
}

export interface LinemanComputeOutput {
  lines: LinemanClassResult[];
  crewWeeklyCost: number;
  crewWeeklySell: number;
  // The rate year actually applied (null when no rate years exist and the
  // legacy local fields were used).
  rateYear: number | null;
  // True only when an exact rate year was populated for the requested `year`.
  // False means pricing fell back to an earlier/later year or the legacy local,
  // so callers can flag that the requested year has no populated rates.
  requestedYearMatched: boolean;
}

export async function computeLineman(
  localId: number,
  crew: LinemanCrewLineInput[],
  targetMargin: number,
  toolingPerHour: number,
  otOverride?: OtConfig,
  year?: number,
  workweekStart?: string,
): Promise<LinemanComputeOutput> {
  const [local] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, localId))
    .limit(1);
  const [burden] = await db.select().from(burdenConfigTable).limit(1);
  const classMap = new Map<number, { label: string }>();
  const classes = await db.select().from(classificationsTable);
  for (const c of classes)
    classMap.set(c.id, { label: c.label });

  // Select the applicable rate year: exact match for `year`, else the latest
  // rate year on or before `year`, else the most recent rate year. When no
  // rate years exist at all, fall back to the legacy fields on the local.
  const rateYears = await db
    .select()
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.localId, localId));
  rateYears.sort((a, b) => a.year - b.year);
  let rateYear: (typeof rateYears)[number] | undefined;
  if (rateYears.length > 0) {
    if (year != null) {
      const onOrBefore = rateYears.filter((r) => r.year <= year);
      rateYear =
        onOrBefore.length > 0
          ? onOrBefore[onOrBefore.length - 1]
          : rateYears[rateYears.length - 1];
    } else {
      rateYear = rateYears[rateYears.length - 1];
    }
  }
  if (workweekStart !== undefined) rateYear = selectUnionSchedule(rateYears, workweekStart);

  // Per-role wages for the selected rate year.
  const roleWageMap = new Map<number, number>();
  if (rateYear) {
    const wages = await db
      .select()
      .from(localRoleWagesTable)
      .where(eq(localRoleWagesTable.rateYearId, rateYear.id));
    for (const w of wages) roleWageMap.set(w.classificationId, w.hourlyWage);
  }

  // Effective fringe/OT source: the rate year when present, else legacy local.
  const rates = rateYear ?? local;
  const ot = otOverride ?? rates?.otConfig ?? local?.otConfig ?? DEFAULT_OT_CONFIG;
  const margin = targetMargin >= 0 && targetMargin < 1 ? targetMargin : 0.25;

  const lines: LinemanClassResult[] = [];
  let crewWeeklyCost = 0;
  let crewWeeklySell = 0;

  for (const line of crew) {
    const cls = classMap.get(line.classificationId);
    // Use the explicitly-assigned per-local wage for the selected rate year.
    // When no wage is assigned for this classification/year, use 0 — do not
    // derive from the local journeyman scale.
    const wage = roleWageMap.get(line.classificationId) ?? 0;
    if (workweekStart !== undefined && (!cls || wage <= 0)) {
      throw new UnionRateError(`Enter a positive wage for ${cls?.label ?? `classification ${line.classificationId}`} in the union schedule covering ${workweekStart}.`);
    }
    // Premium-hour buckets carry their own multiplier (e.g. Saturday at 1.75×),
    // priced natively on the gross-wage basis rather than folded into OT/DT.
    const premiums = line.premiums ?? [];
    // Only fall back to DEFAULT_WEEK when the caller gave no hours info at all;
    // otherwise a caller sending only hoursReg + premiums would inherit phantom
    // OT/DT hours from the default week.
    const hasExplicitHours =
      line.hoursReg != null ||
      line.hoursOt != null ||
      line.hoursDt != null ||
      premiums.length > 0;
    const hoursReg =
      line.hoursReg ?? (hasExplicitHours ? 0 : DEFAULT_WEEK.hoursReg);
    const hoursOt =
      line.hoursOt ?? (hasExplicitHours ? 0 : DEFAULT_WEEK.hoursOt);
    const hoursDt =
      line.hoursDt ?? (hasExplicitHours ? 0 : DEFAULT_WEEK.hoursDt);
    const premiumHours = premiums.reduce((s, p) => s + p.hours, 0);
    const totalHours = hoursReg + hoursOt + hoursDt + premiumHours;
    if (totalHours <= 0) continue;

    const regWage = wage * hoursReg;
    const otWage = wage * ot.otMult * hoursOt;
    const dtWage = wage * ot.dtMult * hoursDt;
    const premiumWage = premiums.reduce(
      (s, p) => s + wage * p.multiplier * p.hours,
      0,
    );
    const grossWage = regWage + otWage + dtWage + premiumWage;

    // Fringes. Fixed-dollar fringes (HRA, LINECO, ULLMCC, NLMCC) are paid per
    // hour worked. Toggle fringes (AMF, UHEALTH, NEAP, UOSHE) honor their
    // per-record dollars/percent mode. Fixed-percent fringes (UIND, JATC, NEBF)
    // are calculated on gross wages (reg + OT/DT premium), matching the Winco
    // Lineman Rate Calculator. Percent funds are stored as percentage numbers
    // (e.g. 25, 3, 1.1), so divide by 100.
    const fixedDollarTotal =
      ((rates?.hra ?? 0) +
        (rates?.lineco ?? 0) +
        (rates?.ullmcc ?? 0) +
        (rates?.nlmcc ?? 0)) *
      totalHours;
    const toggleFringe = (type: string | undefined, amount: number | undefined) =>
      type === "pct"
        ? grossWage * ((amount ?? 0) / 100)
        : (amount ?? 0) * totalHours;
    const toggleTotal =
      toggleFringe(rates?.amfType, rates?.amfAmount) +
      toggleFringe(rates?.uhealthType, rates?.uhealthAmount) +
      toggleFringe(rates?.neapType, rates?.neapAmount) +
      toggleFringe(rates?.uosheType, rates?.uosheAmount);
    const fixedPercentTotal =
      grossWage *
      (((rates?.uind ?? 0) + (rates?.jatc ?? 0) + (rates?.nebf ?? 0)) / 100);
    const fringeTotal = fixedDollarTotal + toggleTotal + fixedPercentTotal;

    // Payroll burden on wages.
    const straightTimeWages = wage * totalHours; // base-rate wages, premium excluded
    const ss = (burden?.ficaSs ?? 0.062) * grossWage;
    const med = (burden?.ficaMed ?? 0.0145) * grossWage;
    const futa = (burden?.futaEffective ?? 0) * grossWage;
    const suta = (burden?.sutaEffective ?? 0) * grossWage;
    const wcBase =
      (burden?.wcBasis ?? "straight_time") === "straight_time"
        ? straightTimeWages
        : grossWage;
    const wc = (burden?.wcRate ?? 0) * wcBase;
    const gl = (burden?.glPct ?? 0) * grossWage;
    const otherB = (burden?.otherPct ?? 0) * grossWage;
    const burdenTotal = ss + med + futa + suta + wc + gl + otherB;

    const toolingTotal = toolingPerHour * totalHours;

    const weeklyCostPerson = grossWage + fringeTotal + burdenTotal + toolingTotal;
    const costPerHr = weeklyCostPerson / totalHours;
    const sellPerHr = costPerHr / (1 - margin);
    const weeklySellPerson = sellPerHr * totalHours;
    const realizedMargin = sellPerHr > 0 ? (sellPerHr - costPerHr) / sellPerHr : 0;

    const weeklyCost = round2(weeklyCostPerson * line.qty);
    const weeklySell = round2(weeklySellPerson * line.qty);
    crewWeeklyCost += weeklyCost;
    crewWeeklySell += weeklySell;

    lines.push({
      classificationId: line.classificationId,
      label: cls?.label ?? `Classification ${line.classificationId}`,
      qty: line.qty,
      wage,
      costPerHr: round2(costPerHr),
      sellPerHr: round2(sellPerHr),
      weeklyHours: totalHours,
      weeklyCost,
      weeklySell,
      realizedMargin: round2(realizedMargin),
    });
  }

  return {
    lines,
    crewWeeklyCost: round2(crewWeeklyCost),
    crewWeeklySell: round2(crewWeeklySell),
    rateYear: rateYear?.year ?? null,
    requestedYearMatched:
      year != null && rateYear != null && rateYear.year === year,
  };
}
