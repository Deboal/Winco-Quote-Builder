import { describe, expect, it } from "vitest";
import { dateOnly, selectUnionSchedule, unionPeriods } from "../lib/unionDates";

const rates = [
  { id: 1, effectiveDate: "2026-01-01" },
  { id: 2, effectiveDate: "2026-02-01" },
  { id: 3, effectiveDate: "2026-06-01" },
];
describe("union calendar resolution", () => {
  it.each([["2026-01-31", 1], ["2026-02-01", 2], ["2026-02-02", 2], ["2026-06-01", 3]])("resolves %s inclusively", (day, id) => {
    expect(selectUnionSchedule(rates, day).id).toBe(id);
  });
  it("uses each local's dates independently", () => {
    expect(selectUnionSchedule(rates, "2026-02-02").id).toBe(2);
    expect(selectUnionSchedule([{ id: 9, effectiveDate: "2025-01-01" }, { id: 10, effectiveDate: "2026-03-15" }], "2026-02-02").id).toBe(9);
  });
  it("keeps a midweek increase until next start; preserves fractional duration", () => {
    const periods = unionPeriods(rates, "2026-01-30", 2.5);
    expect(periods.map(p => [p.startDate, p.scheduleId, p.weeks])).toEqual([["2026-01-30", 1, 1], ["2026-02-06", 2, 1.5]]);
    expect(periods.reduce((sum, p) => sum + p.weeks, 0)).toBe(2.5);
  });
  it("applies increase on the exact week start", () => {
    expect(unionPeriods(rates, "2026-01-25", 2).map(p => p.scheduleId)).toEqual([1, 2]);
  });
  it("does not reset a cross-year week on January 1", () => {
    const periods = unionPeriods([{ id: 1, effectiveDate: "2025-01-01" }, { id: 2, effectiveDate: "2026-01-01" }], "2025-12-29", 2);
    expect(periods.map(p => [p.startDate, p.year, p.scheduleId])).toEqual([["2025-12-29", 2025, 1], ["2026-01-05", 2026, 2]]);
  });
  it.each(["2024-02-27", "2026-03-06", "2026-10-30"])("keeps seven calendar days across leap/DST boundaries %s", start => {
    const next = new Date(Date.parse(start + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
    const periods = unionPeriods([{ id: 1, effectiveDate: start }, { id: 2, effectiveDate: next }], start, 2);
    expect(periods[1].startDate).toBe(next);
  });
  it("rejects missing prior coverage, null-only schedules, and invalid dates", () => {
    expect(() => selectUnionSchedule(rates, "2025-01-01")).toThrow("No dated");
    expect(() => selectUnionSchedule([{ effectiveDate: null }], "2026-01-01")).toThrow("No dated");
    expect(() => unionPeriods(rates, "", 1)).toThrow("start date");
    expect(dateOnly("2026-02-30")).toBeNull();
    expect(dateOnly(new Date(NaN))).toBeNull();
    expect(() => unionPeriods(rates, "2026-01-01", 0)).toThrow("Quoted weeks");
  });
});
