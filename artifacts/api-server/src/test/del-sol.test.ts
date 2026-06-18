/**
 * Acceptance test: regenerate the real-world "Del Sol" quote.
 *
 * Proves the tool still reproduces the Del Sol quote after the change-request
 * iteration. Drives the REAL Express route pipeline (supertest) for a
 * no-aircraft quote and asserts the spec outputs exactly:
 *
 *   crew = 3, linemen = 3, trucks = 2 — three line-item sections set to the
 *   exact spec values, then:
 *
 *   1. each line-item total computes exactly
 *   2. the three section subtotals equal $39,996.80 / $15,064.00 / $66,355.20
 *   3. the produced PDF HTML renders all three sections, the Estimate Details
 *      boilerplate, the Terms & Conditions, and both signature blocks
 *      (PM: Ainsley Like; President: Trever Walker)
 *   4. the weekly Per Diem reflects 7 days
 *   5. the "Email to Customer" button does not appear in the frontend
 *   6. "Irby ... (One-Off – Deprecated)" is not selectable in any active
 *      pricing dropdown (deactivated rate schedule + rate set)
 *   7. the Crew tab field reads "Total Crew Size"
 *
 * Plus a unit test for the isolated computeDailyRate() helper.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import supertest from "supertest";
import {
  db,
  pool,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  rateSetsTable,
  quotesTable,
  quoteAircraftTable,
  quoteLineItemsTable,
  quoteLinemanDetailTable,
} from "@workspace/db";
import { eq, inArray, and } from "drizzle-orm";
import router from "../routes/index.js";
import { buildQuotePreview } from "../lib/quotePreview.js";
import { buildHtml } from "../lib/documents.js";
import { computeDailyRate } from "../lib/pricing.js";

// ── Thin test Express app (no session store, auth injected) ───────────────────

const noopLog = {
  info:  () => {},
  warn:  () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  fatal: () => {},
  child: () => noopLog,
};

const ADMIN_USER = {
  id: 0,
  email: "test-del-sol@winco.com",
  name: "Del Sol Test Admin",
  role: "Administrator" as const,
  passwordHash: "",
  active: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    (req as any).currentUser = ADMIN_USER;
    (req as any).log = noopLog;
    next();
  });
  app.use("/api", router);
  return app;
}

const CREW_SIZE     = 3;
const LINEMAN_COUNT = 3;
const TRUCK_COUNT   = 2;
const YEAR          = 2026;

// Expected per-line extension totals (qty × units × rate, rounded to cents).
const EXPECTED = {
  truckMobDemob:   20000.00, // 2000 mi × 2 trucks × $5.00
  perDiemMob:       3408.00, //    4 day × 3 crew  × $284.00
  linemanTravel:   16588.80, //   32 hr × 3 linemen × $172.80
  perDiemWeekly:    5964.00, //    7 day × 3 crew  × $284.00
  onsiteTruck:      7000.00, //  700 mi × 2 trucks × $5.00
  trailerTooling:   2100.00, //    1 wk × 1 × $2,100.00
  foreman:         22118.40, //    1 wk × 1 × $22,118.40
  journeyman:      44236.80, //    1 wk × 2 × $22,118.40
};
const SUBTOTAL = {
  mobdemob: 39996.80,
  weekly:   15064.00,
  lineman:  66355.20,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

let scheduleId = 0;
let quoteId    = 0;
let lineItems: AnyRecord[] = [];
let preview: any = null;
let pdfHtml = "";

const agent = supertest(buildTestApp());

beforeAll(async () => {
  // Mirror boot-time additive DDL (idempotent) so the fixture DB has the
  // columns the routes read/write.
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "exclude_aircraft" boolean NOT NULL DEFAULT false;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "days_per_week" integer NOT NULL DEFAULT 6;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "use_daily_rate" boolean NOT NULL DEFAULT false;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "hours_per_day" integer;`);

  // Minimal rate schedule — the create route requires a rateScheduleId; the
  // line items here are all explicit (custom), so no rate values are needed.
  const [sched] = await db
    .insert(rateSchedulesTable)
    .values({ name: "Del Sol acceptance fixture", isDefault: false, active: true })
    .returning();
  scheduleId = sched.id;

  // Create a no-aircraft quote with the Del Sol crew composition.
  const createRes = await agent.post("/api/quotes").send({
    customer:       "Del Sol acceptance test",
    project:        "Del Sol",
    startYear:      YEAR,
    numYears:       1,
    weeksOnProject: 10,
    crewSize:       CREW_SIZE,
    linemanCount:   LINEMAN_COUNT,
    truckCount:     TRUCK_COUNT,
    pricingPath:    "standard",
    rateScheduleId: scheduleId,
    excludeAircraft: true,
  });
  expect(createRes.status).toBe(201);
  quoteId = createRes.body.quote.id;
  expect(quoteId).toBeGreaterThan(0);

  // Set both customer-facing signature blocks (PM + President).
  await db
    .update(quotesTable)
    .set({
      signatoryLabel:  "Project Manager",
      signatoryName:   "Ainsley Like",
      signatory2Label: "President",
      signatory2Name:  "Trever Walker",
    })
    .where(eq(quotesTable.id, quoteId));

  // Add the EXACT spec line items via the real route.
  const add = (
    section: "mobdemob" | "weekly" | "lineman",
    label: string,
    timeDistance: number,
    units: number,
    rate: number,
  ) =>
    agent
      .post(`/api/quotes/${quoteId}/line-items`)
      .send({ year: YEAR, section, label, timeDistance, units, rate });

  // Mobilization / Demobilization Requirements
  expect((await add("mobdemob", "Truck Mob/Demob",                 2000, TRUCK_COUNT,   5.00)).status).toBe(201);
  expect((await add("mobdemob", "Per Diem / Lodging (mob+demob)",     4, CREW_SIZE,   284.00)).status).toBe(201);
  expect((await add("mobdemob", "Lineman Travel Wages (mob+demob)",  32, LINEMAN_COUNT, 172.80)).status).toBe(201);
  // Customer Project Weekly Rate
  expect((await add("weekly",   "Per Diem / Lodging",                 7, CREW_SIZE,   284.00)).status).toBe(201);
  expect((await add("weekly",   "Onsite Truck Expense",             700, TRUCK_COUNT,   5.00)).status).toBe(201);
  expect((await add("weekly",   "Trailer & Tooling",                  1, 1,          2100.00)).status).toBe(201);
  // Lineman Crew
  expect((await add("lineman",  "Foreman x1 (Local 125 – Portland, OR)",           1, 1, 22118.40)).status).toBe(201);
  expect((await add("lineman",  "Journeyman Lineman x2 (Local 125 – Portland, OR)", 1, 2, 22118.40)).status).toBe(201);

  // Fetch the produced detail + preview.
  const detailRes = await agent.get(`/api/quotes/${quoteId}`);
  expect(detailRes.status).toBe(200);
  lineItems = detailRes.body.lineItems ?? [];

  preview = await buildQuotePreview(quoteId);
  const [quoteRow] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, quoteId))
    .limit(1);
  pdfHtml = buildHtml(quoteRow as any, preview, quoteRow.estimateDetails ?? [], 284, [], quoteRow.termsOverride ?? []);
}, 60_000);

afterAll(async () => {
  if (quoteId) {
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quoteId));
    await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, quoteId));
    await db.delete(quotesTable).where(eq(quotesTable.id, quoteId));
  }
  if (scheduleId) {
    const items = await db
      .select()
      .from(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
    if (items.length) {
      await db.delete(rateScheduleValuesTable).where(
        inArray(rateScheduleValuesTable.scheduleItemId, items.map((i) => i.id)),
      );
      await db.delete(rateScheduleItemsTable).where(
        eq(rateScheduleItemsTable.scheduleId, scheduleId),
      );
    }
    await db.delete(rateSchedulesTable).where(eq(rateSchedulesTable.id, scheduleId));
  }
  await pool.end();
}, 30_000);

function lineBy(section: string, needle: string): AnyRecord | undefined {
  return lineItems.find(
    (l) =>
      l.section === section &&
      String(l.label).toLowerCase().includes(needle.toLowerCase()),
  );
}

describe("Del Sol — assertion 1: each line-item total computes exactly", () => {
  it("Truck Mob/Demob = $20,000.00", () => {
    expect(lineBy("mobdemob", "truck mob/demob")!.extension).toBe(EXPECTED.truckMobDemob);
  });
  it("Per Diem (mob+demob) = $3,408.00", () => {
    expect(lineBy("mobdemob", "per diem")!.extension).toBe(EXPECTED.perDiemMob);
  });
  it("Lineman Travel Wages = $16,588.80", () => {
    expect(lineBy("mobdemob", "lineman travel wages")!.extension).toBe(EXPECTED.linemanTravel);
  });
  it("Weekly Per Diem = $5,964.00", () => {
    expect(lineBy("weekly", "per diem")!.extension).toBe(EXPECTED.perDiemWeekly);
  });
  it("Onsite Truck Expense = $7,000.00", () => {
    expect(lineBy("weekly", "onsite truck")!.extension).toBe(EXPECTED.onsiteTruck);
  });
  it("Trailer & Tooling = $2,100.00", () => {
    expect(lineBy("weekly", "trailer & tooling")!.extension).toBe(EXPECTED.trailerTooling);
  });
  it("Foreman x1 = $22,118.40", () => {
    expect(lineBy("lineman", "foreman")!.extension).toBe(EXPECTED.foreman);
  });
  it("Journeyman x2 = $44,236.80", () => {
    expect(lineBy("lineman", "journeyman")!.extension).toBe(EXPECTED.journeyman);
  });
});

describe("Del Sol — assertion 2: section subtotals exact", () => {
  it("section subtotals in the preview equal the spec values", () => {
    const yr = preview.years[0];
    const sub = (s: string) => yr.sections.find((x: any) => x.section === s)?.subtotal;
    expect(sub("mobdemob")).toBe(SUBTOTAL.mobdemob);
    expect(sub("weekly")).toBe(SUBTOTAL.weekly);
    expect(sub("lineman")).toBe(SUBTOTAL.lineman);
  });
});

describe("Del Sol — assertion 3: PDF renders sections, boilerplate, signatures", () => {
  it("renders all three section labels", () => {
    expect(pdfHtml).toContain("Mobilization / Demobilization Requirements");
    expect(pdfHtml).toContain("Customer Project Weekly Rate");
    expect(pdfHtml).toContain("Lineman Crew");
  });
  it("renders the Estimate Details boilerplate and Terms & Conditions", () => {
    expect(pdfHtml).toContain("Estimate Details");
    expect(pdfHtml).toContain("Terms &amp; Conditions");
  });
  it("renders both signature blocks (PM Ainsley Like; President Trever Walker)", () => {
    expect(pdfHtml).toContain("Ainsley Like");
    expect(pdfHtml).toContain("Project Manager");
    expect(pdfHtml).toContain("Trever Walker");
    expect(pdfHtml).toContain("President");
  });
  it("preserves the Mob/Demob subtotal label '(per week)'", () => {
    expect(pdfHtml).toContain("(per week)");
  });
});

describe("Del Sol — assertion 4: weekly Per Diem reflects 7 days", () => {
  it("weekly per diem timeDistance = 7", () => {
    expect(lineBy("weekly", "per diem")!.timeDistance).toBe(7);
  });
});

describe("Del Sol — assertions 5 & 7: frontend labels", () => {
  const workspaceSrc = readFileSync(
    fileURLToPath(new URL("../../../winco-quote-builder/src/pages/quotes/quote-workspace.tsx", import.meta.url)),
    "utf8",
  );

  it("does not render an 'Email to Customer' / send-to-customer control", () => {
    expect(workspaceSrc).not.toContain("Email to Customer");
    expect(workspaceSrc).not.toContain("handleSendToCustomer");
    expect(workspaceSrc).not.toContain("useEmailQuote");
  });
  it("the Download control is still present", () => {
    expect(workspaceSrc).toContain("handleDownloadDoc");
    expect(workspaceSrc).toContain('title="Download"');
  });
  it("the crew field reads 'Total Crew Size'", () => {
    expect(workspaceSrc).toContain("Total Crew Size");
  });
});

describe("Del Sol — assertion 6: Irby is not selectable in active dropdowns", () => {
  // The real deprecated Irby rows are identified by the "(One-Off – Deprecated)"
  // suffix. (Other golden tests insert their own active "Irby ..." FIXTURE
  // schedules — those are unrelated and must not be matched here.)
  const DEPRECATED_SUFFIX = "(One-Off – Deprecated)";

  it("no ACTIVE rate schedule carries the deprecated Irby label", async () => {
    const active = await db
      .select()
      .from(rateSchedulesTable)
      .where(eq(rateSchedulesTable.active, true));
    expect(active.some((s) => s.name.includes(DEPRECATED_SUFFIX))).toBe(false);
  });
  it("no ACTIVE rate set carries the deprecated Irby label", async () => {
    const active = await db
      .select()
      .from(rateSetsTable)
      .where(eq(rateSetsTable.active, true));
    expect(active.some((s) => s.name.includes(DEPRECATED_SUFFIX))).toBe(false);
  });
  it("the real Irby rate schedule + rate set are deactivated and labelled", async () => {
    const schedules = await db.select().from(rateSchedulesTable);
    const irbySchedules = schedules.filter(
      (s) => /irby/i.test(s.name) && s.name.includes(DEPRECATED_SUFFIX),
    );
    expect(irbySchedules.length).toBeGreaterThan(0);
    for (const row of irbySchedules) expect(row.active).toBe(false);

    const sets = await db.select().from(rateSetsTable);
    const irbySets = sets.filter(
      (s) => /irby/i.test(s.name) && s.name.includes(DEPRECATED_SUFFIX),
    );
    expect(irbySets.length).toBeGreaterThan(0);
    for (const row of irbySets) expect(row.active).toBe(false);
  });
});

describe("weekly schedule label — hoursPerDay drives 'Assumes N-Ms' without a lineman snapshot", () => {
  let labelQuoteId = 0;

  beforeAll(async () => {
    // A manually-built quote (no lineman builder, hence no schedule snapshot).
    const createRes = await agent.post("/api/quotes").send({
      customer: "Schedule label fixture",
      project: "Schedule label",
      startYear: YEAR,
      numYears: 1,
      weeksOnProject: 10,
      pricingPath: "standard",
      rateScheduleId: scheduleId,
      excludeAircraft: true,
      daysPerWeek: 7,
      hoursPerDay: 12,
      useDailyRate: false,
    });
    expect(createRes.status).toBe(201);
    labelQuoteId = createRes.body.quote.id;
    // Need at least one weekly line so the section (and its label) renders.
    const addRes = await agent.post(`/api/quotes/${labelQuoteId}/line-items`).send({
      year: YEAR,
      section: "weekly",
      label: "Trailer & Tooling",
      timeDistance: 1,
      units: 1,
      rate: 2100,
      unit: "week",
    });
    expect(addRes.status).toBe(201);
  });

  it("create persists hoursPerDay and the weekly label reads 'Assumes 7-12s'", async () => {
    const detail = await agent.get(`/api/quotes/${labelQuoteId}`);
    expect(detail.body.quote.hoursPerDay).toBe(12);
    expect(detail.body.quote.daysPerWeek).toBe(7);
    const p = await buildQuotePreview(labelQuoteId);
    const weekly = p!.years[0].sections.find((s: any) => s.section === "weekly")!;
    expect(weekly.label).toContain("Assumes 7-12s");
  });

  it("duplicating the quote preserves daysPerWeek / hoursPerDay / useDailyRate and the label", async () => {
    const dupRes = await agent.post(`/api/quotes/${labelQuoteId}/duplicate`);
    expect(dupRes.status).toBe(201);
    const dupId = dupRes.body.quote.id;
    expect(dupRes.body.quote.hoursPerDay).toBe(12);
    expect(dupRes.body.quote.daysPerWeek).toBe(7);
    expect(dupRes.body.quote.useDailyRate).toBe(false);
    const p = await buildQuotePreview(dupId);
    const weekly = p!.years[0].sections.find((s: any) => s.section === "weekly")!;
    expect(weekly.label).toContain("Assumes 7-12s");
  });

  it("duplicating a lineman-built quote preserves the schedule snapshot (and its derived label)", async () => {
    // A quote whose label comes from a lineman schedule snapshot, NOT the
    // quote-level daysPerWeek/hoursPerDay (left at defaults so the fallback
    // would yield 6-10s if the snapshot were dropped on copy).
    const createRes = await agent.post("/api/quotes").send({
      customer: "Snapshot fixture",
      project: "Snapshot",
      startYear: YEAR,
      numYears: 1,
      weeksOnProject: 10,
      pricingPath: "standard",
      rateScheduleId: scheduleId,
      excludeAircraft: true,
    });
    expect(createRes.status).toBe(201);
    const srcId = createRes.body.quote.id;

    const [detail] = await db
      .insert(quoteLinemanDetailTable)
      .values({
        quoteId: srcId,
        localId: 0,
        classificationId: 0,
        qty: 1,
        scheduleSnapshot: { wdHrs: 12, wdDays: 7, satHrs: 0, sunHrs: 0, holHrs: 0, weeks: 10 },
        costPerHr: 100,
        sellPerHr: 150,
        weeklyCost: 4000,
        weeklySell: 6000,
        realizedMargin: 0.3333,
      })
      .returning();
    await agent.post(`/api/quotes/${srcId}/line-items`).send({
      year: YEAR,
      section: "lineman",
      label: "Foreman",
      timeDistance: 1,
      units: 1,
      rate: 6000,
      unit: "week",
      sourceNote: `lineman-detail:${detail.id}`,
    });
    // A weekly line so the weekly section (whose label reads the snapshot) renders.
    await agent.post(`/api/quotes/${srcId}/line-items`).send({
      year: YEAR,
      section: "weekly",
      label: "Trailer & Tooling",
      timeDistance: 1,
      units: 1,
      rate: 2100,
      unit: "week",
    });

    // Source quote already reads the snapshot.
    const srcPreview = await buildQuotePreview(srcId);
    const srcWeekly = srcPreview!.years[0].sections.find((s: any) => s.section === "weekly")!;
    expect(srcWeekly.label).toContain("Assumes 7-12s");

    // Duplicate and confirm the snapshot survived the copy.
    const dupRes = await agent.post(`/api/quotes/${srcId}/duplicate`);
    expect(dupRes.status).toBe(201);
    const dupId = dupRes.body.quote.id;
    const dupDetails = await db
      .select()
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, dupId));
    expect(dupDetails.length).toBe(1);
    expect(dupDetails[0].scheduleSnapshot).toMatchObject({ wdHrs: 12, wdDays: 7 });
    const dupPreview = await buildQuotePreview(dupId);
    const dupWeekly = dupPreview!.years[0].sections.find((s: any) => s.section === "weekly")!;
    expect(dupWeekly.label).toContain("Assumes 7-12s");
  });

  it("a quote with no hoursPerDay falls back to the legacy 'Assumes 6-10s' default", async () => {
    const createRes = await agent.post("/api/quotes").send({
      customer: "Legacy label fixture",
      project: "Legacy label",
      startYear: YEAR,
      numYears: 1,
      weeksOnProject: 10,
      pricingPath: "standard",
      rateScheduleId: scheduleId,
      excludeAircraft: true,
    });
    expect(createRes.status).toBe(201);
    const id = createRes.body.quote.id;
    await agent.post(`/api/quotes/${id}/line-items`).send({
      year: YEAR,
      section: "weekly",
      label: "Trailer & Tooling",
      timeDistance: 1,
      units: 1,
      rate: 2100,
      unit: "week",
    });
    const p = await buildQuotePreview(id);
    const weekly = p!.years[0].sections.find((s: any) => s.section === "weekly")!;
    expect(weekly.label).toContain("Assumes 6-10s");
  });
});

describe("computeDailyRate unit", () => {
  it("daily rate = weekly + hourly × 5, rounded to cents", () => {
    expect(computeDailyRate(50710.80, 1182.30)).toBe(56622.30);
    expect(computeDailyRate(0, 0)).toBe(0);
    expect(computeDailyRate(100, 10)).toBe(150);
    // rounding to two decimals
    expect(computeDailyRate(0, 0.333)).toBe(1.67);
  });
});
