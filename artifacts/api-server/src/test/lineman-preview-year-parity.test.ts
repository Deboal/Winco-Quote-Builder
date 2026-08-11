/**
 * Regression test: crew builder preview must price at the quote's rate year
 *
 * Trever's second discrepancy: the builder's live preview (POST
 * /api/lineman/compute) sent no rate year, so the engine priced with the
 * local's LATEST populated rate year, while "Add Crew to Quote" (POST
 * /api/quotes/:id/lineman) prices explicitly at the quote's start year. When
 * the latest rate year has escalated wages, preview and saved rows disagree
 * regardless of hours.
 *
 * Asserts:
 *   - /lineman/compute with the quote's start year returns costPerHr /
 *     sellPerHr / weeklyCost identical to the rows the quote add path saves
 *     for the same (local, crew, year)
 *   - /lineman/compute WITHOUT a year prices at the latest rate year (the
 *     escalated 2027 wage) — the exact mismatch the preview used to show
 *   - the compute response reports rateYear / requestedYearMatched so the UI
 *     can label the year in use and surface the fallback warning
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
  email: "test-preview-parity@winco.com",
  name: "Preview Parity Test Admin",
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

const QUOTE_YEAR = 2026;
const LATEST_YEAR = 2027; // escalated rates the buggy preview used to pick up
const WAGE_2026 = 60;
const WAGE_2027 = 66;

// 6×10s week: 40 reg + 10 OT + Saturday 10 hrs at 1.5×.
const SCHEDULE = { wdHrs: 10, wdDays: 5, satHrs: 10, sunHrs: 0, holHrs: 0, weeks: 4 };
const CREW = (classificationId: number) => [
  {
    classificationId,
    qty: 2,
    hoursReg: 40,
    hoursOt: 10,
    premiums: [{ multiplier: 1.5, hours: 10 }],
  },
];
const MARGIN = 0.25;

let scheduleId = 0;
let localId = 0;
let classificationId = 0;
let ownBurdenRow = false;
const quoteIds: number[] = [];

beforeAll(async () => {
  // Minimal rate schedule so quote creation succeeds.
  const [sched] = await db
    .insert(rateSchedulesTable)
    .values({ name: "Preview parity fixture", isDefault: false, active: true })
    .returning();
  scheduleId = sched.id;
  const [item] = await db
    .insert(rateScheduleItemsTable)
    .values({ scheduleId, itemKey: "per_diem", label: "Per Diem", section: "mobdemob", unit: "per_day_per_crew", sortOrder: 1 })
    .returning();
  await db.insert(rateScheduleValuesTable).values({ scheduleItemId: item.id, year: QUOTE_YEAR, rate: 100 });

  const burdenRows = await pool.query(`SELECT id FROM burden_config LIMIT 1`);
  if (burdenRows.rowCount === 0) {
    await pool.query(`INSERT INTO burden_config DEFAULT VALUES`);
    ownBurdenRow = true;
  }

  // Local with TWO populated rate years so "latest" ≠ "quote start year".
  const OT = { mode: "daily", dailyReg: 8, otMult: 1.5, dailyDT: 16, dtMult: 2, satMult: 1.5, sunMult: 2, holMult: 2 };
  const [local] = await db
    .insert(localsTable)
    .values({ localNumber: "9998-test", name: "Test Local 9998", otConfig: OT as any })
    .returning();
  localId = local.id;
  const [cls] = await db
    .insert(classificationsTable)
    .values({ label: "Parity Test Lineman", sortOrder: 998, active: true })
    .returning();
  classificationId = cls.id;
  for (const { year, wage } of [
    { year: QUOTE_YEAR, wage: WAGE_2026 },
    { year: LATEST_YEAR, wage: WAGE_2027 },
  ]) {
    const [rateYear] = await db
      .insert(localRateYearsTable)
      .values({ localId, year, otConfig: OT as any })
      .returning();
    await db
      .insert(localRoleWagesTable)
      .values({ rateYearId: rateYear.id, classificationId, hourlyWage: wage });
  }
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

describe("crew builder preview prices at the quote's rate year", () => {
  it("preview compute at the quote's start year matches the rows saved by the quote add path exactly", async () => {
    // Preview path: what the embedded builder now sends (year included).
    const preview = await agent.post("/api/lineman/compute").send({
      localId,
      year: QUOTE_YEAR,
      targetMargin: MARGIN,
      toolingPerHour: 0,
      crew: CREW(classificationId),
    });
    expect(preview.status).toBe(200);
    expect(preview.body.rateYear).toBe(QUOTE_YEAR);
    expect(preview.body.requestedYearMatched).toBe(true);
    expect(preview.body.lines).toHaveLength(1);
    const previewLine = preview.body.lines[0];
    expect(previewLine.wage).toBe(WAGE_2026);

    // Quote add path: same (local, crew, year).
    const createRes = await agent.post("/api/quotes").send({
      customer: "Preview parity",
      project: "Preview parity fixture",
      startYear: QUOTE_YEAR,
      numYears: 1,
      weeksOnProject: 4,
      pricingPath: "standard",
      rateScheduleId: scheduleId,
      excludeAircraft: true,
    });
    expect(createRes.status).toBe(201);
    const quoteId = createRes.body.quote.id as number;
    quoteIds.push(quoteId);

    const addRes = await agent.post(`/api/quotes/${quoteId}/lineman`).send({
      localId,
      year: QUOTE_YEAR,
      targetMargin: MARGIN,
      schedule: SCHEDULE,
      crew: CREW(classificationId),
    });
    expect(addRes.status).toBe(201);

    const details = await db
      .select()
      .from(quoteLinemanDetailTable)
      .where(eq(quoteLinemanDetailTable.quoteId, quoteId));
    expect(details).toHaveLength(1);
    const saved = details[0];

    // Exact parity: identical pricing whether computed for preview or saved.
    expect(previewLine.costPerHr).toBe(saved.costPerHr);
    expect(previewLine.sellPerHr).toBe(saved.sellPerHr);
    expect(previewLine.weeklyCost).toBe(saved.weeklyCost);
    expect(previewLine.weeklySell).toBe(saved.weeklySell);
  });

  it("preview compute WITHOUT a year prices at the latest rate year — the old mismatch", async () => {
    const preview = await agent.post("/api/lineman/compute").send({
      localId,
      targetMargin: MARGIN,
      toolingPerHour: 0,
      crew: CREW(classificationId),
    });
    expect(preview.status).toBe(200);
    expect(preview.body.rateYear).toBe(LATEST_YEAR);
    expect(preview.body.lines[0].wage).toBe(WAGE_2027);

    const anchored = await agent.post("/api/lineman/compute").send({
      localId,
      year: QUOTE_YEAR,
      targetMargin: MARGIN,
      toolingPerHour: 0,
      crew: CREW(classificationId),
    });
    expect(anchored.status).toBe(200);
    // The escalated year prices strictly higher — this is exactly the
    // preview-vs-saved discrepancy Trever screenshotted.
    expect(preview.body.lines[0].costPerHr).toBeGreaterThan(
      anchored.body.lines[0].costPerHr,
    );
  });

  it("a year with no populated rates reports requestedYearMatched=false with the fallback year used", async () => {
    const preview = await agent.post("/api/lineman/compute").send({
      localId,
      year: 2024, // before the first populated rate year
      targetMargin: MARGIN,
      toolingPerHour: 0,
      crew: CREW(classificationId),
    });
    expect(preview.status).toBe(200);
    expect(preview.body.requestedYearMatched).toBe(false);
    // before-first → latest contract
    expect(preview.body.rateYear).toBe(LATEST_YEAR);
  });
});
