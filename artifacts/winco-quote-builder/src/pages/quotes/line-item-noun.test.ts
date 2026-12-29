import { describe, expect, it } from "vitest";
import { defaultUnitsForLabel, displayLineNoun, inferLineNounFromLabel } from "./line-item-noun";

describe("line item multiplier nouns", () => {
  it("infers Lineman for Lineman Travel Wages even when the hour unit would default to Aircraft", () => {
    expect(inferLineNounFromLabel("Lineman Travel Wages")).toBe("Lineman");
    expect(displayLineNoun({ label: "Lineman Travel Wages", unit: "hr", noun: null })).toBe("Lineman");
  });

  it("keeps an explicit override", () => {
    expect(displayLineNoun({ label: "Lineman Travel Wages", unit: "hr", noun: "Crew" })).toBe("Crew");
  });

  it("infers Crew for Per Diem / Lodging and Truck for truck lines", () => {
    expect(displayLineNoun({ label: "Per Diem / Lodging", unit: "hr", noun: null })).toBe("Crew");
    expect(displayLineNoun({ label: "Truck Mob/Demob", unit: "mi", noun: null })).toBe("Truck");
  });

  it("defaults lineman line units to the quote lineman count", () => {
    expect(defaultUnitsForLabel("Lineman Travel Wages", { linemanCount: 4, crewSize: 6, truckCount: 3 })).toBe(4);
    expect(defaultUnitsForLabel("Custom charge", { linemanCount: 4 })).toBe(1);
  });
});
