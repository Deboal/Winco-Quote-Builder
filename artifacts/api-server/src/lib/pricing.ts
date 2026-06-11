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
  type OtConfig,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { round2 } from "./money";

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

// NEBF (National Electrical Benefit Fund) is an automatic 3% of gross wages,
// matching the Winco Lineman Rate Calculator.
const NEBF_RATE = 0.03;

export interface StandardLineDef {
  itemKey: string;
  label: string;
  section: "mobdemob" | "weekly";
  timeDistance: number;
  units: number;
  minNote?: string;
}

// Default outline for the standard pricing path, mapped to rate-schedule columns.
export const STANDARD_OUTLINE: StandardLineDef[] = [
  { itemKey: "ac_hourly_mob", label: "Aircraft Mobilization / Demobilization", section: "mobdemob", timeDistance: 2, units: 1 },
  { itemKey: "mileage", label: "Truck Mobilization / Demobilization (per truck)", section: "mobdemob", timeDistance: 500, units: 3 },
  { itemKey: "per_diem", label: "Per Diem / Lodging (per crew member)", section: "mobdemob", timeDistance: 1, units: 6 },
  { itemKey: "lineman_st", label: "Lineman Travel Wages (per lineman)", section: "mobdemob", timeDistance: 8, units: 4 },
  { itemKey: "weekly_ac", label: "Aircraft Weekly Rate", section: "weekly", timeDistance: 1, units: 1 },
  { itemKey: "ac_hourly", label: "Aircraft Hourly Rate", section: "weekly", timeDistance: 1, units: 1, minNote: "18 hr/week minimum" },
  { itemKey: "per_diem", label: "Per Diem / Lodging (per crew member)", section: "weekly", timeDistance: 7, units: 6 },
  { itemKey: "mileage", label: "Onsite Truck Expense (per truck)", section: "weekly", timeDistance: 300, units: 3 },
  { itemKey: "linemen_6_10", label: "Linemen Rate (per lineman, 6 days/week)", section: "weekly", timeDistance: 1, units: 4 },
  { itemKey: "trailer_wk", label: "Trailer & Tooling", section: "weekly", timeDistance: 1, units: 1 },
];

export interface GeneratedLine {
  year: number;
  section: "mobdemob" | "weekly" | "lineman";
  label: string;
  timeDistance: number;
  units: number;
  rate: number;
  extension: number;
  sourceNote: string;
  sortOrder: number;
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

export async function generateStandardLines(
  scheduleId: number,
  startYear: number,
  numYears: number,
): Promise<GeneratedLine[]> {
  const { scheduleName, rates } = await getScheduleRateMap(scheduleId);
  const lines: GeneratedLine[] = [];
  for (let y = 0; y < numYears; y++) {
    const year = startYear + y;
    let sort = 0;
    for (const def of STANDARD_OUTLINE) {
      const rate = rates.get(def.itemKey)?.get(year) ?? 0;
      const extension = round2(def.timeDistance * def.units * rate);
      lines.push({
        year,
        section: def.section,
        label: def.minNote ? `${def.label} (${def.minNote})` : def.label,
        timeDistance: def.timeDistance,
        units: def.units,
        rate,
        extension,
        sourceNote: `${scheduleName} ${year} · ${def.itemKey}`,
        sortOrder: sort++,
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
): Promise<LargeProjectRate | null> {
  const [basis] = await db
    .select()
    .from(largeProjectCostBasisTable)
    .where(eq(largeProjectCostBasisTable.aircraftId, aircraftId))
    .limit(1);
  if (!basis) return null;
  const [config] = await db.select().from(pricingConfigTable).limit(1);
  const inflation = config?.annualInflation ?? 0.05;
  const years = Math.max(0, year - basis.baseYear);
  const factor = Math.pow(1 + inflation, years);
  const hourlyCost = basis.hourlyCost * factor;
  const weeklyCost = basis.weeklyCost * factor;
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

export async function generateLargeProjectLines(
  aircraftName: string | null,
  aircraftId: number | null,
  marginTierId: number | null,
  startYear: number,
  numYears: number,
): Promise<GeneratedLine[]> {
  if (!aircraftId || marginTierId == null) return [];
  const [tier] = await db
    .select()
    .from(marginTiersTable)
    .where(eq(marginTiersTable.id, marginTierId))
    .limit(1);
  if (!tier) return [];
  const lines: GeneratedLine[] = [];
  for (let y = 0; y < numYears; y++) {
    const year = startYear + y;
    const rate = await computeLargeProjectRate(aircraftId, year, tier.margin);
    if (!rate) continue;
    const note = `Large project: ${aircraftName ?? "aircraft"} / ${tier.label} margin`;
    lines.push({
      year,
      section: "weekly",
      label: "Aircraft Weekly Rate (all-in)",
      timeDistance: 1,
      units: 1,
      rate: rate.weeklySell,
      extension: rate.weeklySell,
      sourceNote: note,
      sortOrder: 0,
    });
    lines.push({
      year,
      section: "weekly",
      label: "Aircraft Hourly Rate (all-in)",
      timeDistance: 1,
      units: 1,
      rate: rate.hourlySell,
      extension: rate.hourlySell,
      sourceNote: note,
      sortOrder: 1,
    });
  }
  return lines;
}

// ---- Lineman rate builder ----

export interface LinemanCrewLineInput {
  classificationId: number;
  qty: number;
  hoursReg?: number;
  hoursOt?: number;
  hoursDt?: number;
}

export interface LinemanClassResult {
  classificationId: number;
  label: string;
  qty: number;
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
}

export async function computeLineman(
  localId: number,
  crew: LinemanCrewLineInput[],
  targetMargin: number,
  toolingPerHour: number,
  otOverride?: OtConfig,
  year?: number,
): Promise<LinemanComputeOutput> {
  const [local] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, localId))
    .limit(1);
  const [burden] = await db.select().from(burdenConfigTable).limit(1);
  const classMap = new Map<number, { label: string; wageFactor: number }>();
  const classes = await db.select().from(classificationsTable);
  for (const c of classes)
    classMap.set(c.id, { label: c.label, wageFactor: c.wageFactor });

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
  const margin = targetMargin > 0 && targetMargin < 1 ? targetMargin : 0.25;

  const lines: LinemanClassResult[] = [];
  let crewWeeklyCost = 0;
  let crewWeeklySell = 0;

  for (const line of crew) {
    const cls = classMap.get(line.classificationId);
    // Prefer the explicit per-role wage from the rate year; otherwise fall back
    // to the legacy base wage scaled by the classification wage factor.
    const wage =
      roleWageMap.get(line.classificationId) ??
      (local?.hourlyWage ?? 0) * (cls?.wageFactor ?? 1);
    const hoursReg = line.hoursReg ?? DEFAULT_WEEK.hoursReg;
    const hoursOt = line.hoursOt ?? DEFAULT_WEEK.hoursOt;
    const hoursDt = line.hoursDt ?? DEFAULT_WEEK.hoursDt;
    const totalHours = hoursReg + hoursOt + hoursDt;
    if (totalHours <= 0) continue;

    const regWage = wage * hoursReg;
    const otWage = wage * ot.otMult * hoursOt;
    const dtWage = wage * ot.dtMult * hoursDt;
    const grossWage = regWage + otWage + dtWage;

    // Fringes. Flat fringes are paid per hour worked; percentage funds
    // (NEAP-%, NEBF, Other-%) are calculated on gross wages (reg + OT/DT
    // premium), matching the Winco Lineman Rate Calculator. NEAP-% and Other-%
    // are stored as percentage numbers (e.g. 25, 1.1), so divide by 100.
    const flatTotal =
      ((rates?.hw ?? 0) +
        (rates?.hra ?? 0) +
        (rates?.ltd ?? 0) +
        (rates?.jatc ?? 0) +
        (rates?.otherFlat ?? 0)) *
      totalHours;
    const neapTotal =
      rates?.neapType === "flat"
        ? (rates?.neapAmount ?? 0) * totalHours
        : grossWage * ((rates?.neapAmount ?? 0) / 100);
    const nebfTotal = grossWage * NEBF_RATE;
    const otherPctTotal = grossWage * ((rates?.otherPct ?? 0) / 100);
    const fringeTotal = flatTotal + neapTotal + nebfTotal + otherPctTotal;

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
  };
}
