import { describe, expect, it } from "vitest";
import { splitWeeksByYear } from "../lib/pricing";
import {
  addCalendarYears,
  linemanSellEscalation,
  linemanYearSlices,
  normalizeEscalationPct,
  roundFactor,
  scheduleCoverageYear,
} from "../lib/linemanYears";

describe("lineman year placement", () => {
  it("moves a leap-day anchor to Feb 28, and back to Feb 29 on the next leap year", () => {
    expect(addCalendarYears("2024-02-29", 1)).toBe("2025-02-28");
    expect(addCalendarYears("2024-02-29", 4)).toBe("2028-02-29");
    expect(addCalendarYears("2027-08-02", 1)).toBe("2028-08-02");
  });

  it("splits a weeks-only multi-year quote the same way aircraft does, one anchor per year", () => {
    const placed = linemanYearSlices({ startYear: 2027, numYears: 2 }, "2027-08-02", 2);
    expect(placed.mode).toBe("quote-years");
    expect(placed.slices).toEqual([
      { year: 2027, weeks: 1, workweekStart: "2027-08-02" },
      { year: 2028, weeks: 1, workweekStart: "2028-08-02" },
    ]);
    const aircraft = splitWeeksByYear(null, null, 2027, 2, 2);
    expect(placed.slices.map(s => [s.year, s.weeks])).toEqual([...aircraft.entries()]);
  });

  it("splits three quote years and keeps each anchor on that year's calendar date", () => {
    const placed = linemanYearSlices({ startYear: 2027, numYears: 3 }, "2027-08-02", 3);
    expect(placed.slices).toEqual([
      { year: 2027, weeks: 1, workweekStart: "2027-08-02" },
      { year: 2028, weeks: 1, workweekStart: "2028-08-02" },
      { year: 2029, weeks: 1, workweekStart: "2029-08-02" },
    ]);
  });

  it("matches the aircraft remainder when weeks do not divide evenly", () => {
    const placed = linemanYearSlices({ startYear: 2027, numYears: 3 }, "2027-08-02", 5);
    const aircraft = splitWeeksByYear(null, null, 2027, 3, 5);
    expect(placed.slices.map(s => [s.year, s.weeks])).toEqual([...aircraft.entries()]);
    expect(placed.slices.map(s => s.workweekStart)).toEqual(["2027-08-02", "2028-08-02", "2029-08-02"]);
  });

  it("keeps a start date without an end date on the weeks-only split", () => {
    const placed = linemanYearSlices(
      { startYear: 2027, numYears: 2, startDate: "2027-08-02", endDate: null },
      "2027-08-02",
      2,
    );
    expect(placed.mode).toBe("quote-years");
    expect(placed.slices).toHaveLength(2);
  });

  it("keeps explicit project dates on one consecutive span", () => {
    const placed = linemanYearSlices(
      { startYear: 2027, numYears: 2, startDate: "2027-12-18", endDate: "2028-01-15" },
      "2027-12-18",
      4,
    );
    expect(placed.mode).toBe("consecutive");
    expect(placed.slices).toEqual([
      { year: 2027, weeks: 4, workweekStart: "2027-12-18" },
    ]);
  });

  it("keeps a single-year quote consecutive even when the anchor is in December", () => {
    const placed = linemanYearSlices({ startYear: 2027, numYears: 1 }, "2027-12-18", 3);
    expect(placed.mode).toBe("consecutive");
    expect(placed.slices).toEqual([
      { year: 2027, weeks: 3, workweekStart: "2027-12-18" },
    ]);
  });
});

describe("schedule coverage year", () => {
  it("treats an Effective From year later than the labeled rate year as covering that later year", () => {
    expect(scheduleCoverageYear(2026, "2027-02-01")).toBe(2027);
    expect(scheduleCoverageYear(2026, "2026-03-01")).toBe(2026);
    expect(scheduleCoverageYear(2028, "2028-02-01")).toBe(2028);
    expect(scheduleCoverageYear(null, "2027-02-01")).toBe(2027);
    expect(scheduleCoverageYear(2026, null)).toBe(2026);
  });

  it("does not escalate a quote year that the effective date already covers", () => {
    expect(linemanSellEscalation({
      quoteYear: 2027,
      firstQuoteYear: 2026,
      scheduleYear: scheduleCoverageYear(2026, "2027-02-01"),
      escalationPct: 8,
      numYears: 2,
    })).toEqual({ carriedForward: false, escalationYears: 0, escalationFactor: 1 });
    expect(linemanSellEscalation({
      quoteYear: 2028,
      firstQuoteYear: 2026,
      scheduleYear: scheduleCoverageYear(2026, "2027-02-01"),
      escalationPct: 8,
      numYears: 3,
    })).toEqual({ carriedForward: true, escalationYears: 1, escalationFactor: 1.08 });
  });
});

describe("lineman sell escalation", () => {
  it("defaults to 8% and keeps an explicit 0%", () => {
    expect(normalizeEscalationPct(undefined)).toBe(8);
    expect(normalizeEscalationPct(null)).toBe(8);
    expect(normalizeEscalationPct(0)).toBe(0);
    expect(normalizeEscalationPct(5)).toBe(5);
    expect(normalizeEscalationPct(150)).toBe(100);
    expect(normalizeEscalationPct(-4)).toBe(0);
  });

  it("does not escalate the first quote year or a year with its own published schedule", () => {
    expect(linemanSellEscalation({
      quoteYear: 2027, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 8, numYears: 2,
    })).toMatchObject({ carriedForward: false, escalationYears: 0, escalationFactor: 1 });
    expect(linemanSellEscalation({
      quoteYear: 2028, firstQuoteYear: 2027, scheduleYear: 2028, escalationPct: 8, numYears: 3,
    })).toMatchObject({ carriedForward: false, escalationFactor: 1 });
  });

  it("compounds 8%, 5%, and a flat 0% off the later of year 1 and the schedule year", () => {
    expect(linemanSellEscalation({
      quoteYear: 2028, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 8, numYears: 2,
    })).toEqual({ carriedForward: true, escalationYears: 1, escalationFactor: 1.08 });
    expect(linemanSellEscalation({
      quoteYear: 2029, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 8, numYears: 3,
    })).toEqual({ carriedForward: true, escalationYears: 2, escalationFactor: roundFactor(1.08 ** 2) });
    expect(linemanSellEscalation({
      quoteYear: 2028, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 5, numYears: 2,
    })).toEqual({ carriedForward: true, escalationYears: 1, escalationFactor: 1.05 });
    expect(linemanSellEscalation({
      quoteYear: 2028, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 0, numYears: 2,
    })).toEqual({ carriedForward: true, escalationYears: 1, escalationFactor: 1 });
  });

  it("steps one year off a published intermediate schedule", () => {
    expect(linemanSellEscalation({
      quoteYear: 2029, firstQuoteYear: 2027, scheduleYear: 2028, escalationPct: 8, numYears: 3,
    })).toEqual({ carriedForward: true, escalationYears: 1, escalationFactor: 1.08 });
  });

  it("leaves a single-year quote flat even when weeks would fall in the next calendar year", () => {
    expect(linemanSellEscalation({
      quoteYear: 2028, firstQuoteYear: 2027, scheduleYear: 2026, escalationPct: 8, numYears: 1,
    })).toMatchObject({ carriedForward: false, escalationFactor: 1 });
  });
});
