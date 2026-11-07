// Shared weekly hour allocation; each period uses its own OT schedule unless
// the estimator explicitly overrides it. No change to the existing formulas.
export interface UnionWorkSchedule {
  wdHrs?: number; wdDays?: number; satHrs?: number; sunHrs?: number; holHrs?: number;
}
export interface UnionOvertime {
  mode: string; dailyReg: number; dailyDT: number; otMult: number; dtMult: number;
  satMult: number; sunMult: number; holMult: number;
}
export function computeUnionHourBuckets(input: UnionWorkSchedule, ot: UnionOvertime): Record<number, number> {
  const s = { wdHrs: input.wdHrs ?? 10, wdDays: input.wdDays ?? 5, satHrs: input.satHrs ?? 0, sunHrs: input.sunHrs ?? 0, holHrs: input.holHrs ?? 0 };
  const buckets: Record<number, number> = {};
  const add = (mult: number, hours: number) => { if (hours > 0) buckets[mult] = (buckets[mult] ?? 0) + hours; };
  if (ot.mode === "weekly40") {
    const pool = s.wdHrs * s.wdDays + s.satHrs;
    add(1, Math.min(pool, 40)); add(ot.otMult, Math.max(0, pool - 40));
    add(ot.sunMult, s.sunHrs); add(ot.holMult, s.holHrs);
  } else {
    const dailyDT = ot.dailyDT > 0 ? ot.dailyDT : 99;
    add(1, Math.min(s.wdHrs, ot.dailyReg) * s.wdDays);
    add(ot.otMult, Math.max(0, Math.min(s.wdHrs, dailyDT) - ot.dailyReg) * s.wdDays);
    add(ot.dtMult, Math.max(0, s.wdHrs - dailyDT) * s.wdDays);
    add(ot.satMult, s.satHrs); add(ot.sunMult, s.sunHrs); add(ot.holMult, s.holHrs);
  }
  return buckets;
}
