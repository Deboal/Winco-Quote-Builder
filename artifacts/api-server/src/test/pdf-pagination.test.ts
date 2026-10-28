import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { QuoteRow } from "@workspace/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHtml, generatePdf } from "../lib/documents";
import { ObjectStorageService } from "../lib/objectStorage";

type Preview = Parameters<typeof buildHtml>[1];
const quote = {
  id: 162, customer: "Pagination customer", project: "Pagination verification",
  startYear: 2026, dailyQuote: false, showProjectTotal: true,
  customerLogoPath: null, signatoryName: "Test Signer", signatoryTitle: "Estimator",
  signatory2Name: "Second Signer", signatory2Title: "President", signatory2Entity: "Test Company",
} as QuoteRow;
const outputDir = mkdtempSync(join(tmpdir(), "winco-pagination-"));

function fixture(count: number): Preview {
  return {
    projectWeeks: 2, grandTotal: count * 200,
    years: [{
      year: 2026, weeks: 2, mobTotal: 0, weeklyTotal: count * 200,
      linemanTotal: 0, projectTotal: count * 200,
      sections: [{
        section: "weekly", label: "Aircraft Weekly Pricing Assumes 6-10s",
        subtotal: count * 100,
        items: Array.from({ length: count }, (_, i) => ({
          label: `ITEM-${String(i + 1).padStart(3, "0")}`,
          timeDistance: 1, units: 1, rate: 100, extension: 100, unit: "hr",
        })),
      }],
    }],
  };
}

async function render(name: string, preview: Preview, overrides: Partial<QuoteRow> = {}, terms = ["TERM-START Customer terms apply."]) {
  let pdf: Buffer | undefined;
  vi.spyOn(ObjectStorageService.prototype, "uploadObjectBytes").mockImplementation(async (_name, bytes) => {
    pdf = Buffer.from(bytes);
    return "/objects/test.pdf";
  });
  await generatePdf({ ...quote, ...overrides }, preview, ["Estimate details."], 284, [], terms);
  const path = join(outputDir, `${name}.pdf`);
  writeFileSync(path, pdf!);
  console.info(`Pagination PDF: ${path}`);
  const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
  return { text, pages: text.split("\f").filter(p => p.trim()) };
}

afterEach(() => vi.restoreAllMocks());

describe("rendered PDF pagination", () => {
  it("preserves long project metadata with the new header and numbered footer", async () => {
    const { text, pages } = await render("long-metadata", fixture(2), {
      quoteNumber: "STYLE-REVIEW",
      project: "PROJECT-START " + "Long customer project name ".repeat(40) + " PROJECT-END",
      workProcedure: "PROCEDURE-START " + "Long procedure description ".repeat(60) + " PROCEDURE-END",
    });
    for (const marker of ["PROJECT-START", "PROJECT-END", "PROCEDURE-START", "PROCEDURE-END"]) expect(text).toContain(marker);
    pages.forEach((page, i) => expect(page).toMatch(new RegExp(`STYLE-REVIEW\\\\s*\\\\|\\\\s*${i + 1}\\\\s*/\\\\s*${pages.length}`.replaceAll("\\\\", "\\"))));
  });
  it("prints a long table's items in order and its totals only once, after the last item", async () => {
    const { text, pages } = await render("long-weekly", fixture(65));
    expect(pages.length).toBeGreaterThan(1);
    let previous = -1;
    for (let i = 1; i <= 65; i++) {
      const label = `ITEM-${String(i).padStart(3, "0")}`;
      expect(text.split(label)).toHaveLength(2);
      expect(text.indexOf(label)).toBeGreaterThan(previous);
      previous = text.indexOf(label);
    }
    expect(text.match(/Estimated Weekly Total/g)).toHaveLength(1);
    expect(text.match(/× 2 weeks on project/g)).toHaveLength(1);
    expect(text.indexOf("Estimated Weekly Total")).toBeGreaterThan(previous);
    expect(text.match(/Estimated Project Total/g)).toHaveLength(1);
    expect(pages.find(p => p.includes("ITEM-065"))).toContain("Estimated Weekly Total");
    expect(pages.filter(p => p.includes("ITEM-")).every(p => p.includes("Aircraft Weekly Pricing"))).toBe(true);
  });

  it("allows terms and signatures to follow a short quote on the same page", async () => {
    const { pages, text } = await render("short-weekly", fixture(2));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("TERM-START");
    expect(text).toContain("Test Signer");
  });

  it("keeps the sixth item with its total when a six-row quote crosses a page", async () => {
    const preview = fixture(6);
    preview.years[0].sections[0].items.forEach(item => {
      item.label += " Description of customer equipment and flight requirements.".repeat(10);
    });
    const { text, pages } = await render("six-row-boundary", preview);
    expect(pages.length).toBeGreaterThan(1);
    expect(text.match(/Estimated Weekly Total/g)).toHaveLength(1);
    expect(text.indexOf("Estimated Weekly Total")).toBeGreaterThan(text.indexOf("ITEM-006"));
    expect(pages.find(p => p.includes("ITEM-006"))).toContain("Estimated Weekly Total");
    for (let i = 1; i <= 6; i++) {
      expect(text.split(`ITEM-00${i}`)).toHaveLength(2);
    }
  });

  it("handles multi-year and multi-aircraft pricing, daily and hidden-total modes", async () => {
    const preview = fixture(6);
    preview.years[0].sections[0].items.forEach((item, i) => {
      item.label += ` Helicopter ${i % 2 ? "B" : "A"}`;
    });
    preview.years.push({ ...structuredClone(preview.years[0]), year: 2027 });
    const multi = await render("multi-year", preview);
    expect(multi.text.match(/Estimated Weekly Total/g)).toHaveLength(2);
    expect(multi.text.match(/Estimated Project Total/g)).toHaveLength(2);
    expect(multi.text.indexOf("Estimated Project Total (2026")).toBeLessThan(multi.text.indexOf("2027 PROJECT ESTIMATE"));
    const daily = await render("daily-hidden", fixture(6), { dailyQuote: true, billableDays: 2, showProjectTotal: false });
    expect(daily.text.match(/Estimated Total/g)).toHaveLength(1);
    expect(daily.text).not.toMatch(/per week|weeks on project|Estimated Project Total/);
  });

  it("flows rate-only tables, oversized descriptions and long terms without losing text", async () => {
    const preview = fixture(45);
    preview.years[0].sections[0].section = "eu_rate";
    preview.years[0].sections[0].label = "Exclusive Use Rates";
    preview.years[0].sections[0].items[0].label = "LONG-START " + "authored description ".repeat(600) + " LONG-END";
    const terms = Array.from({ length: 60 }, (_, i) => `TERM-${i} ` + "Customer contract wording. ".repeat(12));
    const { text, pages } = await render("exclusive-long", preview, { showProjectTotal: false }, terms);
    expect(pages.length).toBeGreaterThan(3);
    expect(text).toContain("LONG-START");
    expect(text).toContain("LONG-END");
    expect(text).toContain("ITEM-045");
    expect(text).toContain("TERM-59");
    expect(text).toContain("Test Signer");
    expect(text).not.toContain("Estimated Weekly Total");
    expect(text).not.toContain("Estimated Project Total");
    expect(pages.find(p => p.includes("Terms & Conditions"))).toContain("TERM-0");
    expect(pages.find(p => p.includes("Test Signer"))).toContain("TERM-59");
    expect(pages.find(p => p.includes("Test Signer"))).toContain("Second Signer");
  });

  it("keeps a manageable six-row section intact and standard terms with both signatures", async () => {
    const preview = fixture(6);
    // Ross's boundary: pricing following the complete project header.
    preview.years[0].sections[0].items[5].label = "Trailer & Tooling";
    preview.years[0].sections.unshift({
      section: "mobdemob", label: "Mobilization / Demobilization Requirements",
      subtotal: 400, items: Array.from({ length: 4 }, (_, i) => ({
        label: `MOB-${i}`, timeDistance: 1, units: 1, rate: 100, extension: 100,
      })),
    });
    const { pages, text } = await render("ross-boundary", preview, {}, []);
    const weeklyPage = pages.find(p => p.includes("ITEM-001"))!;
    expect(weeklyPage).toContain("Trailer & Tooling");
    expect(weeklyPage).toContain("Estimated Weekly Total");
    const signaturePage = pages.find(p => p.includes("Test Signer"))!;
    expect(signaturePage).toContain("Terms & Conditions");
    expect(signaturePage).toContain("FAA permits");
    expect(signaturePage).toContain("Second Signer");
    expect(text.match(/Estimated Weekly Total/g)).toHaveLength(1);
  });

  it("coalesces year and first-section breaks, clears them, and ignores obsolete keys", async () => {
    const preview = fixture(2);
    preview.years.push({ ...structuredClone(preview.years[0]), year: 2027 });
    const auto = await render("break-auto", preview);
    const first = await render("break-year", preview, { pageBreaks: ["2027:year"] });
    const both = await render("break-both", preview, { pageBreaks: ["2027:year", "2027:weekly", "2030:lineman"] });
    expect(both.pages).toEqual(first.pages);
    expect(both.pages.findIndex(p => p.includes("2027 PROJECT ESTIMATE"))).toBeGreaterThan(
      both.pages.findIndex(p => p.includes("2026 PROJECT ESTIMATE")));
    expect(both.pages.every(p => p.includes("ITEM-") || p.includes("Terms & Conditions"))).toBe(true);
    const reset = await render("break-reset", preview, { pageBreaks: [] });
    expect(reset.pages).toEqual(auto.pages);
    expect(both.text.match(/Estimated Project Total/g)).toHaveLength(2);
  });

  it("applies a later-section break without moving the earlier section or adding an empty page", async () => {
    const preview = fixture(2);
    preview.years[0].sections.unshift({
      section: "mobdemob", label: "Mob Section", subtotal: 100,
      items: [{ label: "MOB-ONLY", timeDistance: 1, units: 1, rate: 100, extension: 100 }],
    });
    const { pages } = await render("section-break", preview, { pageBreaks: ["2026:weekly"] });
    expect(pages.findIndex(p => p.includes("MOB-ONLY"))).toBeLessThan(pages.findIndex(p => p.includes("ITEM-001")));
    expect(pages[0]).toContain("2026 PROJECT ESTIMATE");
    expect(pages.every(p => p.includes("MOB-ONLY") || p.includes("ITEM-") || p.includes("Terms & Conditions"))).toBe(true);
  });

  it("keeps meaningful final text with signatures even for a single oversized term", async () => {
    const terms = ["OVERSIZED-TERM-START " + "Unchanged contract wording remains applicable. ".repeat(650) + " OVERSIZED-TERM-END"];
    const { text, pages } = await render("oversized-term", fixture(2), {}, terms);
    expect(text.match(/OVERSIZED-TERM-START/g)).toHaveLength(1);
    expect(text.match(/OVERSIZED-TERM-END/g)).toHaveLength(1);
    const last = pages.find(p => p.includes("Test Signer"))!;
    expect(last).toContain("Unchanged contract wording");
    expect(last).toContain("OVERSIZED-TERM-END");
    expect(last).toContain("Second Signer");
  });

  it("preserves disabled signer behavior and a three-quarter-inch signing area", async () => {
    const html = buildHtml({ ...quote, signatoryName: null, signatoryLabel: "Stale Role", signatory2Name: null }, fixture(1), [], 284, []);
    expect(html).not.toContain("Stale Role");
    expect(html).toContain("padding-top: 0.75in");
    const { text } = await render("empty-signers", fixture(1), { signatoryName: null, signatoryLabel: "Stale Role", signatory2Name: null });
    expect(text).not.toContain("Stale Role");
    expect(text).not.toContain("Test Signer");
    expect(text).not.toContain("Second Signer");
  });
});
