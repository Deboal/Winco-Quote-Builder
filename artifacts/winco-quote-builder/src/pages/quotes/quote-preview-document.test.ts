import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Quote, QuotePreview } from "@workspace/api-client-react";
import { QuotePreviewDocument } from "./quote-preview-document";

const quote = {
  id: 1,
  quoteNumber: "Q-1",
  customer: "Preview customer",
  project: "Merged preview",
  startYear: 2027,
  dailyQuote: false,
  showProjectTotal: false,
  excludeAircraft: false,
} as Quote;

function preview(overrides: Partial<QuotePreview> = {}): QuotePreview {
  return {
    quoteId: 1,
    grandTotal: 76606.58,
    projectWeeks: 1,
    years: [{
      year: 2027,
      weeks: 1,
      mobTotal: 0,
      weeklyTotal: 64242.36,
      linemanTotal: 12364.22,
      projectTotal: 76606.58,
      sections: [{
        section: "weekly",
        label: "Customer Project Weekly Rate (Assumes 5-10s)",
        subtotal: 76606.58,
        items: [
          { id: 1, quoteId: 1, year: 2027, section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 46364.04, extension: 46364.04, sortOrder: 1, isCustom: true, weeks: 1, unit: "week" },
          { id: 2, quoteId: 1, year: 2027, section: "weekly", label: "MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)", timeDistance: 18, units: 1, rate: 993.24, extension: 17878.32, sortOrder: 2, isCustom: true, weeks: 1, unit: "hr" },
          { id: 3, quoteId: 1, year: 2027, section: "lineman", label: "Journeyman Lineman (Local 1245 – Northern CA / Nevada) — 2027-08-02 to 2027-08-08; effective 2026-06-01 [rate period]", timeDistance: 1, units: 1, rate: 12364.22, extension: 12364.22, sortOrder: 3, isCustom: true, weeks: 1, unit: "week_per_lineman", noun: "Lineman" },
        ],
      }],
    }],
    ...overrides,
  };
}

function render(p: QuotePreview, q: Quote = quote, showProjectTotal = false) {
  return renderToStaticMarkup(createElement(QuotePreviewDocument, {
    quote: q,
    aircraft: [],
    preview: p,
    showProjectTotal,
  }));
}

describe("QuotePreviewDocument line-item multiplier nouns", () => {
  it("shows Lineman Travel Wages as hours times Linemen and honors a stored override", () => {
    const html = render(preview({
      years: [{
        year: 2027,
        weeks: 1,
        mobTotal: 22118.4,
        weeklyTotal: 0,
        linemanTotal: 0,
        projectTotal: 22118.4,
        sections: [{
          section: "mobdemob",
          label: "Mobilization / Demobilization Requirements",
          subtotal: 22118.4,
          items: [
            { id: 10, quoteId: 1, year: 2027, section: "mobdemob", label: "Lineman Travel Wages", timeDistance: 32, units: 4, rate: 172.8, extension: 22118.4, sortOrder: 1, isCustom: true, weeks: 1, unit: "hr", noun: "Lineman" },
            { id: 11, quoteId: 1, year: 2027, section: "mobdemob", label: "Lineman Travel Wages override", timeDistance: 32, units: 5, rate: 172.8, extension: 27648, sortOrder: 2, isCustom: true, weeks: 1, unit: "hr", noun: "Crew" },
          ],
        }],
      }],
    }));
    expect(html).toContain("32.00 hours × 4 Linemen");
    expect(html).toContain("32.00 hours × 5 Crew");
    expect(html).not.toContain("32.00 hours × 4 Aircraft");
  });
});

describe("QuotePreviewDocument merged lineman table", () => {
  it("renders crew rows inside the weekly aircraft table with a combined weekly total", () => {
    const html = render(preview());
    expect(html).toContain("Customer Project Weekly Rate (Assumes 5-10s)");
    expect(html).not.toContain("Lineman Crew");
    expect(html).toContain("Journeyman Lineman");
    expect(html).toContain("$76,606.58");
    expect(html).toContain("Estimated Weekly Total Assumes 5-10s");
    expect(html).not.toContain("[rate period]");
  });

  it("extends a multi-week merged table once and does not mix weekly and multi-week amounts", () => {
    const html = render(preview({
      grandTotal: 8400,
      projectWeeks: 4,
      years: [{
        year: 2027,
        weeks: 4,
        mobTotal: 0,
        weeklyTotal: 7600,
        linemanTotal: 800,
        projectTotal: 8400,
        sections: [{
          section: "weekly",
          label: "Customer Project Weekly Rate (Assumes 5-10s)",
          subtotal: 2100,
          items: [
            { id: 1, quoteId: 1, year: 2027, section: "weekly", label: "Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 1000, extension: 1000, sortOrder: 1, isCustom: true, weeks: 4, unit: "week" },
            { id: 2, quoteId: 1, year: 2027, section: "weekly", label: "Aircraft Flight Hours all-in (18 hr/wk)", timeDistance: 18, units: 1, rate: 50, extension: 900, sortOrder: 2, isCustom: true, weeks: 4, unit: "hr" },
            { id: 3, quoteId: 1, year: 2027, section: "lineman", label: "Journeyman Lineman — 2027-08-02 to 2027-08-29; effective 2026-06-01 [rate period]", timeDistance: 1, units: 1, rate: 200, extension: 200, sortOrder: 3, isCustom: true, weeks: 4, unit: "week_per_lineman", noun: "Lineman" },
          ],
        }],
      }],
    }), { ...quote, showProjectTotal: true }, true);
    expect(html).toContain("$2,100.00");
    expect(html).toContain("× 4 weeks on project");
    expect(html).toContain("$8,400.00");
    expect(html).not.toContain("Lineman Crew");
    expect(html).toContain("1.00 week × 1 Lineman");
  });

  it("merges crew into each year block on a multi-year preview", () => {
    const html = render(preview({
      grandTotal: 157414.38,
      projectWeeks: 2,
      years: [
        preview().years[0],
        {
          year: 2028,
          weeks: 1,
          mobTotal: 0,
          weeklyTotal: 67454.44,
          linemanTotal: 13353.36,
          projectTotal: 80807.8,
          sections: [{
            section: "weekly",
            label: "Customer Project Weekly Rate (Assumes 5-10s)",
            subtotal: 80807.8,
            items: [
              { id: 11, quoteId: 1, year: 2028, section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 48682.24, extension: 48682.24, sortOrder: 1, isCustom: true, weeks: 1, unit: "week" },
              { id: 12, quoteId: 1, year: 2028, section: "weekly", label: "MD500/530 — Aircraft Flight Hours all-in (18 hr/wk)", timeDistance: 18, units: 1, rate: 1042.9, extension: 18772.2, sortOrder: 2, isCustom: true, weeks: 1, unit: "hr" },
              { id: 13, quoteId: 1, year: 2028, section: "lineman", label: "Journeyman Lineman (Local 1245 – Northern CA / Nevada) — 2028-08-02 to 2028-08-08; effective 2026-06-01 [rate period]", timeDistance: 1, units: 1, rate: 13353.36, extension: 13353.36, sortOrder: 3, isCustom: true, weeks: 1, unit: "week_per_lineman", noun: "Lineman" },
            ],
          }],
        },
      ],
    }));
    expect(html).toContain("2027 PROJECT ESTIMATE");
    expect(html).toContain("2028 PROJECT ESTIMATE");
    expect(html).not.toContain("Lineman Crew");
    expect(html).toContain("$76,606.58");
    expect(html).toContain("$80,807.80");
  });

  it("leaves an aircraft-only preview unchanged", () => {
    const html = render(preview({
      grandTotal: 46364.04,
      years: [{
        year: 2027, weeks: 1, mobTotal: 0, weeklyTotal: 46364.04, linemanTotal: 0, projectTotal: 46364.04,
        sections: [{
          section: "weekly",
          label: "Customer Project Weekly Rate (Assumes 5-10s)",
          subtotal: 46364.04,
          items: [
            { id: 1, quoteId: 1, year: 2027, section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 46364.04, extension: 46364.04, sortOrder: 1, isCustom: true, weeks: 1, unit: "week" },
          ],
        }],
      }],
    }));
    expect(html).toContain("$46,364.04");
    expect(html).not.toContain("Lineman Crew");
  });

  it("keeps a lineman-only preview in its own crew table", () => {
    const html = render(preview({
      grandTotal: 12364.22,
      years: [{
        year: 2027, weeks: 1, mobTotal: 0, weeklyTotal: 0, linemanTotal: 12364.22, projectTotal: 12364.22,
        sections: [{
          section: "lineman",
          label: "Lineman Crew",
          subtotal: 12364.22,
          items: [
            { id: 3, quoteId: 1, year: 2027, section: "lineman", label: "Journeyman Lineman — 2027-08-02 to 2027-08-08; effective 2026-06-01 [rate period]", timeDistance: 1, units: 1, rate: 12364.22, extension: 12364.22, sortOrder: 1, isCustom: true, weeks: 1, unit: "week_per_lineman", noun: "Lineman" },
          ],
        }],
      }],
    }), { ...quote, excludeAircraft: true, showProjectTotal: true }, true);
    expect(html).toContain("Lineman Crew");
    expect(html).toContain("$12,364.22");
  });
});

describe("QuotePreviewDocument numeric column layout", () => {
  it("keeps Rate and Total amounts on one line with nowrap tabular figures", () => {
    const html = render(preview({
      grandTotal: 1234567.89,
      years: [{
        year: 2027,
        weeks: 1,
        mobTotal: 0,
        weeklyTotal: 1234567.89,
        linemanTotal: 12364.22,
        projectTotal: 1234567.89,
        sections: [{
          section: "weekly",
          label: "Customer Project Weekly Rate (Assumes 5-10s)",
          subtotal: 81843.98,
          items: [
            { id: 1, quoteId: 1, year: 2027, section: "weekly", label: "MD500/530 — Aircraft Weekly Rate all-in", timeDistance: 1, units: 1, rate: 46364.04, extension: 46364.04, sortOrder: 1, isCustom: true, weeks: 1, unit: "week" },
            { id: 2, quoteId: 1, year: 2027, section: "lineman", label: "Journeyman Lineman — 2027-08-02 to 2027-08-08; effective 2026-06-01 [rate period]", timeDistance: 1, units: 1, rate: 12364.22, extension: 12364.22, sortOrder: 2, isCustom: true, weeks: 1, unit: "week_per_lineman", noun: "Lineman" },
            { id: 3, quoteId: 1, year: 2027, section: "weekly", label: "Seven-figure weekly total check", timeDistance: 1, units: 1, rate: 1234567.89, extension: 1234567.89, sortOrder: 3, isCustom: true, weeks: 1, unit: "week" },
          ],
        }],
      }],
    }), { ...quote, showProjectTotal: true }, true);
    expect(html).toContain("table-fixed");
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("w-[42%]");
    expect(html).toContain("w-[20%]");
    expect(html).toContain("w-[16%]");
    expect(html).toContain("$46,364.04");
    expect(html).toContain("$12,364.22");
    expect(html).toContain("$1,234,567.89");
    expect(html).toContain("$81,843.98");
    expect(html).toMatch(/whitespace-nowrap tabular-nums[^>]*>\$46,364\.04/);
    expect(html).toMatch(/whitespace-nowrap tabular-nums[^>]*>\$12,364\.22/);
    expect(html).toMatch(/whitespace-nowrap tabular-nums[^>]*>\$1,234,567\.89/);
  });
});

