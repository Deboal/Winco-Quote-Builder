import { describe, expect, it } from "vitest";
import { DAILY_WORKBOOK_RATES, missingDailyValues, STANDARD_SCHEDULE_NAME } from "../lib/dailyRates";

describe("daily workbook rate migration data", () => {
  const ids = { ac_blended_hourly: 11, lineman_day: 12, trailer_day: 13 };

  it("retains cached workbook precision across 2026–2035, using trailer column J", () => {
    expect(STANDARD_SCHEDULE_NAME).toBe("Winco Standard 2026-2035 v1");
    expect(DAILY_WORKBOOK_RATES.map((row) => row.year)).toEqual(
      Array.from({ length: 10 }, (_, i) => 2026 + i),
    );
    expect(DAILY_WORKBOOK_RATES[0]).toEqual({
      year: 2026, ac_blended_hourly: 3797.7777777777778, lineman_day: 2304, trailer_day: 300,
    });
    expect(DAILY_WORKBOOK_RATES[5].trailer_day).toBe(382.88446874999994);
    expect(DAILY_WORKBOOK_RATES[9].lineman_day).toBe(3889.3149079312511);
    expect(missingDailyValues(ids, []).find((v) => v.scheduleItemId === 11 && v.year === 2026)?.rate)
      .toBe(3797.7777777777778);
    expect(missingDailyValues(ids, [])).toHaveLength(30);
  });

  it("only adds missing cells, never replaces even a zero or edited trailer rate", () => {
    const existing = [
      { scheduleItemId: 11, year: 2026, rate: 0 },
      { scheduleItemId: 13, year: 2026, rate: 299.75 },
      { scheduleItemId: 13, year: 2035, rate: 465.4 },
      { scheduleItemId: 999, year: 2026, rate: 12 },
    ];
    const additions = missingDailyValues(ids, existing);
    expect(additions).toHaveLength(27);
    expect(additions.some((v) => v.scheduleItemId === 11 && v.year === 2026)).toBe(false);
    expect(additions.some((v) => v.scheduleItemId === 13 && v.year === 2026)).toBe(false);
    expect(additions.some((v) => v.scheduleItemId === 13 && v.year === 2035)).toBe(false);
    expect(additions.some((v) => v.scheduleItemId === 999)).toBe(false);
    expect(missingDailyValues(ids, [...existing, ...additions])).toEqual([]);
  });

  it("does not add workbook cells to a missing item or an unrelated schedule", () => {
    expect(missingDailyValues({}, [])).toEqual([]);
    expect(missingDailyValues({ lineman_day: 21 }, [])).toHaveLength(10);
  });
});