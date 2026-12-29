// Resolve the multiplier noun shown after "× N" on a line item.
// Stored noun always wins so an estimator override is preserved. When noun is
// missing, infer from the label so hour-priced lineman/crew lines do not fall
// back to the unit default "Aircraft".
export function inferLineNounFromLabel(label?: string | null): string | undefined {
  const text = (label ?? "").toLowerCase();
  if (/\blinem[ae]n\b/.test(text)) return "Lineman";
  if (/\bper[\s-]?diem\b/.test(text) || /\bcrew\b/.test(text)) return "Crew";
  if (/\btruck\b/.test(text)) return "Truck";
  if (/\btrailer\b/.test(text)) return "Trailer";
  return undefined;
}

export function resolveLineNoun(
  it: { label?: string | null; noun?: string | null },
  unitDefaultNoun?: string,
): string | undefined {
  const stored = it.noun?.trim();
  if (stored) return stored;
  return inferLineNounFromLabel(it.label) ?? unitDefaultNoun;
}

const UNIT_DEFAULT_NOUN: Record<string, string> = {
  hr: "Aircraft",
  mi: "Truck",
  day_per_crew: "Crew",
  day_per_lineman: "Lineman",
  week_per_lineman: "Lineman",
};

export function displayLineNoun(it: { label?: string | null; unit?: string | null; noun?: string | null }): string {
  return resolveLineNoun(it, it.unit ? UNIT_DEFAULT_NOUN[it.unit] : undefined) ?? "";
}

export function defaultUnitsForLabel(
  label: string,
  counts: { linemanCount?: number | null; crewSize?: number | null; truckCount?: number | null },
): number {
  const noun = inferLineNounFromLabel(label);
  if (noun === "Lineman") return counts.linemanCount && counts.linemanCount > 0 ? counts.linemanCount : 1;
  if (noun === "Crew") return counts.crewSize && counts.crewSize > 0 ? counts.crewSize : 1;
  if (noun === "Truck") return counts.truckCount && counts.truckCount > 0 ? counts.truckCount : 1;
  return 1;
}
