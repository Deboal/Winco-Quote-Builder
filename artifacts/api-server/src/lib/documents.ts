import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import puppeteer from "puppeteer";
import type { QuoteRow } from "@workspace/db";
import { round2 } from "./money";
import { preparePdfLayout } from "./pdfLayout";
import { reverseLogo, pdfBrandStyles, pdfFooter } from "./pdfBrand";
import { ObjectStorageService, ObjectNotFoundError } from "./objectStorage";
import {
  isMergedWeeklySection,
  isRatePeriodLabel,
  mergedExtendedTotal,
  mergedTableUsesExtendedRows,
  sectionUsesDatedPeriodLayout,
} from "./estimateTableMerge";
import { resolveLineNoun } from "./lineItemNoun";

const objectStorageService = new ObjectStorageService();

const CHARCOAL = "FF212934";
const GOLD = "FFFCB033";
const GRAY = "FF7F7F7F";

const CHARCOAL_HEX = "#212934";
const GOLD_HEX = "#FCB033";

interface PreviewSectionItem {
  weeks?: number;
  label: string;
  timeDistance: number;
  units: number;
  rate: number;
  extension: number;
  unit?: string | null;
  noun?: string | null;
  section?: string;
}

function isRatePeriod(it: PreviewSectionItem): boolean { return isRatePeriodLabel(it.label); }
function displayItem(
  it: PreviewSectionItem,
  extended = true,
  datedSection = false,
  extendRatePeriods = extended,
): PreviewSectionItem {
  if (!(isRatePeriod(it) || datedSection)) return it;
  const extend = datedSection ? extended : extendRatePeriods;
  return {
    ...it,
    label: it.label.replace(" [rate period]", ""),
    timeDistance: extend ? it.timeDistance * (it.weeks ?? 1) : it.timeDistance,
    extension: extend ? round2(it.extension * (it.weeks ?? 1)) : it.extension,
  };
}

// Unit display map: unit code → { word, plural, suffix, noun, nounPlural }
// noun/nounPlural label the second multiplier in the Estimated Time / Distance column.
// noun is also appended to the label via itemLabel() when units > 1.
const UNIT_DISPLAY: Record<string, { word: string; plural: string; suffix: string; noun?: string; nounPlural?: string }> = {
  hr:              { word: "hour",  plural: "hours",  suffix: "/hr",     noun: "Aircraft", nounPlural: "Aircraft" },
  mi:              { word: "mile",  plural: "miles",  suffix: "/mi",     noun: "Truck",    nounPlural: "Trucks" },
  day:             { word: "day",   plural: "days",   suffix: "/day" },
  day_per_crew:    { word: "day",   plural: "days",   suffix: "/day/ea", noun: "Crew",     nounPlural: "Crew" },
  day_per_lineman: { word: "day", plural: "days", suffix: "/day/ea", noun: "Lineman", nounPlural: "Linemen" },
  week:            { word: "week",  plural: "weeks",  suffix: "/wk" },
  week_per_lineman:{ word: "week",  plural: "weeks",  suffix: "/wk/ea",  noun: "Lineman",  nounPlural: "Linemen" },
  each:            { word: "ea",    plural: "ea",     suffix: "/ea" },
  lump:            { word: "",      plural: "",       suffix: "" },
};

// Known irregular / invariant plurals for nouns that appear on line items.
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

// Format a count (units) as an integer when whole, otherwise 2 decimal places.
function fmtCount(n: number): string {
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function qtyWord(unit: string, n: number): string {
  const d = UNIT_DISPLAY[unit];
  if (!d) return String(n);
  if (!d.word) return String(n);
  return `${money(n)} ${n === 1 ? d.word : d.plural}`;
}

function rateSuffix(unit: string): string {
  return UNIT_DISPLAY[unit]?.suffix ?? "";
}

function itemLabel(it: PreviewSectionItem): string {
  const noun = resolveLineNoun(it, it.unit ? UNIT_DISPLAY[it.unit]?.noun : undefined);
  if (!noun || it.units <= 1) return it.label;
  return `${it.label} (x${it.units} ${noun})`;
}

function fmtTimeDistance(it: PreviewSectionItem): string {
  if (!it.unit || !UNIT_DISPLAY[it.unit]) {
    return `${money(it.timeDistance)} \u00d7 ${money(it.units)}`;
  }
  const d = UNIT_DISPLAY[it.unit];
  if (!d.word) {
    return `${money(it.timeDistance)} \u00d7 ${money(it.units)}`;
  }
  const tdStr = qtyWord(it.unit, it.timeDistance);
  const nounRaw = resolveLineNoun(it, d.noun);
  if (!nounRaw) {
    return `${tdStr} \u00d7 ${fmtCount(it.units)}`;
  }
  return `${tdStr} \u00d7 ${fmtCount(it.units)} ${pluralizeNoun(nounRaw, it.units)}`;
}

function fmtRate(it: PreviewSectionItem): string {
  if (!it.unit) return `$${money(it.rate)}`;
  return `$${money(it.rate)}${rateSuffix(it.unit)}`;
}

// Letter print width is tight. Keep Rate/Total wide enough for 7-figure
// currency and /wk/ea suffixes, and take the leftover from Item.
const RATE_TABLE_COLS_4 = `<colgroup><col class="col-item"/><col class="col-qty"/><col class="col-rate"/><col class="col-total"/></colgroup>`;
const RATE_TABLE_COLS_2 = `<colgroup><col class="col-item"/><col class="col-rate"/></colgroup>`;
const EXCEL_COL_WIDTHS = [40, 26, 20, 18] as const;
interface PreviewSection {
  section: string;
  label: string;
  subtotal: number;
  items: PreviewSectionItem[];
}
interface PreviewYear {
  year: number;
  days?: number;
  weeks: number;
  mobTotal: number;
  weeklyTotal: number;
  linemanTotal: number;
  projectTotal: number;
  sections: PreviewSection[];
}
interface PreviewData {
  years: PreviewYear[];
  projectWeeks: number;
  grandTotal: number;
}

const DEFAULT_DETAILS = [
  "Customer is responsible for selecting and seeking necessary approval for all landing zones for use by the helicopter and required aviation crew.",
  "Customer is also responsible for ensuring that the landing zone is free of dirt and debris that could cause damage to aviation equipment.",
  "Winco to provide one helicopter, pilot, mechanic, linemen if requested, and necessary support vehicles to support the project.",
];

const TERMS = (threshold: number): string[] => [
  "FAA permits are not guaranteed and are subject to state and federal approval.",
  "Aircraft performance subject to change based on temperature and elevation.",
  "Winco reserves the right to bill ground run time of aircraft at the discretion of the PIC or when requested by crew foreman.",
  "Support vehicles subject to daily mileage versus mileage based on project needs.",
  "Your project may be subject to 6.25% or 7.5% federal excise taxes based on load types. Contact the office for more information.",
  "Winco will not be liable for delays/constraints to owner/contractor as a result of scheduled/unscheduled aircraft maintenance.",
  "Aircraft may require a 2-hour daily minimum on project. Winco is negotiable on weekly or monthly minimums as well.",
  "Estimate does not confirm aircraft availability for the date(s) listed. Contact the office to discuss availability.",
  `Winco reserves the right to direct bill customers overnight/per diem charges in excess of $${threshold.toFixed(2)} per person, per night. Such charges will be notated with the overnight location/hotel which exceed our usually billed expense.`,
  "Quotes are aligned with Quanta target margins.",
  "Winco reserves the right to take an aircraft maintenance day on jobs requiring 7 day/week availability in order to be in compliance with FAA regulations and company duty time limitations per IS-BAO.",
  "Any days impacted by weather conditions shall be deemed inclusive of, and shall count toward, all applicable weekly minimum requirements.",
  "In the event the aircraft and crew preposition early to avoid weather or other delays, additional costs may be incurred but will be communicated at the time of incursion; if significant, a small contingency may be added to the estimate total.",
  "Estimate valid for 30 days from issuance; rates issued are confidential to the receiver.",
];

function defaultTerms(threshold: number, daily: boolean): string[] {
  const terms = TERMS(threshold);
  if (!daily) return terms;
  return terms
    .filter((t) => !t.includes("7 day/week") && !t.includes("weekly minimum requirements"))
    .map((t) => t.replace(" Winco is negotiable on weekly or monthly minimums as well.", ""));
}

function durationText(quote: QuoteRow): string {
  return quote.duration || (quote.dailyQuote ? `${quote.billableDays} billable days` : "");
}

function yearDuration(quote: QuoteRow, yr: PreviewYear): string {
  return quote.dailyQuote
    ? `${round2(yr.days ?? quote.billableDays ?? 1)} billable days`
    : `${round2(yr.weeks)} weeks on project`;
}

function money(n: number): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function resolveChromium(): string | undefined {
  if (process.env.PUPPETEER_EXECUTABLE_PATH)
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  for (const cmd of ["chromium", "chromium-browser", "google-chrome"]) {
    try {
      const p = execSync(`which ${cmd}`, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
      if (p) return p;
    } catch {
      /* keep trying */
    }
  }
  return undefined;
}

function logoDataUri(): string {
  const logoPath = path.resolve(
    process.cwd(),
    "../../attached_assets/brand/winco-logo.png",
  );
  try {
    if (existsSync(logoPath)) {
      const b64 = readFileSync(logoPath).toString("base64");
      return `data:image/png;base64,${b64}`;
    }
  } catch {
    /* ignore */
  }
  return "";
}

async function customerLogoDataUri(
  logoPath: string | null | undefined,
): Promise<string> {
  if (!logoPath) return "";
  // External URL — fetch the bytes and inline them (puppeteer's setContent has
  // no base URL, so remote/relative refs are unreliable; a data URI always works).
  if (/^https?:\/\//i.test(logoPath)) {
    try {
      const resp = await fetch(logoPath);
      if (resp.ok) {
        const ct = resp.headers.get("content-type") || "image/png";
        const buf = Buffer.from(await resp.arrayBuffer());
        return `data:${ct};base64,${buf.toString("base64")}`;
      }
    } catch {
      /* ignore */
    }
    return "";
  }
  // Object storage entity (e.g. "/objects/uploads/<uuid>").
  if (logoPath.startsWith("/objects/")) {
    try {
      const file = await objectStorageService.getObjectEntityFile(logoPath);
      const [meta] = await file.getMetadata();
      const ct =
        (meta.contentType as string | undefined) || "application/octet-stream";
      const [buf] = await file.download();
      return `data:${ct};base64,${buf.toString("base64")}`;
    } catch (e) {
      if (!(e instanceof ObjectNotFoundError)) {
        /* ignore */
      }
    }
    return "";
  }
  // Legacy local filesystem path.
  try {
    if (existsSync(logoPath)) {
      const ext = path.extname(logoPath).slice(1) || "png";
      const b64 = readFileSync(logoPath).toString("base64");
      return `data:image/${ext};base64,${b64}`;
    }
  } catch {
    /* ignore */
  }
  return "";
}

function metaRow(label: string, value: string): string {
  return `<tr><td class="meta-k">${escapeHtml(label)}</td><td class="meta-v">${escapeHtml(value)}</td></tr>`;
}

function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Whether the signatory's title should be shown as its own line. The role
 * caption (label) and the person's title are treated as a single source: when
 * the title merely repeats the label (case-insensitive), it must not print a
 * second time.
 */
function sigTitleDistinct(
  label: string | null | undefined,
  title: string | null | undefined,
): boolean {
  const t = (title ?? "").trim();
  if (!t) return false;
  return t.toLowerCase() !== (label ?? "").trim().toLowerCase();
}

/**
 * One customer-facing signature block (signing line + the signatory's
 * name/title/entity). `label` is the role caption (e.g. "Project Manager",
 * "President"). When no name is set, `fallback` is shown (or an empty signing
 * line for the optional second signatory).
 */
function sigBlock(
  label: string | null | undefined,
  name: string | null | undefined,
  title: string | null | undefined,
  entity: string | null | undefined,
  fallback: string,
): string {
  // Only show the role caption when there is an actual signer; a disabled
  // signatory must never leave a stale label on the customer document.
  const cap = name && label ? `<div class="sig-cap">${escapeHtml(label)}</div>` : "";
  // The role caption and the person's title are a single source: when the title
  // just repeats the label (e.g. caption "President" + title "President") show
  // it once, never twice.
  const showTitle = !!sigTitleDistinct(label, title);
  let body: string;
  if (name) {
    const parts = [escapeHtml(name)];
    if (showTitle) parts.push(escapeHtml(title!.trim()));
    if (entity && entity.trim()) parts.push(escapeHtml(entity.trim()));
    body = parts.join("<br/>");
  } else {
    body = fallback ? escapeHtml(fallback) : "&nbsp;";
  }
  return `<div class="line">${cap}${body}</div>`;
}

/**
 * Excel equivalent of {@link sigBlock}: returns the stacked text lines for one
 * signature block (caption, then name/title/entity, or the fallback).
 */
function excelSigLines(
  label: string | null | undefined,
  name: string | null | undefined,
  title: string | null | undefined,
  entity: string | null | undefined,
  fallback: string,
): string[] {
  const lines: string[] = [];
  if (name) {
    if (label) lines.push(label);
    lines.push(name);
    // Skip the title line when it merely repeats the role caption (label).
    if (sigTitleDistinct(label, title)) lines.push(title!.trim());
    if (entity && entity.trim()) lines.push(entity.trim());
  } else if (fallback) {
    lines.push(fallback);
  }
  return lines;
}

export interface DocAircraft {
  aircraftName: string;
  weeksOnProject: number;
  avgHoursPerWeek: number;
  dailyFlightHours?: number;
  dailyMobHours?: number;
  dailyDemobHours?: number;
}

function dateRangeText(quote: QuoteRow): string {
  if (quote.startDate && quote.endDate) {
    return `${quote.startDate} – ${quote.endDate}`;
  }
  return quote.dateRange ?? "";
}

function aircraftSummary(aircraft: DocAircraft[], daily = false): string {
  if (!aircraft.length) return "";
  return aircraft
    .map(
      (a) =>
        daily
          ? `${a.aircraftName} (${round2(a.dailyFlightHours ?? 0)} flight hours, ${round2(a.dailyMobHours ?? 0)} mob hours, ${round2(a.dailyDemobHours ?? 0)} demob hours)`
          : `${a.aircraftName} (${round2(a.weeksOnProject)} wks, ${round2(a.avgHoursPerWeek)} hr/wk)`,
    )
    .join("; ");
}

export function buildHtml(
  quote: QuoteRow,
  preview: PreviewData,
  details: string[],
  threshold: number,
  aircraft: DocAircraft[],
  termsOverride: string[] = [],
  custLogo: string = "",
): string {
  const winLogo = reverseLogo;
  const pageBreaks = new Set(quote.pageBreaks ?? []);

  const yearBlocks = preview.years
    .map((yr) => {
      const sectionTables = yr.sections
        .map((sec, sectionIndex) => {
          const dated = sectionUsesDatedPeriodLayout(sec);
          const merged = isMergedWeeklySection(sec);
          const extendMerged = mergedTableUsesExtendedRows(sec, quote.showProjectTotal);
          const projectTotal = quote.showProjectTotal && sectionIndex === yr.sections.length - 1
            ? `<tr class="project-total"><td colspan="${sec.section === "eu_rate" ? 1 : 3}">Estimated Project Total (${yr.year}, ${quote.dailyQuote ? yearDuration(quote, yr) : `${round2(yr.weeks)} wks`})</td><td class="num total">$${money(yr.projectTotal)}</td></tr>`
            : "";
          const scheduleMatch = /Assumes\s+([\d]+-[\d]+s)/i.exec(sec.label);
          // Exclusive-use rate section: rates only — a two-column table with
          // no time/distance, no extension column, and no footer/subtotal.
          if (sec.section === "eu_rate") {
            const rateRows = sec.items
              .map(
               (raw) => { const it = displayItem(raw, quote.showProjectTotal); return `
            <tr>
              <td class="item">${escapeHtml(it.label)}</td>
              <td class="num rate">${escapeHtml(fmtRate(it))}</td>
             </tr>`; },
              );
            return `
          <table class="rate-table rate-table-2${sec.items.length <= 3 ? " short-section" : ""}">
            ${RATE_TABLE_COLS_2}
            <thead>
              <tr class="section-head"><th colspan="2">${escapeHtml(sec.label)}</th></tr>
              <tr class="col-head">
                <th class="item">Item</th><th class="num rate">Rate</th>
              </tr>
            </thead>
            <tbody>${rateRows.slice(0, -1).join("")}</tbody>
            <tbody class="section-ending">${rateRows.slice(-1).join("")}${projectTotal}</tbody>
          </table>`;
          }
          const footerLabel =
            quote.dailyQuote
              ? "Estimated Total"
              : extendMerged
                ? "Estimated Total"
              : sec.section === "weekly"
              ? `Estimated Weekly Total Assumes ${scheduleMatch?.[1] ?? "5-10s"}`
              : sec.section === "mobdemob"
                ? "Estimated Total"
                : scheduleMatch
                  ? `Estimated Weekly Total Assumes ${scheduleMatch[1]}`
                  : "Lineman Crew Total";
          const rows = sec.items
            .map(
              (raw) => {
                const it = displayItem(
                  raw,
                  quote.showProjectTotal,
                  dated || extendMerged,
                  // Merged single-period crew stays weekly so it never mixes a
                  // multi-week crew total into per-week aircraft rows.
                  merged ? extendMerged : quote.showProjectTotal,
                );
                return `
            <tr>
              <td class="item">${escapeHtml(itemLabel(it))}</td>
              <td class="num qty">${escapeHtml(fmtTimeDistance(it))}</td>
              <td class="num rate">${escapeHtml(fmtRate(it))}</td>
              <td class="num total">$${money(it.extension)}</td>
            </tr>`; },
            );
          // For per-week sections (weekly + lineman) show the extension math
          // explicitly: per-week subtotal × this year's weeks = extended total.
          // Mobilization is one-time, so it shows only its single total.
          const extended =
            sec.section === "weekly"
              ? merged
                ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal)
                : yr.weeklyTotal
              : sec.section === "lineman"
                ? yr.linemanTotal
                : null;
          const footerAmount = extendMerged
            ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal)
            : sec.subtotal;
          const extRow =
            extended != null && quote.showProjectTotal && !quote.dailyQuote && !dated && !extendMerged
              ? `<tr class="subtotal-ext"><td colspan="3">&times; ${round2(yr.weeks)} weeks on project</td><td class="num total">$${money(extended)}</td></tr>`
              : "";
          const perWeekSuffix = quote.dailyQuote || extendMerged ? "" : " (per week)";
          return `
          <table class="rate-table rate-table-4${sec.items.length <= 3 ? " short-section" : ""}">
            ${RATE_TABLE_COLS_4}
            <thead>
              <tr class="section-head"><th colspan="4">${escapeHtml(sec.label)}</th></tr>
              <tr class="col-head">
                <th class="item">Item</th><th class="num qty">Estimated Time / Distance</th>
                <th class="num rate">Rate</th><th class="num total">Total</th>
              </tr>
            </thead>
            <tbody>${rows.slice(0, -1).join("")}</tbody>
            <!-- Ordinary body rows: Chromium repeats table footers on every page.
                 Keep the final item with its totals, not the entire long table. -->
            <tbody class="section-ending">
              ${rows.slice(-1).join("")}
              ${dated ? (quote.showProjectTotal ? `<tr class="subtotal"><td colspan="3">Lineman periods total</td><td class="num total">$${money(sec.subtotal)}</td></tr>` : "") : `<tr class="subtotal"><td colspan="3">${footerLabel}${perWeekSuffix}</td><td class="num total">$${money(footerAmount)}</td></tr>`}
              ${extRow}
              ${projectTotal}
            </tbody>
          </table>`;
        })
        .map((table, index) => {
          const section = yr.sections[index];
          const forced = index === 0
            ? pageBreaks.has(`${yr.year}:year`) || pageBreaks.has(`${yr.year}:${section.section}`)
            : pageBreaks.has(`${yr.year}:${section.section}`);
          const bannerText = quote.showProjectTotal
            ? `${yr.year} PROJECT ESTIMATE &mdash; ${yearDuration(quote, yr)}`
            : `${yr.year} PROJECT ESTIMATE`;
          return `<div class="pricing-group${forced ? " new-page" : ""}">
            ${index === 0 ? `<div class="year-banner">${bannerText}</div>` : ""}
            ${table}</div>`;
        })
        .join("");
      const projectTotalRow = quote.showProjectTotal && yr.sections.length === 0
        ? `<table class="rate-table rate-table-4">${RATE_TABLE_COLS_4}<tbody>
          <tr class="project-total"><td colspan="3">Estimated Project Total (${yr.year}, ${quote.dailyQuote ? yearDuration(quote, yr) : `${round2(yr.weeks)} wks`})</td><td class="num total">$${money(yr.projectTotal)}</td></tr>
        </tbody></table>`
        : "";
      const bannerText = quote.showProjectTotal
        ? `${yr.year} PROJECT ESTIMATE &mdash; ${yearDuration(quote, yr)}`
        : `${yr.year} PROJECT ESTIMATE`;
      return `
        ${yr.sections.length === 0 ? `<div class="year-banner${pageBreaks.has(`${yr.year}:year`) ? " new-page" : ""}">${bannerText}</div>` : ""}
        ${sectionTables}
        ${projectTotalRow}`;
    })
    .join("");

  const detailsList = (details.length ? details : DEFAULT_DETAILS)
    .map((d) => `<li>${escapeHtml(d)}</li>`)
    .join("");

  const termsList = (termsOverride.length ? termsOverride : defaultTerms(threshold, quote.dailyQuote))
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"/>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Open Sans', Arial, sans-serif; color: #212934; margin: 0; font-size: 11px; }
    .band { background: ${CHARCOAL_HEX}; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
    .band img { height: 46px; }
    .addr { text-align: right; font-size: 9px; line-height: 1.4; color: #e9edf0; }
    .subband { background: ${GOLD_HEX}; color: ${CHARCOAL_HEX}; font-weight: 700; letter-spacing: 2px; font-size: 9px; padding: 4px 24px; text-transform: uppercase; }
    .content { padding: 20px 24px; }
    .title { font-size: 20px; font-weight: 800; color: ${CHARCOAL_HEX}; margin: 8px 0 16px; }
    .top { display: flex; justify-content: space-between; gap: 16px; }
    .meta-table { border-collapse: collapse; font-size: 10px; }
    .meta-table td { padding: 3px 8px; border: 1px solid #d4d9dd; }
    .meta-k { background: #f1f3f5; font-weight: 700; white-space: nowrap; }
    .prepared-box { border: 2px solid ${GOLD_HEX}; padding: 10px; min-width: 200px; text-align: center; }
    .prepared-box .lbl { font-size: 9px; font-weight: 700; text-transform: uppercase; color: ${GRAYHEX()}; margin-bottom: 6px; }
    .prepared-box img { max-width: 180px; max-height: 90px; }
    .section-title { font-weight: 700; margin: 16px 0 6px; font-size: 12px; }
    ul.details { margin: 4px 0 12px 18px; padding: 0; }
    ul.details li { margin-bottom: 3px; }
    .year-banner { background: ${GOLD_HEX}; color: ${CHARCOAL_HEX}; font-weight: 800; padding: 8px 12px; margin: 18px 0 8px; font-size: 13px; letter-spacing: 1px; }
    table.rate-table { width: 100%; border-collapse: collapse; margin-bottom: 6px; table-layout: fixed; }
    table.rate-table th, table.rate-table td { border: 1px solid #cfd4d8; padding: 5px 8px; }
    table.rate-table thead { display: table-header-group; }
    table.rate-table-4 col.col-item { width: 42%; }
    table.rate-table-4 col.col-qty { width: 22%; }
    table.rate-table-4 col.col-rate { width: 20%; }
    table.rate-table-4 col.col-total { width: 16%; }
    table.rate-table-2 col.col-item { width: 78%; }
    table.rate-table-2 col.col-rate { width: 22%; }
    tr, .section-ending, .top, .sig, .keep-together { break-inside: avoid; }
    .new-page { break-before: page; }
    .year-banner, .section-title, .title { break-after: avoid; }
    p, li { orphans: 2; widows: 2; }
    li { overflow-wrap: anywhere; }
    td.item, th.item { overflow-wrap: break-word; word-break: normal; }
    td.qty, th.qty { overflow-wrap: break-word; word-break: normal; }
    .section-head th { background: ${CHARCOAL_HEX}; color: #fff; text-align: left; font-size: 11px; }
    .col-head th { background: #6c757d; color: #fff; font-size: 10px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    td.rate, td.total, th.rate, th.total { white-space: nowrap; }
    tr.subtotal td { background: #f1f3f5; font-weight: 700; }
    tr.project-total td { background: ${CHARCOAL_HEX}; color: #fff; font-weight: 800; }
    .terms { font-size: 9.5px; }
    .terms li { margin-bottom: 5px; }
    .sig { padding-top: 0.75in; display: flex; justify-content: space-between; gap: 40px; }
    .terms-signatures, .terms-tail { display: flow-root; }
    .sig .line { border-top: 1px solid #212934; padding-top: 4px; width: 45%; font-size: 10px; }
    .sig .sig-cap { font-weight: 700; text-transform: uppercase; letter-spacing: 1px; font-size: 8px; color: #555; margin-bottom: 2px; }
    .footer-band { background: ${CHARCOAL_HEX}; color: #fff; text-align: center; padding: 8px; font-size: 9px; letter-spacing: 2px; text-transform: uppercase; margin-top: 20px; }
    ${pdfBrandStyles}
  </style></head><body>
    <div class="band">
      ${winLogo ? `<img src="${winLogo}"/>` : `<div style="font-weight:800;font-size:18px;">WINCO POWERLINE SERVICES</div>`}
      <div class="addr"><strong>WINCO POWERLINE SERVICES</strong><br/>22300 YELLOW GATE LANE NE | AURORA, OR 97002<br/>503.678.6060 | WWW.WINCOSERVICES.COM
        <div class="subband">A Quanta Services Company &mdash; Industry Leading Precision</div>
      </div>
    </div>
    <div class="content">
      <div class="title">${quote.startYear} PROJECT ESTIMATE</div>
      <div class="top">
        <table class="meta-table">
          ${metaRow("Prepared For", quote.contactName || quote.customer)}
          ${metaRow("Contact Email", quote.contactEmail ?? "")}
          ${metaRow("Contact Phone", quote.contactPhone ?? "")}
          ${metaRow("Issued By", quote.issuedBy ?? "")}
          ${metaRow("Winco Contact Email", quote.wincoContactEmail ?? "")}
          ${metaRow("Winco Contact Phone", quote.wincoContactPhone ?? "")}
          ${metaRow("Date Issued", quote.dateIssued ?? "")}
        </table>
        <div class="prepared-box">
          <div class="lbl">Prepared For</div>
          ${custLogo ? `<img src="${custLogo}"/>` : `<div style="font-weight:700;font-size:14px;">${escapeHtml(quote.customer)}</div>`}
        </div>
      </div>

      <div class="section-title">Project</div>
      <table class="meta-table" style="width:100%;">
        ${metaRow("Project", quote.project)}
        ${metaRow("Owner", quote.owner ?? "")}
        ${quote.excludeAircraft ? "" : metaRow("Aircraft", quote.dailyQuote ? aircraftSummary(aircraft, true) || quote.aircraftRequested || "" : quote.aircraftRequested || "")}
        ${metaRow("Date Range", dateRangeText(quote))}
        ${metaRow("Duration", durationText(quote))}
        ${metaRow("Work Procedure", quote.workProcedure ?? "")}
      </table>

      <div class="section-title">Estimate Details</div>
      <ul class="details">${detailsList}</ul>

      ${yearBlocks}

      <div class="terms-signatures">
      <div class="title">Terms &amp; Conditions</div>
      <ul class="terms">${termsList}</ul>
      <div class="sig">
        ${sigBlock(quote.signatoryLabel, quote.signatoryName, quote.signatoryTitle, quote.signatoryEntity, "Winco Powerline Services")}
        ${sigBlock(quote.signatory2Label, quote.signatory2Name, quote.signatory2Title, quote.signatory2Entity, "")}
      </div>
      </div>
    </div>
    <div class="footer-band">Winco Powerline Services &mdash; A Quanta Services Company</div>
  </body></html>`;
}

function GRAYHEX(): string {
  return "#7f7f7f";
}

export async function generatePdf(
  quote: QuoteRow,
  preview: PreviewData,
  details: string[],
  threshold: number,
  aircraft: DocAircraft[] = [],
  termsOverride: string[] = [],
): Promise<string> {
  const custLogo = await customerLogoDataUri(quote.customerLogoPath);
  const html = buildHtml(quote, preview, details, threshold, aircraft, termsOverride, custLogo);
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: resolveChromium(),
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 816, height: 1056 });
    await page.emulateMediaType("print");
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready");
    await page.evaluate(preparePdfLayout);
    const fileName = `quote-${quote.id}-${Date.now()}.pdf`;
    const pdf = await page.pdf({
      format: "Letter",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: pdfFooter(quote.quoteNumber),
      margin: { top: "0.25in", bottom: "0.5in", left: "0", right: "0" },
    });
    return objectStorageService.uploadObjectBytes(
      `documents/${fileName}`,
      Buffer.from(pdf),
      "application/pdf",
    );
  } finally {
    await browser.close();
  }
}

export async function buildExcelWorkbook(
  quote: QuoteRow,
  preview: PreviewData,
  details: string[],
  aircraft: DocAircraft[] = [],
  threshold = 284,
  termsOverride: string[] = [],
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Winco Quote Builder";
  const ws = wb.addWorksheet("Estimate", {
    properties: { defaultColWidth: 18 },
  });
  ws.columns = EXCEL_COL_WIDTHS.map((width) => ({ width }));

  const fill = (color: string): ExcelJS.Fill => ({
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: color },
  });

  let r = 1;
  const titleCell = ws.getCell(`A${r}`);
  titleCell.value = `${quote.startYear} PROJECT ESTIMATE`;
  titleCell.font = { bold: true, size: 16, color: { argb: CHARCOAL } };
  ws.mergeCells(`A${r}:D${r}`);

  // Customer logo (top-right header). Falls back to nothing when unset.
  const custLogo = await customerLogoDataUri(quote.customerLogoPath);
  if (custLogo) {
    const m = custLogo.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,/);
    const ext = (m?.[1] || "png").toLowerCase();
    const imgExt = ext === "jpg" ? "jpeg" : ext;
    if (imgExt === "png" || imgExt === "jpeg" || imgExt === "gif") {
      try {
        const imageId = wb.addImage({ base64: custLogo, extension: imgExt });
        ws.addImage(imageId, {
          tl: { col: 2.2, row: 0 },
          ext: { width: 180, height: 56 },
        });
      } catch {
        /* ignore unsupported image */
      }
    }
  }
  r += 2;

  const meta: [string, string][] = [
    ["Prepared For", quote.contactName || quote.customer],
    ["Contact Email", quote.contactEmail ?? ""],
    ["Contact Phone", quote.contactPhone ?? ""],
    ["Issued By", quote.issuedBy ?? ""],
    ["Winco Contact Email", quote.wincoContactEmail ?? ""],
    ["Winco Contact Phone", quote.wincoContactPhone ?? ""],
    ["Date Issued", quote.dateIssued ?? ""],
    ["Project", quote.project],
    ["Owner", quote.owner ?? ""],
    ...(quote.excludeAircraft
      ? []
      : ([["Aircraft", quote.dailyQuote ? aircraftSummary(aircraft, true) || quote.aircraftRequested || "" : quote.aircraftRequested || ""]] as [string, string][])),
    ["Date Range", dateRangeText(quote)],
    ["Duration", durationText(quote)],
    ["Work Procedure", quote.workProcedure ?? ""],
  ];
  for (const [k, v] of meta) {
    ws.getCell(`A${r}`).value = k;
    ws.getCell(`A${r}`).font = { bold: true };
    ws.getCell(`A${r}`).fill = fill("FFF1F3F5");
    ws.getCell(`B${r}`).value = v;
    ws.mergeCells(`B${r}:D${r}`);
    r += 1;
  }
  r += 1;

  ws.getCell(`A${r}`).value = "Estimate Details";
  ws.getCell(`A${r}`).font = { bold: true, size: 12 };
  r += 1;
  for (const d of details.length ? details : DEFAULT_DETAILS) {
    ws.getCell(`A${r}`).value = `• ${d}`;
    ws.mergeCells(`A${r}:D${r}`);
    r += 1;
  }
  r += 1;

  const currency = '$#,##0.00';
  for (const yr of preview.years) {
    const banner = ws.getCell(`A${r}`);
    banner.value = quote.showProjectTotal
      ? `${yr.year} PROJECT ESTIMATE — ${yearDuration(quote, yr)}`
      : `${yr.year} PROJECT ESTIMATE`;
    banner.font = { bold: true, size: 13, color: { argb: CHARCOAL } };
    banner.fill = fill(GOLD);
    ws.mergeCells(`A${r}:D${r}`);
    r += 1;

    for (const sec of yr.sections) {
      const dated = sectionUsesDatedPeriodLayout(sec);
      const merged = isMergedWeeklySection(sec);
      const extendMerged = mergedTableUsesExtendedRows(sec, quote.showProjectTotal);
      const sh = ws.getCell(`A${r}`);
      sh.value = sec.label;
      sh.font = { bold: true, color: { argb: "FFFFFFFF" } };
      sh.fill = fill(CHARCOAL);
      ws.mergeCells(`A${r}:D${r}`);
      r += 1;

      // Exclusive-use rate section: rates only — Item | Rate, no footer.
      if (sec.section === "eu_rate") {
        ["Item", "Rate"].forEach((h, i) => {
          const cell = ws.getCell(r, i + 1);
          cell.value = h;
          cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
          cell.fill = fill(GRAY);
        });
        r += 1;
        for (const it of sec.items) {
          ws.getCell(r, 1).value = it.label;
          ws.getCell(r, 1).alignment = { wrapText: true, vertical: "top" };
          ws.getCell(r, 2).value = it.unit
            ? `$${money(it.rate)}${rateSuffix(it.unit)}`
            : it.rate;
          ws.getCell(r, 2).alignment = { horizontal: "right", wrapText: false };
          if (!it.unit) ws.getCell(r, 2).numFmt = currency;
          r += 1;
        }
        r += 1;
        continue;
      }

      const headers = ["Item", "Estimated Time / Distance", "Rate", "Total"];
      headers.forEach((h, i) => {
        const cell = ws.getCell(r, i + 1);
        cell.value = h;
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = fill(GRAY);
      });
      r += 1;

      for (const raw of sec.items) {
        const it = displayItem(
          raw,
          quote.showProjectTotal,
          dated || extendMerged,
          merged ? extendMerged : quote.showProjectTotal,
        );
        ws.getCell(r, 1).value = itemLabel(it);
        ws.getCell(r, 1).alignment = { wrapText: true, vertical: "top" };
        ws.getCell(r, 2).value = fmtTimeDistance(it);
        ws.getCell(r, 2).alignment = { wrapText: true, vertical: "top", horizontal: "right" };
        ws.getCell(r, 3).value = it.unit
          ? `$${money(it.rate)}${rateSuffix(it.unit)}`
          : it.rate;
        ws.getCell(r, 3).alignment = { horizontal: "right", wrapText: false };
        if (!it.unit) ws.getCell(r, 3).numFmt = currency;
        ws.getCell(r, 4).value = it.extension;
        ws.getCell(r, 4).numFmt = currency;
        ws.getCell(r, 4).alignment = { horizontal: "right", wrapText: false };
        r += 1;
      }
      const scheduleMatchXl = /Assumes\s+([\d]+-[\d]+s)/i.exec(sec.label);
      const footLabel =
        quote.dailyQuote
          ? "Estimated Total"
          : extendMerged
            ? "Estimated Total"
          : sec.section === "weekly"
          ? `Estimated Weekly Total Assumes ${scheduleMatchXl?.[1] ?? "5-10s"}`
          : sec.section === "mobdemob"
            ? "Estimated Total"
            : scheduleMatchXl
              ? `Estimated Weekly Total Assumes ${scheduleMatchXl[1]}`
              : "Lineman Crew Total";
      if (dated && !quote.showProjectTotal) { r += 1; continue; }
      const isPerWeek = !dated && !extendMerged && !quote.dailyQuote && (sec.section === "weekly" || sec.section === "lineman");
      const footerAmount = extendMerged
        ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal)
        : sec.subtotal;
      ws.getCell(r, 1).value = dated ? "Lineman periods total" : isPerWeek ? `${footLabel} (per week)` : footLabel;
      ws.getCell(r, 1).font = { bold: true };
      ws.mergeCells(r, 1, r, 3);
      ws.getCell(r, 4).value = footerAmount;
      ws.getCell(r, 4).numFmt = currency;
      ws.getCell(r, 4).font = { bold: true };
      ws.getCell(r, 4).alignment = { horizontal: "right", wrapText: false };
      r += 1;
      // Extension math: per-week subtotal × this year's weeks = extended total.
      // Suppressed for weekly-indicative quotes (showProjectTotal === false).
      if (isPerWeek && quote.showProjectTotal) {
        const extended =
          sec.section === "weekly"
            ? merged
              ? mergedExtendedTotal(yr.weeklyTotal, yr.linemanTotal)
              : yr.weeklyTotal
            : yr.linemanTotal;
        ws.getCell(r, 1).value = `× ${round2(yr.weeks)} weeks on project`;
        ws.getCell(r, 1).font = { bold: true };
        ws.mergeCells(r, 1, r, 3);
        ws.getCell(r, 4).value = extended;
        ws.getCell(r, 4).numFmt = currency;
        ws.getCell(r, 4).font = { bold: true };
        ws.getCell(r, 4).alignment = { horizontal: "right", wrapText: false };
        r += 1;
      }
    }
    if (quote.showProjectTotal) {
      const pt = ws.getCell(r, 1);
      pt.value = `Estimated Project Total (${yr.year}, ${quote.dailyQuote ? yearDuration(quote, yr) : `${round2(yr.weeks)} wks`})`;
      pt.font = { bold: true, color: { argb: "FFFFFFFF" } };
      pt.fill = fill(CHARCOAL);
      ws.mergeCells(r, 1, r, 3);
      ws.getCell(r, 4).value = yr.projectTotal;
      ws.getCell(r, 4).numFmt = currency;
      ws.getCell(r, 4).font = { bold: true, color: { argb: "FFFFFFFF" } };
      ws.getCell(r, 4).fill = fill(CHARCOAL);
      ws.getCell(r, 4).alignment = { horizontal: "right", wrapText: false };
      r += 1;
    }
    r += 1;
  }

  const termsList = termsOverride.length ? termsOverride : defaultTerms(threshold, quote.dailyQuote);
  ws.getCell(`A${r}`).value = "Terms & Conditions";
  ws.getCell(`A${r}`).font = { bold: true, size: 12 };
  r += 1;
  for (const t of termsList) {
    ws.getCell(`A${r}`).value = `• ${t}`;
    ws.getCell(`A${r}`).alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(`A${r}:D${r}`);
    r += 1;
  }

  // Two signature blocks (e.g. Project Manager + President), side by side.
  r += 1;
  const sig1Lines = excelSigLines(
    quote.signatoryLabel,
    quote.signatoryName,
    quote.signatoryTitle,
    quote.signatoryEntity,
    "Winco Powerline Services",
  );
  const sig2Lines = excelSigLines(
    quote.signatory2Label,
    quote.signatory2Name,
    quote.signatory2Title,
    quote.signatory2Entity,
    "",
  );
  const sigRows = Math.max(sig1Lines.length, sig2Lines.length);
  // Underline row for the signing lines.
  ws.getCell(r, 1).border = { top: { style: "thin", color: { argb: CHARCOAL } } };
  ws.getCell(r, 3).border = { top: { style: "thin", color: { argb: CHARCOAL } } };
  for (let i = 0; i < sigRows; i += 1) {
    const c1 = ws.getCell(r + i, 1);
    c1.value = sig1Lines[i] ?? "";
    if (i === 0) c1.font = { bold: true };
    const c3 = ws.getCell(r + i, 3);
    c3.value = sig2Lines[i] ?? "";
    if (i === 0) c3.font = { bold: true };
  }
  r += sigRows + 1;

  return wb;
}

export async function generateExcel(
  quote: QuoteRow,
  preview: PreviewData,
  details: string[],
  aircraft: DocAircraft[] = [],
  threshold = 284,
  termsOverride: string[] = [],
): Promise<string> {
  const wb = await buildExcelWorkbook(quote, preview, details, aircraft, threshold, termsOverride);
  const fileName = `quote-${quote.id}-${Date.now()}.xlsx`;
  const buf = await wb.xlsx.writeBuffer();
  return objectStorageService.uploadObjectBytes(
    `documents/${fileName}`,
    Buffer.from(buf as ArrayBuffer),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
}
