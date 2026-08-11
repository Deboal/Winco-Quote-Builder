/**
 * Schedule seeding from quote settings + degenerate-schedule detection.
 *
 * Covers the crew-builder fix for "weekly cost equals cost/hr": the embedded
 * builder must seed its schedule from the quote's Days/Week × Hours/Day
 * settings, and a saved snapshot totaling ≤ 1 hr/week must be treated as
 * degenerate (fall back to the quote schedule) rather than perpetuated.
 */

import { describe, it, expect } from "vitest";
import {
  DEFAULT_SCHEDULE,
  scheduleFromQuoteSettings,
  scheduleWeeklyHours,
  isDegenerateSchedule,
} from "./calc";

describe("scheduleFromQuoteSettings", () => {
  it("seeds an 'Assumes 6-10s' quote at 60 hrs/person/week (5 weekdays + Saturday)", () => {
    const s = scheduleFromQuoteSettings(10, 6);
    expect(s.wdHrs).toBe(10);
    expect(s.wdDays).toBe(5);
    expect(s.satHrs).toBe(10);
    expect(s.sunHrs).toBe(0);
    expect(scheduleWeeklyHours(s)).toBe(60);
  });

  it("seeds a 7-12s quote across Saturday and Sunday (84 hrs)", () => {
    const s = scheduleFromQuoteSettings(12, 7);
    expect(s.wdHrs).toBe(12);
    expect(s.wdDays).toBe(5);
    expect(s.satHrs).toBe(12);
    expect(s.sunHrs).toBe(12);
    expect(scheduleWeeklyHours(s)).toBe(84);
  });

  it("seeds a 5-8s quote with no weekend hours (40 hrs)", () => {
    const s = scheduleFromQuoteSettings(8, 5);
    expect(s).toMatchObject({ wdHrs: 8, wdDays: 5, satHrs: 0, sunHrs: 0 });
    expect(scheduleWeeklyHours(s)).toBe(40);
  });

  it("falls back to the default schedule when quote settings are missing or invalid", () => {
    expect(scheduleFromQuoteSettings(null, null)).toMatchObject({
      wdHrs: DEFAULT_SCHEDULE.wdHrs,
      wdDays: DEFAULT_SCHEDULE.wdDays,
    });
    expect(scheduleFromQuoteSettings(0, -1)).toMatchObject({
      wdHrs: DEFAULT_SCHEDULE.wdHrs,
      wdDays: DEFAULT_SCHEDULE.wdDays,
    });
    // Missing hours but valid days: default hours, quote days.
    const s = scheduleFromQuoteSettings(undefined, 6);
    expect(s.wdHrs).toBe(DEFAULT_SCHEDULE.wdHrs);
    expect(s.satHrs).toBe(DEFAULT_SCHEDULE.wdHrs);
  });

  it("clamps days/week above 7", () => {
    const s = scheduleFromQuoteSettings(10, 9);
    expect(scheduleWeeklyHours(s)).toBe(70);
  });
});

describe("isDegenerateSchedule", () => {
  it("flags the 1 hr × 1 day schedule that caused weekly cost ≈ cost/hr", () => {
    expect(
      isDegenerateSchedule({ wdHrs: 1, wdDays: 1, satHrs: 0, sunHrs: 0, holHrs: 0 }),
    ).toBe(true);
  });

  it("flags an all-zero or null-filled snapshot", () => {
    expect(isDegenerateSchedule({})).toBe(true);
    expect(isDegenerateSchedule({ wdHrs: 0, wdDays: 5 })).toBe(true);
  });

  it("does not flag real schedules", () => {
    expect(isDegenerateSchedule(DEFAULT_SCHEDULE)).toBe(false);
    expect(isDegenerateSchedule({ wdHrs: 2, wdDays: 1 })).toBe(false);
    expect(isDegenerateSchedule(scheduleFromQuoteSettings(10, 6))).toBe(false);
  });
});
