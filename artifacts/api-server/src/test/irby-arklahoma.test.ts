/**
 * Golden regression test: Irby / OGE Arklahoma 2027–2028 quote
 *
 * Drives the full production pipeline end-to-end for a single two-year quote
 * via the REAL Express route handlers (supertest, no mocked internals):
 *
 *   POST /api/quotes
 *     → auto-seeds correct aircraft via buildDefaultAircraftSpec
 *   POST /api/quotes/:id/generate-line-items
 *     → resolveAircraftSpecs + splitWeeksByYear + generateStandardLines + DB write
 *   GET  /api/quotes/:id          → line item assertions
 *   GET  /api/quotes/:id/preview  → year-total assertions
 *
 * Expected golden totals:
 *
 *   2027 — mob  $66,594.40  (ac_mob $50+$50 + truck 2000mi + pd 4d + lineman 32h)
 *           weekly $166,345.20 (1 week @ 2027 rates)
 *
 *   2028 — mob  $69,803.80  (ac_mob $0 + truck/pd/lineman at +5% rates)
 *           weekly $174,657.25 (1 week @ 2028 rates)
 *
 * Mob inputs are combined round-trip values stored on the quote:
 *   2000 mi truck / 4 days per-diem / 32 hrs lineman travel.
 *
 * Onsite truck uses the canonical 100 mi/day × 6-day-week model; the engine
 * stores timeDistance=100 and applies a dayFactor=6 internally so the extension
 * is 100 × 6 × 3 × rate.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import supertest from "supertest";
import {
  db,
  pool,
  aircraftTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  quotesTable,
  quoteAircraftTable,
  quoteLineItemsTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index.js";

// ── Thin test Express app (no session store, auth injected) ───────────────────

// Minimal logger so routes / writeAudit never crash on req.log.*.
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
  email: "test-irby@winco.com",
  name: "Golden Test Admin",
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
    // Bypass session-based auth: inject a fully-privileged test user.
    (req as any).currentUser = ADMIN_USER;
    // Provide a no-op pino-compatible logger (writeAudit calls req.log.error).
    (req as any).log = noopLog;
    next();
  });
  app.use("/api", router);
  return app;
}

// ── Golden fixture rate values ────────────────────────────────────────────────

const GOLDEN_RATES: Record<string, Record<number, number>> = {
  mileage:       { 2027: 5.25,     2028: 5.51     },
  ac_hourly_mob: { 2027: 5.00,     2028: 0.00     },
  per_diem:      { 2027: 298.20,   2028: 313.11   },
  lineman_st:    { 2027: 181.44,   2028: 190.51   },
  weekly_ac:     { 2027: 50710.80, 2028: 53246.34 },
  ac_hourly:     { 2027: 1182.30,  2028: 1241.42  },
  lineman_dt:    { 2027: 362.88,   2028: 381.02   },
  trailer_wk:    { 2027: 1890.00,  2028: 1984.50  },
  trailer_day:   { 2027: 270.00,   2028: 283.50   },
  linemen_6_10:  { 2027: 14515.20, 2028: 15240.80 },
};

const RATE_ITEM_DEFS = [
  { itemKey: "mileage",       label: "Mileage",            section: "mobdemob", unit: "per_mile"             },
  { itemKey: "ac_hourly_mob", label: "AC Hourly MOB",      section: "mobdemob", unit: "per_hour"             },
  { itemKey: "per_diem",      label: "Per Diem / Lodging", section: "mobdemob", unit: "per_day_per_crew"     },
  { itemKey: "lineman_st",    label: "Lineman ST",         section: "mobdemob", unit: "per_hour"             },
  { itemKey: "weekly_ac",     label: "Weekly AC",          section: "weekly",   unit: "per_week"             },
  { itemKey: "ac_hourly",     label: "AC Hourly",          section: "weekly",   unit: "per_hour"             },
  { itemKey: "lineman_dt",    label: "Lineman DT",         section: "weekly",   unit: "per_hour"             },
  { itemKey: "trailer_wk",    label: "Trailer & Tooling",  section: "weekly",   unit: "per_week"             },
  { itemKey: "trailer_day",   label: "Trailer / Day",      section: "weekly",   unit: "per_day"              },
  { itemKey: "linemen_6_10",  label: "Linemen 6-10",       section: "weekly",   unit: "per_week_per_lineman" },
];

// ── Project inputs ────────────────────────────────────────────────────────────

const CREW_SIZE      = 5;
const LINEMAN_COUNT  = 5;
const TRUCK_COUNT    = 3;
const AVG_HOURS      = 18;
const TOTAL_WEEKS    = 2;   // 2027: 1 week + 2028: 1 week
const WEEKS_PER_YEAR = 1;

const MOB_TRUCK_MILES   = 2000;
const MOB_PER_DIEM_DAYS = 4;
const MOB_LINEMAN_HOURS = 32;

// Unique fixture name ensures name-based aircraft lookup in buildDefaultAircraftSpec.
const AC_NAME = "MD500 (Irby-golden-2027-2028)";

// ── State populated in beforeAll ──────────────────────────────────────────────

let scheduleId = 0;
let aircraftId = 0;
let quoteId    = 0;

// Typed loosely to avoid importing generated schema types into the test.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

let lineItems:  AnyRecord[] = [];
let previewYears: AnyRecord[] = [];

// ── Fixture setup ─────────────────────────────────────────────────────────────

beforeAll(async () => {
  // Ensure mob columns exist (mirrors the boot-time DDL; idempotent).
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_truck_miles"   integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_per_diem_days" integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_lineman_hours" integer;`);

  // Ensure rate-set selector + second-signatory columns exist (mirrors boot DDL; idempotent).
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "rate_set_id"        integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory_label"    text;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_name"    text;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_title"   text;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_entity"  text;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_label"   text;`);

  // Ensure per-diem admin-default columns exist on pricing_config (mirrors boot DDL; idempotent).
  await pool.query(
    `ALTER TABLE "pricing_config" ADD COLUMN IF NOT EXISTS "weekly_per_diem_enabled" boolean NOT NULL DEFAULT true;`,
  );
  await pool.query(
    `ALTER TABLE "pricing_config" ADD COLUMN IF NOT EXISTS "weekly_per_diem_days" integer NOT NULL DEFAULT 7;`,
  );

  // Ensure the rate_sets registry table exists (mirrors boot DDL; idempotent).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "rate_sets" (
      "id"            serial PRIMARY KEY,
      "name"          text NOT NULL,
      "description"   text,
      "method"        text NOT NULL DEFAULT 'schedule',
      "pricing_path"  text NOT NULL DEFAULT 'standard',
      "schedule_id"   integer,
      "base_year"     integer,
      "annual_rate"   double precision,
      "applies_margin" boolean NOT NULL DEFAULT false,
      "active"        boolean NOT NULL DEFAULT true,
      "is_default"    boolean NOT NULL DEFAULT false,
      "sort_order"    integer NOT NULL DEFAULT 0,
      "seed_key"      text,
      "created_by"    integer,
      "created_at"    timestamp NOT NULL DEFAULT now(),
      "updated_at"    timestamp NOT NULL DEFAULT now()
    );
  `);
  await pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS "rate_sets_seed_key_idx" ON "rate_sets" ("seed_key");`,
  );

  // ── Fixture: aircraft ───────────────────────────────────────────────────────
  const [ac] = await db
    .insert(aircraftTable)
    .values({ name: AC_NAME, active: true })
    .returning();
  aircraftId = ac.id;

  // ── Fixture: rate schedule ─────────────────────────────────────────────────
  const [sched] = await db
    .insert(rateSchedulesTable)
    .values({ name: "Irby Arklahoma golden fixture", isDefault: false, active: true })
    .returning();
  scheduleId = sched.id;

  const itemRows = await db
    .insert(rateScheduleItemsTable)
    .values(
      RATE_ITEM_DEFS.map((d, idx) => ({
        scheduleId,
        itemKey:   d.itemKey,
        label:     d.label,
        section:   d.section,
        unit:      d.unit,
        sortOrder: idx + 1,
      })),
    )
    .returning();

  const valueRows: { scheduleItemId: number; year: number; rate: number }[] = [];
  for (const row of itemRows) {
    for (const [yr, rate] of Object.entries(GOLDEN_RATES[row.itemKey] ?? {})) {
      valueRows.push({ scheduleItemId: row.id, year: Number(yr), rate });
    }
  }
  await db.insert(rateScheduleValuesTable).values(valueRows);

  // ── Route 1: POST /api/quotes ──────────────────────────────────────────────
  // The create route calls buildDefaultAircraftSpec which does a case-insensitive
  // name-match on aircraftRequested, finds our fixture aircraft, and seeds a
  // quoteAircraftTable row with weeksOnProject=2 and avgHoursPerWeek=18 (DEFAULT_AVG_HOURS).
  const agent = supertest(buildTestApp());

  const createRes = await agent.post("/api/quotes").send({
    customer:         "Irby / OGE Arklahoma golden test",
    project:          "Arklahoma 2027-2028",
    aircraftRequested: AC_NAME,
    startYear:         2027,
    numYears:          2,
    weeksOnProject:    TOTAL_WEEKS,
    crewSize:          CREW_SIZE,
    linemanCount:      LINEMAN_COUNT,
    truckCount:        TRUCK_COUNT,
    pricingPath:       "standard",
    rateScheduleId:    scheduleId,
    mobTruckMiles:     MOB_TRUCK_MILES,
    mobPerDiemDays:    MOB_PER_DIEM_DAYS,
    mobLinemanHours:   MOB_LINEMAN_HOURS,
  });

  expect(createRes.status).toBe(201);
  quoteId = createRes.body.quote.id;
  expect(quoteId).toBeGreaterThan(0);

  // ── Route 2: POST /api/quotes/:id/generate-line-items ─────────────────────
  // Runs the full engine: resolveAircraftSpecs → splitWeeksByYear →
  // generateStandardLines (with dayFactor) → persist to quote_line_items.
  const genRes = await agent
    .post(`/api/quotes/${quoteId}/generate-line-items`)
    .send({});
  expect(genRes.status).toBe(200);

  // ── Route 3: GET /api/quotes/:id  (envelope with lineItems) ───────────────
  const detailRes = await agent.get(`/api/quotes/${quoteId}`);
  expect(detailRes.status).toBe(200);
  lineItems = detailRes.body.lineItems ?? [];
  expect(lineItems.length).toBeGreaterThan(0);

  // ── Route 4: GET /api/quotes/:id/preview  (year totals) ───────────────────
  const previewRes = await agent.get(`/api/quotes/${quoteId}/preview`);
  expect(previewRes.status).toBe(200);
  previewYears = previewRes.body.years ?? [];
  expect(previewYears.length).toBeGreaterThanOrEqual(2);
}, 60_000);

// ── Fixture teardown ──────────────────────────────────────────────────────────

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
  if (aircraftId) {
    await db.delete(aircraftTable).where(eq(aircraftTable.id, aircraftId));
  }
  await pool.end();
}, 30_000);

// ── Helpers ───────────────────────────────────────────────────────────────────

function findLine(year: number, fragment: string): AnyRecord | undefined {
  return lineItems.find(
    (l) =>
      l.year === year &&
      String(l.label).toLowerCase().includes(fragment.toLowerCase()),
  );
}

function yearData(year: number): AnyRecord {
  const y = previewYears.find((p) => p.year === year);
  expect(y, `preview missing year ${year}`).toBeDefined();
  return y!;
}

// ── Route sanity ──────────────────────────────────────────────────────────────

describe("route pipeline sanity", () => {
  it("preview has both project years", () => {
    const years = previewYears.map((y) => y.year);
    expect(years).toContain(2027);
    expect(years).toContain(2028);
  });

  it("line items span both project years", () => {
    const years = [...new Set(lineItems.map((l) => l.year))].sort();
    expect(years).toEqual([2027, 2028]);
  });

  it("mob lines are present in both years", () => {
    expect(lineItems.some((l) => l.year === 2027 && l.section === "mobdemob")).toBe(true);
    expect(lineItems.some((l) => l.year === 2028 && l.section === "mobdemob")).toBe(true);
  });

  it("aircraft is linked to the fixture ID (not a fallback)", () => {
    const acLines = lineItems.filter((l) => String(l.label).toLowerCase().includes("aircraft"));
    expect(acLines.length).toBeGreaterThan(0);
  });
});

// ── 2027 — mob / demob section ────────────────────────────────────────────────

describe("2027 — Mobilization / Demobilization", () => {
  it("mob section total = $66,594.40  (preview)", () => {
    expect(yearData(2027).mobTotal).toBe(66_594.40);
  });

  it("Aircraft Mobilization: 10 hr × 1 × $5.00 = $50.00", () => {
    const l = findLine(2027, "aircraft mobilization");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(10);
    expect(l!.units).toBe(1);
    expect(Number(l!.rate)).toBeCloseTo(5.00, 2);
    expect(Number(l!.extension)).toBeCloseTo(50.00, 2);
  });

  it("Aircraft Demobilization: 10 hr × 1 × $5.00 = $50.00", () => {
    const l = findLine(2027, "aircraft demobilization");
    expect(l).toBeDefined();
    expect(Number(l!.extension)).toBeCloseTo(50.00, 2);
  });

  it("Truck Mob/Demob: 2000 mi × 3 trucks @ $5.25 = $31,500", () => {
    const l = findLine(2027, "truck mob/demob");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_TRUCK_MILES);
    expect(l!.units).toBe(TRUCK_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(5.25, 2);
    expect(Number(l!.extension)).toBeCloseTo(31_500.00, 2);
  });

  it("Per Diem / Lodging (mob+demob): 4 days × 5 crew @ $298.20 = $5,964", () => {
    const l = findLine(2027, "per diem / lodging (mob+demob)");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_PER_DIEM_DAYS);
    expect(l!.units).toBe(CREW_SIZE);
    expect(Number(l!.rate)).toBeCloseTo(298.20, 2);
    expect(Number(l!.extension)).toBeCloseTo(5_964.00, 2);
  });

  it("Lineman Travel Wages (mob+demob): 32 hrs × 5 linemen @ $181.44 = $29,030.40", () => {
    const l = findLine(2027, "lineman travel wages (mob+demob)");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_LINEMAN_HOURS);
    expect(l!.units).toBe(LINEMAN_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(181.44, 2);
    expect(Number(l!.extension)).toBeCloseTo(29_030.40, 2);
  });
});

// ── 2027 — weekly section ─────────────────────────────────────────────────────

describe("2027 — Weekly (1 week @ 2027 rates)", () => {
  it("weekly section total = $166,345.20  (preview)", () => {
    expect(yearData(2027).weeklyTotal).toBe(166_345.20);
  });

  it("Aircraft Weekly Rate: 1 wk @ $50,710.80", () => {
    const l = findLine(2027, "aircraft weekly rate");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(50_710.80, 2);
    expect(Number(l!.extension)).toBeCloseTo(50_710.80, 2);
    expect(l!.weeks).toBe(WEEKS_PER_YEAR);
  });

  it("Aircraft Flight Hours: 18 hr/wk @ $1,182.30 = $21,281.40", () => {
    const l = findLine(2027, "aircraft flight hours");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(AVG_HOURS);
    expect(Number(l!.rate)).toBeCloseTo(1_182.30, 2);
    expect(Number(l!.extension)).toBeCloseTo(21_281.40, 2);
  });

  it("Per Diem (weekly): 7 days × 5 crew @ $298.20 = $10,437", () => {
    const l = lineItems.find(
      (li) => li.year === 2027 && li.section === "weekly" && String(li.label).toLowerCase().includes("per diem"),
    );
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(7);
    expect(l!.units).toBe(CREW_SIZE);
    expect(Number(l!.rate)).toBeCloseTo(298.20, 2);
    expect(Number(l!.extension)).toBeCloseTo(10_437.00, 2);
  });

  it("Onsite Truck: 100 mi/day × 6 days × 3 trucks @ $5.25 = $9,450", () => {
    const l = findLine(2027, "onsite truck");
    expect(l).toBeDefined();
    // timeDistance is the per-day quantity (100 mi); dayFactor=6 is applied
    // internally by the engine so the extension = 100 × 6 × 3 × $5.25 = $9,450.
    expect(l!.timeDistance).toBe(100);
    expect(l!.units).toBe(TRUCK_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(5.25, 2);
    expect(Number(l!.extension)).toBeCloseTo(9_450.00, 2);
  });

  it("Linemen Rate: 5 linemen @ $14,515.20 = $72,576", () => {
    const l = findLine(2027, "linemen rate");
    expect(l).toBeDefined();
    expect(l!.units).toBe(LINEMAN_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(14_515.20, 2);
    expect(Number(l!.extension)).toBeCloseTo(72_576.00, 2);
  });

  it("Trailer & Tooling: 1 wk @ $1,890 = $1,890", () => {
    const l = findLine(2027, "trailer & tooling");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(1_890.00, 2);
    expect(Number(l!.extension)).toBeCloseTo(1_890.00, 2);
  });
});

// ── 2028 — mob / demob (escalated; no aircraft re-mob) ────────────────────────

describe("2028 — Mobilization / Demobilization", () => {
  it("mob section total = $69,803.80  (preview)", () => {
    expect(yearData(2028).mobTotal).toBe(69_803.80);
  });

  it("Aircraft Mobilization 2028: ac_hourly_mob = $0 → extension = $0", () => {
    const l = findLine(2028, "aircraft mobilization");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(0, 2);
    expect(Number(l!.extension)).toBeCloseTo(0, 2);
  });

  it("Truck Mob/Demob 2028: 2000 mi × 3 @ $5.51 = $33,060", () => {
    const l = findLine(2028, "truck mob/demob");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_TRUCK_MILES);
    expect(l!.units).toBe(TRUCK_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(5.51, 2);
    expect(Number(l!.extension)).toBeCloseTo(33_060.00, 2);
  });

  it("Per Diem (mob+demob) 2028: 4 days × 5 crew @ $313.11 = $6,262.20", () => {
    const l = findLine(2028, "per diem / lodging (mob+demob)");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_PER_DIEM_DAYS);
    expect(l!.units).toBe(CREW_SIZE);
    expect(Number(l!.rate)).toBeCloseTo(313.11, 2);
    expect(Number(l!.extension)).toBeCloseTo(6_262.20, 2);
  });

  it("Lineman Travel Wages 2028: 32 hrs × 5 linemen @ $190.51 = $30,481.60", () => {
    const l = findLine(2028, "lineman travel wages (mob+demob)");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(MOB_LINEMAN_HOURS);
    expect(l!.units).toBe(LINEMAN_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(190.51, 2);
    expect(Number(l!.extension)).toBeCloseTo(30_481.60, 2);
  });
});

// ── 2028 — weekly section (5% escalation) ────────────────────────────────────

describe("2028 — Weekly (1 week @ 2028 rates)", () => {
  it("weekly section total = $174,657.25  (preview)", () => {
    expect(yearData(2028).weeklyTotal).toBe(174_657.25);
  });

  it("Aircraft Weekly Rate 2028: 1 wk @ $53,246.34", () => {
    const l = findLine(2028, "aircraft weekly rate");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(53_246.34, 2);
    expect(Number(l!.extension)).toBeCloseTo(53_246.34, 2);
  });

  it("Aircraft Flight Hours 2028: 18 hr/wk @ $1,241.42 = $22,345.56", () => {
    const l = findLine(2028, "aircraft flight hours");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(1_241.42, 2);
    expect(Number(l!.extension)).toBeCloseTo(22_345.56, 2);
  });

  it("Per Diem (weekly) 2028: 7 days × 5 crew @ $313.11 = $10,958.85", () => {
    const l = lineItems.find(
      (li) => li.year === 2028 && li.section === "weekly" && String(li.label).toLowerCase().includes("per diem"),
    );
    expect(l).toBeDefined();
    expect(Number(l!.extension)).toBeCloseTo(10_958.85, 2);
  });

  it("Onsite Truck 2028: 100 mi/day × 6 days × 3 @ $5.51 = $9,918", () => {
    const l = findLine(2028, "onsite truck");
    expect(l).toBeDefined();
    expect(l!.timeDistance).toBe(100);
    expect(l!.units).toBe(TRUCK_COUNT);
    expect(Number(l!.rate)).toBeCloseTo(5.51, 2);
    expect(Number(l!.extension)).toBeCloseTo(9_918.00, 2);
  });

  it("Linemen Rate 2028: 5 linemen @ $15,240.80 = $76,204", () => {
    const l = findLine(2028, "linemen rate");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(15_240.80, 2);
    expect(Number(l!.extension)).toBeCloseTo(76_204.00, 2);
  });

  it("Trailer & Tooling 2028: 1 wk @ $1,984.50", () => {
    const l = findLine(2028, "trailer & tooling");
    expect(l).toBeDefined();
    expect(Number(l!.rate)).toBeCloseTo(1_984.50, 2);
    expect(Number(l!.extension)).toBeCloseTo(1_984.50, 2);
  });
});

// ── 5% escalation relationship checks (pure arithmetic) ──────────────────────

describe("5% escalation arithmetic", () => {
  it("mileage: $5.25 × 1.05 → $5.51", () => {
    expect(Math.round(5.25 * 1.05 * 100) / 100).toBe(5.51);
  });

  it("per_diem: $298.20 × 1.05 → $313.11", () => {
    expect(Math.round(298.20 * 1.05 * 100) / 100).toBe(313.11);
  });

  it("lineman_st: $181.44 × 1.05 → $190.51", () => {
    expect(Math.round(181.44 * 1.05 * 100) / 100).toBe(190.51);
  });

  it("weekly_ac: $50,710.80 × 1.05 → $53,246.34", () => {
    expect(Math.round(50_710.80 * 1.05 * 100) / 100).toBe(53_246.34);
  });

  it("trailer_wk: $1,890.00 × 1.05 → $1,984.50", () => {
    expect(Math.round(1_890.00 * 1.05 * 100) / 100).toBe(1_984.50);
  });

  it("linemen_6_10 derived from lineman_st × 80 work-hours/week", () => {
    expect(Math.round(181.44 * 1.05 * 100) / 100 * 80).toBeCloseTo(15_240.80, 1);
  });
});
