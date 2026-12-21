import { describe, expect, it } from "vitest";
import {
  datedPeriodCount,
  mergeLinemanIntoWeeklySections,
  mergedTableUsesExtendedRows,
  mergedWeeklySubtotal,
  sectionUsesDatedPeriodLayout,
} from "../lib/estimateTableMerge";

const weeklyItems = [
  { section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in", extension: 46364.04, weeks: 1 },
  { section: "weekly", label: "MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)", extension: 17878.32, weeks: 1 },
];
const linemanItems = [
  {
    section: "lineman",
    label: "Journeyman Lineman (Local 1245) — 2027-08-02 to 2027-08-08; effective 2026-06-01 [rate period]",
    extension: 12364.22,
    weeks: 1,
  },
];

describe("estimate table merge helpers", () => {
  it("folds lineman rows into the weekly table and adds the weekly crew amount", () => {
    const merged = mergeLinemanIntoWeeklySections(
      [
        { section: "weekly", label: "Customer Project Weekly Rate (Assumes 5-10s)", subtotal: 64242.36, items: weeklyItems },
        { section: "lineman", label: "Lineman Crew", subtotal: 12364.22, items: linemanItems },
      ],
      { excludeAircraft: false, dailyQuote: false, linemanTotal: 12364.22, yearWeeks: 1 },
    );
    expect(merged.map((s) => s.section)).toEqual(["weekly"]);
    expect(merged[0].items.map((i) => i.label)).toEqual([
      weeklyItems[0].label,
      weeklyItems[1].label,
      linemanItems[0].label,
    ]);
    expect(merged[0].subtotal).toBe(76606.58);
  });

  it("leaves lineman-only and daily quotes unmerged", () => {
    const sections = [
      { section: "weekly", label: "Weekly", subtotal: 100, items: weeklyItems },
      { section: "lineman", label: "Lineman Crew", subtotal: 50, items: linemanItems },
    ];
    expect(mergeLinemanIntoWeeklySections(sections, { excludeAircraft: true, linemanTotal: 50, yearWeeks: 1 }).map((s) => s.section)).toEqual(["weekly", "lineman"]);
    expect(mergeLinemanIntoWeeklySections(sections, { dailyQuote: true, linemanTotal: 50, yearWeeks: 1 }).map((s) => s.section)).toEqual(["weekly", "lineman"]);
  });

  it("uses a blended weekly crew amount when sequential periods share a year", () => {
    const periods = [
      { section: "lineman", label: "Crew — 2027-01-29 to 2027-01-31; effective 2027-01-01 [rate period]", extension: 100, weeks: 1 },
      { section: "lineman", label: "Crew — 2027-02-01 to 2027-02-15; effective 2027-02-01 [rate period]", extension: 120, weeks: 1.5 },
    ];
    expect(datedPeriodCount(periods)).toBe(2);
    // 1*100 + 1.5*120 = 280 over 2.5 weeks → 112 blended weekly.
    expect(mergedWeeklySubtotal(weeklyItems, periods, 280, 2.5)).toBe(64354.36);
    expect(mergedTableUsesExtendedRows({ section: "weekly", items: [...weeklyItems, ...periods] }, true)).toBe(true);
    expect(mergedTableUsesExtendedRows({ section: "weekly", items: [...weeklyItems, ...periods] }, false)).toBe(false);
    expect(sectionUsesDatedPeriodLayout({ section: "weekly", items: [...weeklyItems, ...periods] })).toBe(false);
    expect(sectionUsesDatedPeriodLayout({ section: "lineman", items: periods })).toBe(true);
  });
});
