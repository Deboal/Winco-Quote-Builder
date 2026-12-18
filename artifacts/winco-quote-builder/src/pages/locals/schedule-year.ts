/** Calendar year of an Effective From date, or null when the date is incomplete. */
export function effectiveDateYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const year = Number(value.slice(0, 4));
  return Number.isFinite(year) && year > 1900 ? year : null;
}

/**
 * Rate Year stays aligned with Effective From until the user types a different
 * year. A new schedule (no previous date) adopts the date's year.
 */
export function rateYearAfterEffectiveChange(
  currentYear: number,
  previousEffectiveDate: string,
  nextEffectiveDate: string,
): number {
  const previousYear = effectiveDateYear(previousEffectiveDate);
  const nextYear = effectiveDateYear(nextEffectiveDate);
  const tracks =
    !previousEffectiveDate || (previousYear != null && currentYear === previousYear);
  if (tracks && nextYear != null) return nextYear;
  return currentYear;
}
