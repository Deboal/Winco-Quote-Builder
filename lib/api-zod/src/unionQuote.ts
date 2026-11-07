/** Use the existing explicit-weeks quote mode, not date-derived whole weeks. */
export function unionQuoteDraft(customer: string, project: string, start: string, weeks: number) {
  const time = Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== start || !Number.isFinite(weeks) || weeks <= 0) throw new Error("Choose a valid anchor and positive project weeks.");
  const end = new Date(time + (Math.ceil(weeks * 7) - 1) * 86400000).toISOString().slice(0, 10);
  return {
    customer, project, pricingPath: "standard" as const,
    startDate: start, startYear: Number(start.slice(0, 4)),
    numYears: Number(end.slice(0, 4)) - Number(start.slice(0, 4)) + 1,
    weeksOnProject: weeks,
    // Deliberately no endDate: paired dates invoke whole-week derivation.
    dateRange: `${start} – ${end} (estimated)`,
    duration: `${weeks} weeks`,
  };
}
