# Setting union wage transition dates

1. Sign in as an Administrator or Estimator.
2. Open **Administration → Union Locals**, then edit the local.
3. In **Rate Schedules**, expand the existing schedule or choose **Add Schedule**.
4. Set **Effective From** to the actual contract date (for example, February 1). Enter the approved role wages and check fringe benefits, overtime settings, source and verification notes.
5. Save that schedule. Repeat for each increase. A local may have multiple schedules in one year, but cannot have two schedules on the same date.
6. Reopen the local to confirm the dates and wages.

Adding a schedule does not copy the previous schedule's benefits or wages. Verify every applicable field before using it. An older schedule without an effective date must have its date confirmed; the app does not assume January 1.

## Applying wages to a quote

1. Open the quote's **Crew** tab and choose the local and crew.
2. Check **Workweek anchor (first work week)**. New quote crews default to the project start date; it can be changed. The standalone **Lineman Rates** page requires an explicit date.
3. Review **Rate Periods**. It shows dates, the applicable schedule, weeks, per-person weekly price and the extended crew price.
4. Choose **Add Crew to Quote** to apply the calculation. Reapplying replaces that local's previous crew; it does not add a duplicate.
5. Reopen the quote and review its preview, then produce/download PDF or Excel.

**Week-start rule:** If a workweek starts January 29 and wages increase February 1, that whole workweek keeps the January 29 rate. The next workweek, starting February 5, gets the increased rate. There is no midweek overtime reset. A final fractional week uses the schedule effective at its start.

A week spanning December 31 remains in its starting-year labor period. Aircraft and other resource allocations are unchanged.

When no overtime override is selected, each period uses its effective schedule's overtime settings as well as its wages and fringes. An explicit estimator override applies consistently to every period in both live preview and the saved quote.

Creating a new quote from the standalone builder uses its exact project-week quantity, including fractional weeks. The save dialog's dates are reference dates; change the anchor or weeks in the builder before saving. The new quote uses explicit weeks rather than paired start/end dates, because the existing general quote date mode rounds duration to whole weeks.

## Saved quotes and validation

- Editing or deleting a union schedule does not update saved crew prices or historical documents.
- To apply new wages to a draft, review and explicitly reapply the crew.
- Confirmed quotes cannot have union crew pricing reapplied or removed; duplicate the quote to revise it.
- Download/email document refresh uses saved prices only, not today's union rates.
- Missing date coverage or missing/zero role wages blocks the calculation with an actionable message. Add the correct earlier schedule rather than using a future wage.
- Existing per-classification pricing overrides and per diem still do not transfer through the crew-save action; the rate-period table shows the authoritative amounts that will be saved.
