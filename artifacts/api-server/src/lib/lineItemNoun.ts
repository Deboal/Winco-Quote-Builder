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
