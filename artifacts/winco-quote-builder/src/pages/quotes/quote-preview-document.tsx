import type { Quote, QuoteAircraft, QuotePreview } from "@workspace/api-client-react";
import { formatCurrency } from "@/lib/utils";
import { resolveLineNoun } from "./line-item-noun";

const round2 = (n: number) => Math.round(n * 100) / 100;

const UNIT_DISPLAY: Record<string, { word: string; plural: string; noun?: string; nounPlural?: string }> = {
  hr:              { word: "hour",  plural: "hours",  noun: "Aircraft", nounPlural: "Aircraft" },
  mi:              { word: "mile",  plural: "miles",  noun: "Truck",    nounPlural: "Trucks" },
  day:             { word: "day",   plural: "days" },
  day_per_crew:    { word: "day",   plural: "days",   noun: "Crew",     nounPlural: "Crew" },
  day_per_lineman: { word: "day", plural: "days", noun: "Lineman", nounPlural: "Linemen" },
  week:            { word: "week",  plural: "weeks" },
  week_per_lineman:{ word: "week",  plural: "weeks",  noun: "Lineman",  nounPlural: "Linemen" },
  each:            { word: "ea",    plural: "ea" },
  lump:            { word: "",      plural: "" },
};

const NOUN_PLURALS: Record<string, string> = {
  Aircraft: "Aircraft",
  Truck: "Trucks",
  Crew: "Crew",
  Lineman: "Linemen",
};

function pluralizeNoun(noun: string, n: number): string {
  if (n === 1) return noun;
  return NOUN_PLURALS[noun] ?? (noun.toLowerCase().endsWith("s") ? noun : `${noun}s`);
}

function fmtNum(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtCount(n: number): string {
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const RATE_PERIOD_TOKEN = "[rate period]";

/** Dated union-wage period line written by the backend (timeDistance=1, weeks=periodWeeks). */
function isRatePeriodItem(it: { label: string }): boolean {
  return it.label.includes(RATE_PERIOD_TOKEN);
}

function stripRatePeriodToken(label: string): string {
  return label.replace(RATE_PERIOD_TOKEN, "").replace(/\s{2,}/g, " ").trim();
}

function periodWeeks(it: { weeks?: number | null }): number {
  return it.weeks != null && it.weeks > 0 ? it.weeks : 1;
}

function sectionHasRatePeriods(sec: { items: { label: string }[] }): boolean {
  return sec.items.some(isRatePeriodItem);
}

function isLinemanItem(it: { section?: string; label: string }): boolean {
  return it.section === "lineman" || isRatePeriodItem(it);
}

function isMergedWeeklySection(sec: { section: string; items: { section?: string; label: string }[] }): boolean {
  return sec.section === "weekly" && sec.items.some(isLinemanItem);
}

/** Unmerged dated lineman tables keep the sequential-period layout. */
function sectionUsesDatedPeriodLayout(sec: { section: string; items: { section?: string; label: string }[] }): boolean {
  return !isMergedWeeklySection(sec) && sectionHasRatePeriods(sec);
}

function ratePeriodKey(label: string): string {
  const stripped = stripRatePeriodToken(label);
  const dated = /—\s*(.+)$/.exec(stripped);
  return dated?.[1]?.trim() || stripped;
}

function datedPeriodCount(items: { label: string }[]): number {
  return new Set(items.filter(isRatePeriodItem).map((it) => ratePeriodKey(it.label))).size;
}

function mergedTableUsesExtendedRows(
  sec: { section: string; items: { section?: string; label: string }[] },
  showProjectTotal: boolean,
): boolean {
  return isMergedWeeklySection(sec) && showProjectTotal && datedPeriodCount(sec.items) > 1;
}

function mergedExtendedTotal(weeklyTotal: number, linemanTotal: number): number {
  return round2(weeklyTotal + linemanTotal);
}

/**
 * Subtotal for a section containing dated lineman periods, matching the
 * backend: every line (dated or legacy) is extension x its own weeks.
 */
function datedSectionSubtotal(
  sec: { items: { extension: number; weeks?: number | null }[] },
): number {
  return sec.items.reduce((s, it) => s + it.extension * periodWeeks(it), 0);
}

function fmtTimeDistance(it: { label?: string | null; timeDistance?: number | null; units: number; unit?: string | null; noun?: string | null }): string {
  const td = it.timeDistance ?? 0;
  const unit = it.unit;
  const d = unit ? UNIT_DISPLAY[unit] : undefined;
  if (!d || !d.word) {
    return `${fmtNum(td)} \u00d7 ${fmtNum(it.units)}`;
  }
  const tdStr = `${fmtNum(td)} ${td === 1 ? d.word : d.plural}`;
  const nounRaw = resolveLineNoun(it, d.noun);
  if (!nounRaw) {
    return `${tdStr} \u00d7 ${fmtCount(it.units)}`;
  }
  return `${tdStr} \u00d7 ${fmtCount(it.units)} ${pluralizeNoun(nounRaw, it.units)}`;
}

function buildDefaultDetails(scheduleStr: string, daily = false): string[] {
  return [
    "Estimate is based on the scope, aircraft, and schedule described above.",
    daily ? "Daily pricing uses the quoted billable days and aircraft hours." : `Rates assume ${scheduleStr} per week unless otherwise noted.`,
    "Mobilization and demobilization are billed once per project unless re-mobilization is required.",
  ];
}

function scheduleStrFromPreview(preview: QuotePreview): string {
  for (const yr of preview.years ?? []) {
    for (const sec of yr.sections ?? []) {
      if (sec.section === "weekly") {
        const m = /Assumes\s+([\d]+-[\d]+s)/i.exec(sec.label ?? "");
        if (m) return m[1];
      }
    }
  }
  return "5-10s";
}

function sectionFooterLabel(
  sec: { section: string; label: string; items?: { section?: string; label: string }[] },
  daily = false,
  showProjectTotal = true,
): string {
  if (daily) return "Estimated Total";
  if (sec.items && mergedTableUsesExtendedRows({ section: sec.section, items: sec.items }, showProjectTotal)) {
    return "Estimated Total";
  }
  if (sec.section === "weekly") {
    const m = /Assumes\s+([\d]+-[\d]+s)/i.exec(sec.label ?? "");
    return `Estimated Weekly Total Assumes ${m?.[1] ?? "5-10s"}`;
  }
  if (sec.section === "mobdemob") return "Estimated Total";
  // Lineman: on exclusive-use quotes the section header carries the assumed
  // schedule and the footer mirrors the weekly wording.
  const m = /Assumes\s+([\d]+-[\d]+s)/i.exec(sec.label ?? "");
  return m ? `Estimated Weekly Total Assumes ${m[1]}` : "Lineman Crew Total";
}

const RATE_SUFFIX: Record<string, string> = {
  hr: "/hr",
  mi: "/mi",
  day: "/day",
  day_per_crew: "/day/ea",
  day_per_lineman: "/day/ea",
  week: "/wk",
  week_per_lineman: "/wk/ea",
  each: "/ea",
  lump: "",
};

function fmtRateWithSuffix(it: { rate: number; unit?: string | null }): string {
  const suffix = it.unit ? (RATE_SUFFIX[it.unit] ?? "") : "";
  return `${formatCurrency(it.rate)}${suffix}`;
}

function buildTerms(threshold: number, daily = false): string[] {
  const terms = [
    "FAA permits are not guaranteed and are subject to state and federal approval.",
    "Aircraft performance subject to change based on temperature and elevation.",
    "Winco reserves the right to bill ground run time of aircraft at the discretion of the PIC or when requested by crew foreman.",
    "Support vehicles subject to daily mileage versus mileage based on project needs.",
    "Your project may be subject to 6.25% or 7.5% federal excise taxes based on load types. Contact the office for more information.",
    "Winco will not be liable for delays/constraints to owner/contractor as a result of scheduled/unscheduled aircraft maintenance.",
    "Aircraft may require a 2-hour daily minimum on project. Winco is negotiable on weekly or monthly minimums as well.",
    "Estimate does not confirm aircraft availability for the date(s) listed. Contact the office to discuss availability.",
    `Winco reserves the right to direct bill customers overnight/per diem charges in excess of ${formatCurrency(threshold)} per person, per night. Such charges will be notated with the overnight location/hotel which exceed our usually billed expense.`,
    "Quotes are aligned with Quanta target margins.",
    "Winco reserves the right to take an aircraft maintenance day on jobs requiring 7 day/week availability in order to be in compliance with FAA regulations and company duty time limitations per IS-BAO.",
    "Any days impacted by weather conditions shall be deemed inclusive of, and shall count toward, all applicable weekly minimum requirements.",
    "In the event the aircraft and crew preposition early to avoid weather or other delays, additional costs may be incurred but will be communicated at the time of incursion; if significant, a small contingency may be added to the estimate total.",
    "Estimate valid for 30 days from issuance; rates issued are confidential to the receiver.",
  ];
  return daily
    ? terms.filter((t) => !t.includes("7 day/week") && !t.includes("weekly minimum requirements"))
        .map((t) => t.replace(" Winco is negotiable on weekly or monthly minimums as well.", ""))
    : terms;
}

const DEFAULT_THRESHOLD = 350;

const ITEM_CELL = "px-3 py-1.5 border border-gray-300 align-top break-words";
const QTY_CELL = "px-3 py-1.5 border border-gray-300 text-right align-top";
const MONEY_CELL = "px-3 py-1.5 border border-gray-300 text-right align-top whitespace-nowrap tabular-nums";
const MONEY_HEAD = "px-3 py-1.5 border border-gray-300 text-right whitespace-nowrap";

function dateRangeText(quote: Quote): string {
  if (quote.startDate && quote.endDate) {
    return `${quote.startDate} – ${quote.endDate}`;
  }
  return quote.dateRange ?? "";
}

function aircraftSummary(aircraft: QuoteAircraft[], daily = false): string {
  if (!aircraft.length) return "";
  return aircraft
    .map(
      (a) =>
        daily
          ? `${a.aircraftName} (${a.dailyFlightHours ?? 0} flight hours, ${a.dailyMobHours ?? 0} mob hours, ${a.dailyDemobHours ?? 0} demob hours)`
          : `${a.aircraftName} (${a.weeksOnProject} wks, ${a.avgHoursPerWeek} hr/wk)`,
    )
    .join("; ");
}

function MetaRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <tr>
      <td className="border border-gray-300 bg-gray-100 px-3 py-1.5 font-semibold whitespace-nowrap align-top">
        {label}
      </td>
      <td className="border border-gray-300 px-3 py-1.5 align-top">{value}</td>
    </tr>
  );
}


export function QuotePreviewDocument({
  quote,
  aircraft,
  preview,
  estimateDetails,
  termsThreshold,
  termsOverride,
  showProjectTotal,
}: {
  quote: Quote;
  aircraft: QuoteAircraft[];
  preview: QuotePreview;
  estimateDetails?: string[];
  termsThreshold?: number | null;
  termsOverride?: string[];
  showProjectTotal?: boolean;
}) {
  const scheduleStr = scheduleStrFromPreview(preview);
  const daily = quote.dailyQuote ?? false;
  const details = estimateDetails && estimateDetails.length ? estimateDetails : buildDefaultDetails(scheduleStr, daily);
  const threshold = termsThreshold ?? DEFAULT_THRESHOLD;
  const displayProjectTotal = showProjectTotal ?? true;
  const terms = termsOverride && termsOverride.length ? termsOverride : buildTerms(threshold, daily);
  const aircraftText = aircraftSummary(aircraft, daily) || quote.aircraftRequested || "";
  const yearDuration = (yr: QuotePreview["years"][number]) => daily
    ? `${round2(yr.days ?? quote.billableDays ?? 1)} billable days`
    : `${round2(yr.weeks ?? 1)} weeks on project`;

  return (
    <div className="bg-white text-[#212934] text-sm">
      {/* Brand band */}
      <div className="bg-[#212934] text-white px-6 py-4 flex items-center justify-between">
        <div className="font-extrabold text-lg tracking-wide">WINCO POWERLINE SERVICES</div>
        <div className="text-right text-[10px] leading-relaxed text-gray-200">
          22300 YELLOW GATE LANE NE<br />
          AURORA, OR 97002<br />
          503.678.6060 · WWW.WINCOSERVICES.COM
        </div>
      </div>
      <div className="bg-[#FCB033] text-[#212934] font-bold tracking-widest text-[10px] uppercase px-6 py-1.5">
        A Quanta Services Company — Industry Leading Precision
      </div>

      <div className="p-6 space-y-6">
        <h2 className="text-2xl font-extrabold">
          {quote.startYear} PROJECT ESTIMATE
          <span className="ml-3 text-base font-semibold text-gray-500">
            {daily ? `${round2(preview.projectDays ?? quote.billableDays ?? 1)} billable days` : `${round2(preview.projectWeeks ?? 1)} weeks on project`}
          </span>
        </h2>

        {/* Prepared for / contact */}
        <div className="flex flex-col md:flex-row justify-between gap-4">
          <table className="border-collapse text-xs">
            <tbody>
              <MetaRow label="Prepared For" value={quote.customer} />
              <MetaRow label="Contact Email" value={quote.contactEmail ?? ""} />
              <MetaRow label="Contact Phone" value={quote.contactPhone ?? ""} />
              <MetaRow label="Issued By" value={quote.issuedBy ?? ""} />
              <MetaRow label="Winco Contact Email" value={quote.wincoContactEmail ?? ""} />
              <MetaRow label="Winco Contact Phone" value={quote.wincoContactPhone ?? ""} />
              <MetaRow label="Date Issued" value={quote.dateIssued ?? ""} />
            </tbody>
          </table>
          <div className="border-2 border-[#FCB033] p-3 text-center min-w-[200px] self-start">
            <div className="text-[10px] font-bold uppercase text-gray-500 mb-1.5">Prepared For</div>
            <div className="font-bold text-base">{quote.customer}</div>
          </div>
        </div>

        {/* Project */}
        <div>
          <h3 className="font-bold text-base mb-1.5">Project</h3>
          <table className="border-collapse w-full text-xs">
            <tbody>
              <MetaRow label="Project" value={quote.project} />
              <MetaRow label="Owner" value={quote.owner ?? ""} />
              <MetaRow label="Aircraft" value={aircraftText} />
              <MetaRow label="Date Range" value={dateRangeText(quote)} />
              <MetaRow label="Work Procedure" value={quote.workProcedure ?? ""} />
            </tbody>
          </table>
        </div>

        {/* Estimate details */}
        <div>
          <h3 className="font-bold text-base mb-1.5">Estimate Details</h3>
          <ul className="list-disc ml-5 space-y-1">
            {details.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </div>

        {/* Year blocks */}
        {preview.years.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border border-dashed rounded">
            No line items yet. Generate lines to see the estimate.
          </div>
        ) : (
          preview.years.map((yr) => (
            <div key={yr.year} className="space-y-2">
              <div className="bg-[#FCB033] text-[#212934] font-extrabold px-3 py-2 text-base tracking-wide">
                {yr.year} PROJECT ESTIMATE
                {displayProjectTotal ? ` — ${yearDuration(yr)}` : ""}
              </div>
              {yr.sections.map((sec) =>
                sec.section === "eu_rate" ? (
                  // Exclusive-use rate section: rates only — Item | Rate, no
                  // time/distance, no total column, no footer.
                  <table key={sec.section} className="w-full border-collapse mb-1.5 text-xs table-fixed">
                    <colgroup>
                      <col className="w-[78%]" />
                      <col className="w-[22%]" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th colSpan={2} className="bg-[#212934] text-white text-left px-3 py-1.5 border border-gray-300 text-[11px]">
                          {sec.label}
                        </th>
                      </tr>
                      <tr className="bg-gray-500 text-white text-[10px]">
                        <th className="px-3 py-1.5 border border-gray-300 text-left">Item</th>
                        <th className={MONEY_HEAD}>Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sec.items.map((it) => (
                        <tr key={it.id}>
                          <td className={ITEM_CELL}>{it.label}</td>
                          <td className={MONEY_CELL}>{fmtRateWithSuffix(it)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                <table key={sec.section} className="w-full border-collapse mb-1.5 text-xs table-fixed">
                  <colgroup>
                    <col className="w-[42%]" />
                    <col className="w-[22%]" />
                    <col className="w-[20%]" />
                    <col className="w-[16%]" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th colSpan={4} className="bg-[#212934] text-white text-left px-3 py-1.5 border border-gray-300 text-[11px]">
                        {sec.label}
                      </th>
                    </tr>
                    <tr className="bg-gray-500 text-white text-[10px]">
                      <th className="px-3 py-1.5 border border-gray-300 text-left">Item</th>
                      <th className="px-3 py-1.5 border border-gray-300 text-right">Estimated Time / Distance</th>
                      <th className={MONEY_HEAD}>Rate</th>
                      <th className={MONEY_HEAD}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sec.items.map((it) => {
                      const isPeriod = isRatePeriodItem(it);
                      const datedLayout = sectionUsesDatedPeriodLayout(sec);
                      const extendMerged = mergedTableUsesExtendedRows(sec, displayProjectTotal);
                      // Unmerged dated crew tables extend every row on project-
                      // total documents. Merged weekly tables keep aircraft and
                      // crew on the same weekly basis unless sequential periods
                      // require extending the whole table.
                      const extendRow = (displayProjectTotal && datedLayout) || extendMerged;
                      const dated = isPeriod && extendRow;
                      const pw = periodWeeks(it);
                      const wkStr = `${round2(pw)} ${pw === 1 ? "wk" : "wks"}`;
                      return (
                      <tr key={it.id}>
                        <td className={ITEM_CELL}>{isPeriod ? stripRatePeriodToken(it.label) : it.label}</td>
                        <td className={QTY_CELL}>
                          {dated
                            ? `${round2(pw)} ${pw === 1 ? "wk" : "wks"} \u00d7 ${round2(it.units)} ${it.units === 1 ? "person" : "persons"}`
                            : extendRow
                              ? `${wkStr} \u00d7 ${fmtTimeDistance(it)}`
                              : fmtTimeDistance(it)}
                        </td>
                        <td className={MONEY_CELL}>{dated ? `${formatCurrency(it.rate)}/wk/ea` : daily ? fmtRateWithSuffix(it) : formatCurrency(it.rate)}</td>
                        <td className={MONEY_CELL}>{formatCurrency(extendRow ? it.extension * pw : it.extension)}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {(!sectionUsesDatedPeriodLayout(sec) || displayProjectTotal) && (
                    <tr className="bg-gray-100 font-bold">
                      <td colSpan={3} className="px-3 py-1.5 border border-gray-300">
                        {sectionFooterLabel(sec, daily, displayProjectTotal)}
                        {sectionUsesDatedPeriodLayout(sec) && displayProjectTotal
                          ? " (extended across rate periods)"
                          : sec.section !== "mobdemob" && !daily && !mergedTableUsesExtendedRows(sec, displayProjectTotal) ? " (per week)" : ""}
                      </td>
                      <td className={MONEY_CELL}>
                        {formatCurrency(
                          mergedTableUsesExtendedRows(sec, displayProjectTotal)
                            ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal ?? 0)
                            : sectionUsesDatedPeriodLayout(sec) && displayProjectTotal
                            ? datedSectionSubtotal(sec)
                            : sec.subtotal,
                        )}
                      </td>
                    </tr>
                    )}
                    {sec.section !== "mobdemob" && displayProjectTotal && !daily && !sectionUsesDatedPeriodLayout(sec) && !mergedTableUsesExtendedRows(sec, displayProjectTotal) && (
                      <tr className="bg-gray-50 font-bold">
                        <td colSpan={3} className="px-3 py-1.5 border border-gray-300">
                          × {round2(yr.weeks ?? 1)} weeks on project
                        </td>
                        <td className={MONEY_CELL}>
                          {formatCurrency(
                            sec.section === "weekly"
                              ? isMergedWeeklySection(sec)
                                ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal ?? 0)
                                : yr.weeklyTotal
                              : (yr.linemanTotal ?? 0),
                          )}
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              ))}
              {displayProjectTotal && (
                <table className="w-full border-collapse text-xs table-fixed">
                  <colgroup>
                    <col className="w-[42%]" />
                    <col className="w-[22%]" />
                    <col className="w-[20%]" />
                    <col className="w-[16%]" />
                  </colgroup>
                  <tfoot>
                    <tr className="bg-[#212934] text-white font-extrabold">
                      <td colSpan={3} className="px-3 py-1.5 border border-gray-300">
                        Estimated Project Total ({yr.year}, {daily ? yearDuration(yr) : `${round2(yr.weeks ?? 1)} wks`})
                      </td>
                      <td className={MONEY_CELL}>{formatCurrency(yr.projectTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          ))
        )}

        {/* Grand total */}
        {displayProjectTotal && (
          <div className="bg-[#212934] text-white p-4 rounded-lg flex justify-between items-center">
            <span className="text-lg font-bold">Grand Total</span>
            <span className="text-2xl font-bold text-[#FCB033] whitespace-nowrap tabular-nums">{formatCurrency(preview.grandTotal)}</span>
          </div>
        )}

        {/* Terms */}
        <div>
          <h3 className="text-xl font-extrabold mb-2">Terms &amp; Conditions</h3>
          <ul className="list-disc ml-5 space-y-1.5 text-[11px]">
            {terms.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>

        {/* Signatures — mirrors the produced PDF/Excel so duplication or
            mistakes are visible before producing. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-8">
          <SignatureBlock
            label={quote.signatoryLabel}
            name={quote.signatoryName}
            title={quote.signatoryTitle}
            entity={quote.signatoryEntity}
            fallback="Winco Powerline Services"
          />
          <SignatureBlock
            label={quote.signatory2Label}
            name={quote.signatory2Name}
            title={quote.signatory2Title}
            entity={quote.signatory2Entity}
            fallback=""
          />
        </div>
      </div>
    </div>
  );
}

// The role caption (label) and the person's title are a single source: when the
// title merely repeats the label (case-insensitive), it must not print twice.
function titleDistinct(
  label: string | null | undefined,
  title: string | null | undefined,
): boolean {
  const t = (title ?? "").trim();
  if (!t) return false;
  return t.toLowerCase() !== (label ?? "").trim().toLowerCase();
}

function SignatureBlock({
  label,
  name,
  title,
  entity,
  fallback,
}: {
  label?: string | null;
  name?: string | null;
  title?: string | null;
  entity?: string | null;
  fallback: string;
}) {
  const trimmedName = (name ?? "").trim();
  const showCaption = !!trimmedName && !!(label ?? "").trim();
  const showTitle = titleDistinct(label, title);
  const showEntity = !!(entity ?? "").trim();
  // An optional second block with no signer renders nothing.
  if (!trimmedName && !fallback) return <div />;
  return (
    <div>
      <div className="border-t border-[#212934] pt-1 mt-10 text-xs">
        {showCaption && (
          <div className="font-semibold uppercase tracking-wide text-[10px] text-gray-500">
            {label}
          </div>
        )}
        {trimmedName ? (
          <div>
            <div className="font-semibold">{trimmedName}</div>
            {showTitle && <div>{(title ?? "").trim()}</div>}
            {showEntity && <div>{(entity ?? "").trim()}</div>}
          </div>
        ) : (
          <div>{fallback}</div>
        )}
      </div>
    </div>
  );
}
