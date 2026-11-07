/**
 * Regression test: crew weekly cost must reflect the crew's schedule
 *
 * Trever's bug: crew rows were saved with a degenerate 1 hr × 1 day schedule,
 * so Weekly Cost === Cost/hr and looked like a math bug. The engine is right —
 * weekly cost is cost/hr × weekly hours × qty — so these tests pin down the
 * persistence path through the REAL route:
 *
 *   POST /api/quotes/:id/lineman
 *     → computeLineman → quote_lineman_detail rows (costPerHr, weeklyCost,
 *       scheduleSnapshot)
 *
 * Asserts:
 *   - a 6×10s (60 hr/wk) crew persists weeklyCost = costPerHr × 60 × qty
 *   - the posted schedule is stored verbatim in scheduleSnapshot
 *   - a degenerate 1-hour schedule (the bug's input) yields weeklyCost ≈
 *     costPerHr — confirming the engine was never wrong, only the input
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import supertest from "supertest";
import {
  db,
  pool,
  localsTable,
  localRateYearsTable,
  localRoleWagesTable,
  classificationsTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  quotesTable,
  quoteAircraftTable,
  quoteLineItemsTable,
  quoteLinemanDetailTable,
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
  email: "test-crew-weekly@winco.com",
  name: "Crew Weekly Cost Test Admin",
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

const agent = supertest(buildTestApp());

const YEAR = 2027;

// 6×10s: 5 weekdays × 10 hrs + Saturday 10 hrs = 60 hrs/person/week.
// With the Winco default OT config (1.5× after 8): weekdays give 40 reg +
// 10 OT; Saturday is a 1.5× premium bucket.
const SCHEDULE_6_10 = { wdHrs: 10, wdDays: 5, satHrs: 10, sunHrs: 0, holHrs: 0, weeks: 4 };
const WEEKLY_HOURS = 60;
const QTY = 3;

let scheduleId = 0;
let localId = 0;
let classificationId = 0;
let ownBurdenRow = false;
const quoteIds: number[] = [];

async function createQuote(customer: string): Promise<number> {
  const res = await agent.post("/api/quotes").send({
    customer,
    project: "Crew weekly cost fixture",
    startYear: YEAR,
    numYears: 1,
    weeksOnProject: 4,
    pricingPath: "standard",
    rateScheduleId: scheduleId,
    excludeAircraft: true,
  });
  expect(res.status).toBe(201);
  const id = res.body.quote.id as number;
  quoteIds.push(id);
  return id;
}

beforeAll(async () => {
  // Minimal rate schedule so quote creation succeeds.
  const [sched] = await db
    .insert(rateSchedulesTable)
    .values({ name: "Crew weekly cost fixture", isDefault: false, active: true })
    .returning();
  scheduleId = sched.id;
  const [item] = await db
    .insert(rateScheduleItemsTable)
    .values({ scheduleId, itemKey: "per_diem", label: "Per Diem", section: "mobdemob", unit: "per_day_per_crew", sortOrder: 1 })
    .returning();
  await db.insert(rateScheduleValuesTable).values({ scheduleItemId: item.id, year: YEAR, rate: 100 });

  // Burden config: computeLineman reads the first row; create one only if the
  // fixture DB has none (dev DB usually has it already).
  const burdenRows = await pool.query(`SELECT id FROM burden_config LIMIT 1`);
  if (burdenRows.rowCount === 0) {
    await pool.query(`INSERT INTO burden_config DEFAULT VALUES`);
    ownBurdenRow = true;
  }

  // Union local + classification + rate-year wage.
  const OT = { mode: "daily", dailyReg: 8, otMult: 1.5, dailyDT: 16, dtMult: 2, satMult: 1.5, sunMult: 2, holMult: 2 };
  const [local] = await db
    .insert(localsTable)
    .values({ localNumber: "9999-test", name: "Test Local 9999", otConfig: OT as any })
    .returning();
  localId = local.id;
  const [cls] = await db
    .insert(classificationsTable)
    .values({ label: "Test Lineman", sortOrder: 999, active: true })
    .returning();
  classificationId = cls.id;
  const [rateYear] = await db
    .insert(localRateYearsTable)
    .values({ localId, year: YEAR, effectiveDate: new Date(`${YEAR}-01-01T00:00:00Z`), otConfig: OT as any })
    .returning();
  await db
    .insert(localRoleWagesTable)
    .values({ rateYearId: rateYear.id, classificationId, hourlyWage: 60 });
}, 60_000);

afterAll(async () => {
  for (const id of quoteIds) {
    await db.delete(quoteLinemanDetailTable).where(eq(quoteLinemanDetailTable.quoteId, id));
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, id));
    await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, id));
    await db.delete(quotesTable).where(eq(quotesTable.id, id));
  }
  const rateYears = await db
    .select({ id: localRateYearsTable.id })
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.localId, localId));
  if (rateYears.length > 0) {
    await db.delete(localRoleWagesTable).where(
      inArray(localRoleWagesTable.rateYearId, rateYears.map((r) => r.id)),
    );
    await db.delete(localRateYearsTable).where(eq(localRateYearsTable.localId, localId));
  }
  await db.delete(classificationsTable).where(eq(classificationsTable.id, classificationId));
  await db.delete(localsTable).where(eq(localsTable.id, localId));
  if (scheduleId) {
    const items = await db
      .select({ id: rateScheduleItemsTable.id })
      .from(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
    if (items.length > 0) {
      await db.delete(rateScheduleValuesTable).where(
        inArray(rateScheduleValuesTable.scheduleItemId, items.map((i) => i.id)),
      );
      await db.delete(rateScheduleItemsTable).where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
    }
    await db.delete(rateSchedulesTable).where(eq(rateSchedulesTable.id, scheduleId));
  }
  if (ownBurdenRow) {
    await pool.query(`DELETE FROM burden_config`);
  }
}, 60_000);

describe("crew weekly cost persistence (quote schedule respected)", () => {
  it("a 6×10s crew persists weeklyCost = costPerHr × 60 hrs × qty and stores the schedule snapshot", async () => {
    const quoteId = await createQuote("Crew weekly cost — 6x10s");

    const res = await agent.post(`/api/quotes/${quoteId}/lineman`).send({
      localId,
      workweekStart: `${YEAR}-01-01`,
      year: YEAR,
      targetMargin: 0.25,
      schedule: SCHEDULE_6_10,
      crew: [
        {
          classificationId,
          qty: QTY,
          hoursReg: 40,
          hoursOt: 10,
          premiums: [{ multiplier: 1.5, hours: 10 }],
        },
      ],
    });
    expect(res.status).toBe(201);

    const details = await db
      .select()
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, quoteId));
    expect(details.length).toBe(1);
    const d = details[0];

    expect(d.costPerHr).toBeGreaterThan(0);
    // The core invariant Trever's quote violated:
    //   weekly cost = cost/hr × weekly hours per person × qty
    // costPerHr is stored rounded to cents, so the product can drift by up to
    // 0.005 × hours × qty ($0.90 here).
    expect(
      Math.abs(d.weeklyCost! - d.costPerHr! * WEEKLY_HOURS * QTY),
    ).toBeLessThanOrEqual(0.005 * WEEKLY_HOURS * QTY + 0.01);
    // And it must NOT collapse to ~cost/hr (the degenerate-schedule symptom).
    expect(d.weeklyCost!).toBeGreaterThan(d.costPerHr! * 10);

    // Schedule snapshot persisted verbatim so later edits rehydrate correctly.
    expect(d.scheduleSnapshot).toMatchObject(SCHEDULE_6_10);
  });

  it("a degenerate 1-hour schedule reproduces the reported symptom: weeklyCost ≈ costPerHr", async () => {
    const quoteId = await createQuote("Crew weekly cost — degenerate");

    const res = await agent.post(`/api/quotes/${quoteId}/lineman`).send({
      localId,
      workweekStart: `${YEAR}-01-01`,
      year: YEAR,
      targetMargin: 0.25,
      schedule: { wdHrs: 1, wdDays: 1, satHrs: 0, sunHrs: 0, holHrs: 0, weeks: 1 },
      crew: [{ classificationId, qty: 1, hoursReg: 1 }],
    });
    expect(res.status).toBe(201);

    const details = await db
      .select()
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, quoteId));
    expect(details.length).toBe(1);
    const d = details[0];

    // The engine is correct: 1 weekly hour → weekly cost equals cost/hr.
    // (The frontend now warns before letting a crew like this be saved.)
    expect(d.weeklyCost).toBeCloseTo(d.costPerHr!, 2);
  });
});
