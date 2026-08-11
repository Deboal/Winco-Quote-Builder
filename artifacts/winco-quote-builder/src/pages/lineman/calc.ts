import type {
  OtConfig,
  Local,
  BurdenConfig,
} from "@workspace/api-client-react";

export type PriceMode = "margin" | "markup";

export type OtMode = "daily" | "weekly40";

export type OtConfigResolved = Required<OtConfig>;

export interface OtPreset {
  key: string;
  label: string;
  mode: OtMode;
  dailyReg: number;
  otMult: number;
  dailyDT: number;
  dtMult: number;
  satMult: number;
  sunMult: number;
  holMult: number;
}

/** Suggested OT rulesets. Verify against the governing CBA before bidding. */
export const OT_PRESETS: OtPreset[] = [
  {
    key: "d8_15_16_2",
    label: "1.5× after 8 / 2× after 16 · Sat 1.5× · Sun/Hol 2× (Winco default)",
    mode: "daily",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 16,
    dtMult: 2.0,
    satMult: 1.5,
    sunMult: 2.0,
    holMult: 2.0,
  },
  {
    key: "d8_15_12_2",
    label: "1.5× after 8 / 2× after 12 · Sat 1.5× · Sun/Hol 2×",
    mode: "daily",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 12,
    dtMult: 2.0,
    satMult: 1.5,
    sunMult: 2.0,
    holMult: 2.0,
  },
  {
    key: "outside_dt8",
    label: "Outside Line — 2× after 8 · Sat/Sun/Hol 2×",
    mode: "daily",
    dailyReg: 8,
    otMult: 2.0,
    dailyDT: 8,
    dtMult: 2.0,
    satMult: 2.0,
    sunMult: 2.0,
    holMult: 2.0,
  },
  {
    key: "d8_15_sat2",
    label: "1.5× after 8 · Sat/Sun/Hol 2×",
    mode: "daily",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 99,
    dtMult: 2.0,
    satMult: 2.0,
    sunMult: 2.0,
    holMult: 2.0,
  },
  {
    key: "weekly40",
    label: "Weekly 40 (FLSA / non-union) · 1.5× >40 · Sun/Hol 2×",
    mode: "weekly40",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 12,
    dtMult: 2.0,
    satMult: 1.0,
    sunMult: 2.0,
    holMult: 2.0,
  },
];

export const DEFAULT_OT: OtPreset = OT_PRESETS[0];

export interface Schedule {
  wdHrs: number;
  wdDays: number;
  satHrs: number;
  sunHrs: number;
  holHrs: number;
  weeks: number;
}

export const DEFAULT_SCHEDULE: Schedule = {
  wdHrs: 10,
  wdDays: 5,
  satHrs: 0,
  sunHrs: 0,
  holHrs: 0,
  weeks: 1,
};

/** Total scheduled hours per person per week for a schedule (or snapshot). */
export function scheduleWeeklyHours(s: {
  wdHrs?: number | null;
  wdDays?: number | null;
  satHrs?: number | null;
  sunHrs?: number | null;
  holHrs?: number | null;
}): number {
  return (
    (s.wdHrs ?? 0) * (s.wdDays ?? 0) +
    (s.satHrs ?? 0) +
    (s.sunHrs ?? 0) +
    (s.holHrs ?? 0)
  );
}

/**
 * A schedule totaling ≤ 1 hr/person/week is treated as degenerate — almost
 * certainly a data-entry accident (e.g. 1 hr × 1 day) rather than a real
 * schedule, and it makes weekly cost collapse to ~cost/hr.
 */
export function isDegenerateSchedule(s: Parameters<typeof scheduleWeeklyHours>[0]): boolean {
  return scheduleWeeklyHours(s) <= 1;
}

/**
 * Seed the crew builder's schedule from the quote's own Days/Week and
 * Hours/Day settings so the crew math agrees with the quote (e.g. "Assumes
 * 6-10s" → 6 days × 10 hrs = 60 hrs/person/week). Days beyond 5 spill into
 * Saturday (6th day) and Sunday (7th day); missing/invalid settings fall back
 * to the standard default schedule.
 */
export function scheduleFromQuoteSettings(
  hoursPerDay?: number | null,
  daysPerWeek?: number | null,
): Schedule {
  const hrs =
    hoursPerDay != null && hoursPerDay > 0 ? hoursPerDay : DEFAULT_SCHEDULE.wdHrs;
  const days =
    daysPerWeek != null && daysPerWeek > 0
      ? Math.min(7, daysPerWeek)
      : DEFAULT_SCHEDULE.wdDays;
  return {
    ...DEFAULT_SCHEDULE,
    wdHrs: hrs,
    wdDays: Math.min(5, days),
    satHrs: days >= 6 ? hrs : 0,
    sunHrs: days >= 7 ? hrs : 0,
  };
}

/** Full OtConfig with required fields, defaulting from the Winco preset. */
export function resolveOt(ot?: OtConfig | null): Required<OtConfig> {
  return {
    mode: ot?.mode ?? DEFAULT_OT.mode,
    dailyReg: ot?.dailyReg ?? DEFAULT_OT.dailyReg,
    otMult: ot?.otMult ?? DEFAULT_OT.otMult,
    dailyDT: ot?.dailyDT ?? DEFAULT_OT.dailyDT,
    dtMult: ot?.dtMult ?? DEFAULT_OT.dtMult,
    satMult: ot?.satMult ?? DEFAULT_OT.satMult,
    sunMult: ot?.sunMult ?? DEFAULT_OT.sunMult,
    holMult: ot?.holMult ?? DEFAULT_OT.holMult,
  };
}

export function otFromPreset(p: OtPreset): Required<OtConfig> {
  return {
    mode: p.mode,
    dailyReg: p.dailyReg,
    otMult: p.otMult,
    dailyDT: p.dailyDT,
    dtMult: p.dtMult,
    satMult: p.satMult,
    sunMult: p.sunMult,
    holMult: p.holMult,
  };
}

/** Find the preset key matching the given OT config, or "custom". */
export function matchPreset(ot: Required<OtConfig>): string {
  for (const p of OT_PRESETS) {
    if (
      p.mode === ot.mode &&
      p.dailyReg === ot.dailyReg &&
      p.otMult === ot.otMult &&
      p.dailyDT === ot.dailyDT &&
      p.dtMult === ot.dtMult &&
      p.satMult === ot.satMult &&
      p.sunMult === ot.sunMult &&
      p.holMult === ot.holMult
    ) {
      return p.key;
    }
  }
  return "custom";
}

export function otSummary(ot: Required<OtConfig>): string {
  if (ot.mode === "weekly40") {
    return `Weekly 40 (FLSA) · ${ot.otMult}× over 40 · Sun ${ot.sunMult}× · Hol ${ot.holMult}×`;
  }
  const dt =
    ot.dailyDT >= 24 || ot.dailyDT >= 99 || ot.dailyDT <= ot.dailyReg
      ? ""
      : ` / ${ot.dtMult}× after ${ot.dailyDT}h`;
  return `${ot.otMult}× after ${ot.dailyReg}h${dt} · Sat ${ot.satMult}× · Sun ${ot.sunMult}× · Hol ${ot.holMult}× (daily)`;
}

/** Hours grouped by pay multiplier, e.g. { 1: 40, 1.5: 10, 2: 8 }. */
export function computeBuckets(
  schedule: Schedule,
  ot: Required<OtConfig>,
): Record<number, number> {
  const b: Record<number, number> = {};
  const add = (m: number, h: number) => {
    if (h > 0) b[m] = (b[m] || 0) + h;
  };

  if (ot.mode === "weekly40") {
    const pool = schedule.wdHrs * schedule.wdDays + schedule.satHrs;
    add(1.0, Math.min(pool, 40));
    add(ot.otMult, Math.max(0, pool - 40));
    add(ot.sunMult, schedule.sunHrs);
    add(ot.holMult, schedule.holHrs);
  } else {
    const dailyDT = ot.dailyDT > 0 ? ot.dailyDT : 99;
    const reg = Math.min(schedule.wdHrs, ot.dailyReg);
    const otH = Math.max(0, Math.min(schedule.wdHrs, dailyDT) - ot.dailyReg);
    const dt = Math.max(0, schedule.wdHrs - dailyDT);
    add(1.0, reg * schedule.wdDays);
    add(ot.otMult, otH * schedule.wdDays);
    add(ot.dtMult, dt * schedule.wdDays);
    add(ot.satMult, schedule.satHrs);
    add(ot.sunMult, schedule.sunHrs);
    add(ot.holMult, schedule.holHrs);
  }
  return b;
}

export function bucketTotalHours(buckets: Record<number, number>): number {
  return Object.values(buckets).reduce((s, h) => s + h, 0);
}

export function multLabel(m: number): string {
  if (m === 1) return "Straight (1.0×)";
  if (m === 1.5) return "Overtime (1.5×)";
  if (m === 2) return "Double (2.0×)";
  return `Premium (${m}×)`;
}

export interface PremiumHours {
  multiplier: number;
  hours: number;
}

export interface CrewHours {
  hoursReg: number;
  premiums: PremiumHours[];
}

/**
 * Map the multiplier-keyed buckets onto the compute endpoint's crew model.
 * Straight-time (1×) hours go to hoursReg; every other bucket is sent as a
 * premium carrying its exact multiplier, so the engine prices arbitrary
 * Saturday/Sunday/Holiday premiums exactly instead of folding them into ot/dt.
 */
export function bucketsToCrewHours(
  buckets: Record<number, number>,
): CrewHours {
  let hoursReg = 0;
  const premiums: PremiumHours[] = [];
  for (const [key, hrs] of Object.entries(buckets)) {
    if (hrs <= 0) continue;
    const m = Number(key);
    if (m === 1) hoursReg += hrs;
    else premiums.push({ multiplier: m, hours: hrs });
  }
  return { hoursReg, premiums };
}

/** Convert a price input (margin % or markup %) to a margin fraction. */
export function marginFraction(priceVal: number, mode: PriceMode): number {
  const v = Math.min(Math.max(priceVal, 0), 99.9) / 100;
  return mode === "margin" ? v : v / (1 + v);
}

export function priceBasisTag(priceVal: number, mode: PriceMode): string {
  return mode === "margin"
    ? `${priceVal.toFixed(1)}% mgn`
    : `${priceVal.toFixed(1)}% mkup`;
}

export interface CostBreakdown {
  baseWage: number;
  blendedPerHr: number;
  fringesPerHr: number;
  burdenPerHr: number;
  totalHours: number;
}

/**
 * Per-hour fringe & burden breakdown for display, mirroring the server pricing
 * engine (gross-wage basis for percentage funds — UIND/JATC/NEBF — and the
 * per-record toggle for AMF/UHEALTH/NEAP/UOSHE, WC on the configured basis).
 * Sums to the engine's cost/hr so the table is consistent.
 */
export function costBreakdown(
  local: Local,
  burden: BurdenConfig,
  baseWage: number,
  buckets: Record<number, number>,
): CostBreakdown {
  const totalHours = bucketTotalHours(buckets);
  if (totalHours <= 0) {
    return {
      baseWage,
      blendedPerHr: 0,
      fringesPerHr: 0,
      burdenPerHr: 0,
      totalHours: 0,
    };
  }

  let grossWage = 0;
  for (const [key, hrs] of Object.entries(buckets)) {
    grossWage += hrs * baseWage * Number(key);
  }
  const blendedPerHr = grossWage / totalHours;

  const fixedDollarTotal =
    ((local.hra ?? 0) +
      (local.lineco ?? 0) +
      (local.ullmcc ?? 0) +
      (local.nlmcc ?? 0)) *
    totalHours;
  const toggleFringe = (type: string | undefined, amount: number | undefined) =>
    type === "pct"
      ? grossWage * ((amount ?? 0) / 100)
      : (amount ?? 0) * totalHours;
  const toggleTotal =
    toggleFringe(local.amfType, local.amfAmount) +
    toggleFringe(local.uhealthType, local.uhealthAmount) +
    toggleFringe(local.neapType, local.neapAmount) +
    toggleFringe(local.uosheType, local.uosheAmount);
  const fixedPercentTotal =
    grossWage *
    (((local.uind ?? 0) + (local.jatc ?? 0) + (local.nebf ?? 0)) / 100);
  const fringesPerHr =
    (fixedDollarTotal + toggleTotal + fixedPercentTotal) / totalHours;

  const straightTimeWages = baseWage * totalHours;
  const ss = burden.ficaSs * grossWage;
  const med = burden.ficaMed * grossWage;
  const futa = burden.futaEffective * grossWage;
  const suta = burden.sutaEffective * grossWage;
  const wcBase =
    burden.wcBasis === "straight_time" ? straightTimeWages : grossWage;
  const wc = burden.wcRate * wcBase;
  const gl = burden.glPct * grossWage;
  const otherB = burden.otherPct * grossWage;
  const burdenPerHr =
    (ss + med + futa + suta + wc + gl + otherB) / totalHours;

  return { baseWage, blendedPerHr, fringesPerHr, burdenPerHr, totalHours };
}
