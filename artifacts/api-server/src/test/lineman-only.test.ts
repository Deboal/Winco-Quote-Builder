/**
 * Regression test: lineman-only (no aircraft) quote
 *
 * Drives the real Express route pipeline for a quote created with
 * `excludeAircraft: true`:
 *
 *   POST /api/quotes
 *     → create route must NOT seed any default aircraft
 *   POST /api/quotes/:id/generate-line-items
 *     → resolveAircraftSpecs returns [] (no synthetic default) so the
 *       standard engine emits ground-support + lineman lines only
 *   GET  /api/quotes/:id  → line item assertions
 *
 * Asserts the quote still produces ground support (truck mob/demob, per diem,
 * lineman travel/wages) but ZERO aircraft line items and ZERO quote_aircraft
 * rows.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import supertest from "supertest";
import {
  db,
  pool,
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
  email: "test-lineman-only@winco.com",
  name: "Lineman-only Test Admin",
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

// ── Fixture rate values (single year is enough for this test) ─────────────────

const YEAR = 2027;

const GOLDEN_RATES: Record<string, number> = {
  mileage:       5.25,
  ac_hourly_mob: 5.00,
  per_diem:      298.20,
  lineman_st:    181.44,
  weekly_ac:     50710.80,
  ac_hourly:     1182.30,
  lineman_dt:    362.88,
  trailer_wk:    1890.00,
  trailer_day:   270.00,
  linemen_6_10:  14515.20,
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

const CREW_SIZE     = 5;
const LINEMAN_COUNT = 5;
const TRUCK_COUNT   = 3;

let scheduleId = 0;
let quoteId    = 0;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

let lineItems: AnyRecord[] = [];

const agent = supertest(buildTestApp());
const dupQuoteIds: number[] = [];

beforeAll(async () => {
  // Mirror the boot-time additive DDL (idempotent) so the fixture DB has the
  // columns the routes read/write.
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_truck_miles"   integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_per_diem_days" integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_lineman_hours" integer;`);
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "rate_set_id"       integer;`);
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "exclude_aircraft" boolean NOT NULL DEFAULT false;`,
  );

  // ── Fixture: rate schedule (standard) ──────────────────────────────────────
  const [sched] = await db
    .insert(rateSchedulesTable)
    .values({ name: "Lineman-only golden fixture", isDefault: false, active: true })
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

  const valueRows = itemRows.map((row) => ({
    scheduleItemId: row.id,
    year: YEAR,
    rate: GOLDEN_RATES[row.itemKey] ?? 0,
  }));
  await db.insert(rateScheduleValuesTable).values(valueRows);

  // ── Route 1: POST /api/quotes  (excludeAircraft: true) ─────────────────────
  const createRes = await agent.post("/api/quotes").send({
    customer:       "Lineman-only golden test",
    project:        "Ground support only 2027",
    startYear:      YEAR,
    numYears:       1,
    weeksOnProject: 1,
    crewSize:       CREW_SIZE,
    linemanCount:   LINEMAN_COUNT,
    truckCount:     TRUCK_COUNT,
    pricingPath:    "standard",
    rateScheduleId: scheduleId,
    excludeAircraft: true,
    mobTruckMiles:   2000,
    mobPerDiemDays:  4,
    mobLinemanHours: 32,
  });

  expect(createRes.status).toBe(201);
  quoteId = createRes.body.quote.id;
  expect(quoteId).toBeGreaterThan(0);
  expect(createRes.body.quote.excludeAircraft).toBe(true);

  // ── Route 2: POST /api/quotes/:id/generate-line-items ──────────────────────
  const genRes = await agent
    .post(`/api/quotes/${quoteId}/generate-line-items`)
    .send({});
  expect(genRes.status).toBe(200);

  // ── Route 3: GET /api/quotes/:id ───────────────────────────────────────────
  const detailRes = await agent.get(`/api/quotes/${quoteId}`);
  expect(detailRes.status).toBe(200);
  lineItems = detailRes.body.lineItems ?? [];
}, 60_000);

afterAll(async () => {
  const cleanupIds = [quoteId, ...dupQuoteIds].filter((id) => id > 0);
  for (const id of cleanupIds) {
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, id));
    await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, id));
    await db.delete(quotesTable).where(eq(quotesTable.id, id));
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

describe("lineman-only quote — no aircraft", () => {
  it("seeds NO quote_aircraft rows on create", async () => {
    const rows = await db
      .select()
      .from(quoteAircraftTable)
      .where(eq(quoteAircraftTable.quoteId, quoteId));
    expect(rows.length).toBe(0);
  });

  it("generates line items", () => {
    expect(lineItems.length).toBeGreaterThan(0);
  });

  it("produces ZERO aircraft line items", () => {
    const aircraftLines = lineItems.filter((l) =>
      String(l.label).toLowerCase().includes("aircraft"),
    );
    expect(aircraftLines).toEqual([]);
  });

  it("still produces ground support: truck mob/demob", () => {
    const l = lineItems.find((l) =>
      String(l.label).toLowerCase().includes("truck mob/demob"),
    );
    expect(l).toBeDefined();
    expect(l!.units).toBe(TRUCK_COUNT);
  });

  it("still produces per diem (mob+demob)", () => {
    const l = lineItems.find((l) =>
      String(l.label).toLowerCase().includes("per diem"),
    );
    expect(l).toBeDefined();
  });

  it("still produces lineman travel wages (mob+demob)", () => {
    const l = lineItems.find((l) =>
      String(l.label).toLowerCase().includes("lineman travel wages"),
    );
    expect(l).toBeDefined();
    expect(l!.units).toBe(LINEMAN_COUNT);
  });
});

describe("lineman-only quote — invariant enforcement", () => {
  it("rejects adding aircraft to a lineman-only quote (400)", async () => {
    const res = await agent.post(`/api/quotes/${quoteId}/aircraft`).send({
      aircraftName:   "Bell 407",
      weeksOnProject: 1,
      avgHoursPerWeek: 20,
    });
    expect(res.status).toBe(400);
    const rows = await db
      .select()
      .from(quoteAircraftTable)
      .where(eq(quoteAircraftTable.quoteId, quoteId));
    expect(rows.length).toBe(0);
  });

  it("preserves excludeAircraft and zero aircraft rows when duplicated", async () => {
    const res = await agent.post(`/api/quotes/${quoteId}/duplicate`).send({});
    expect(res.status).toBe(201);
    const dupId = res.body.quote.id as number;
    dupQuoteIds.push(dupId);
    expect(res.body.quote.excludeAircraft).toBe(true);
    const rows = await db
      .select()
      .from(quoteAircraftTable)
      .where(eq(quoteAircraftTable.quoteId, dupId));
    expect(rows.length).toBe(0);
  });

  it("reseeds a default aircraft when excludeAircraft is toggled off, and clears it when toggled back on", async () => {
    const offRes = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ excludeAircraft: false });
    expect(offRes.status).toBe(200);
    expect(offRes.body.quote.excludeAircraft).toBe(false);
    const seeded = await db
      .select()
      .from(quoteAircraftTable)
      .where(eq(quoteAircraftTable.quoteId, quoteId));
    expect(seeded.length).toBeGreaterThan(0);

    const onRes = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ excludeAircraft: true });
    expect(onRes.status).toBe(200);
    expect(onRes.body.quote.excludeAircraft).toBe(true);
    const cleared = await db
      .select()
      .from(quoteAircraftTable)
      .where(eq(quoteAircraftTable.quoteId, quoteId));
    expect(cleared.length).toBe(0);
  });
});
