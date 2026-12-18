import { describe, expect, it } from "vitest";
import { rateYearAfterEffectiveChange } from "./schedule-year";

describe("rate year follows Effective From until edited", () => {
  it("sets a new schedule's rate year from the first Effective From date", () => {
    expect(rateYearAfterEffectiveChange(2027, "", "2027-02-01")).toBe(2027);
    expect(rateYearAfterEffectiveChange(2027, "", "2028-02-01")).toBe(2028);
  });

  it("bumps the rate year when the date moves and the year still matches the old date", () => {
    expect(rateYearAfterEffectiveChange(2026, "2026-03-01", "2027-02-01")).toBe(2027);
  });

  it("keeps a rate year the user typed after it no longer matches the previous date", () => {
    expect(rateYearAfterEffectiveChange(2026, "2027-02-01", "2027-06-01")).toBe(2026);
  });
});
