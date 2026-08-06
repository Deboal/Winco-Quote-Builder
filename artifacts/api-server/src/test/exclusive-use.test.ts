/**
 * Exclusive-use pricing tests
 *
 * Drives the real Express route pipeline for `pricingPath: "exclusive_use"`:
 *
 *   POST /api/quotes                          → showProjectTotal must be false
 *   POST /api/quotes/:id/generate-line-items  → two eu_rate lines per aircraft,
 *       rates defaulted from the Large Project pricing basis (aircraft +
 *       margin tier), extension 0 (rate-only — no totals)
 *   PATCH euWeeklyRate/euHourlyRate + regenerate → overrides win
 *   GET  /api/quotes/:id/preview              → eu_rate section first, $0 totals
 *
 * Also asserts PATCHing pricingPath back to standard restores showProjectTotal.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import supertest from "supertest";
import {
  db,
  pool,
  aircraftTable,
  marginTiersTable,
  largeProjectCostBasisTable,
  quotesTable,
  quoteAircraftTable,
  quoteLineItemsTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import router from "../routes/index.js";

const noopLog = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  fatal: () => {},
  child: () => noopLog,
};

const ADMIN_USER = {
  id: 0,
  email: "test-exclusive-use@winco.com",
  name: "Exclusive Use Test Admin",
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

// ── Fixture constants ─────────────────────────────────────────────────────────

const AC_NAME = "EU Test MD530F";
const BASE_YEAR = 2027; // quote start year == basis base year → no escalation
const MARGIN = 0.25;
const BASE_WEEKLY_COST = 34773.03; // → weekly sell 46364.04
const BASE_HOURLY_COST = 744.93; //  → hourly sell 993.24

const EXPECTED_WEEKLY_SELL =
  Math.round((BASE_WEEKLY_COST / (1 - MARGIN)) * 100) / 100;
const EXPECTED_HOURLY_SELL =
  Math.round((BASE_HOURLY_COST / (1 - MARGIN)) * 100) / 100;

const OVERRIDE_WEEKLY = 50000;
const OVERRIDE_HOURLY = 1100;

let aircraftId = 0;
let marginTierId = 0;
let quoteId = 0;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

const agent = supertest(buildTestApp());

async function fetchLines(id: number): Promise<AnyRecord[]> {
  const res = await agent.get(`/api/quotes/${id}`);
  expect(res.status).toBe(200);
  return res.body.lineItems ?? [];
}

beforeAll(async () => {
  // Mirror boot-time additive DDL (idempotent).
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "eu_weekly_rate" double precision;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "eu_hourly_rate" double precision;`,
  );

  const [ac] = await db
    .insert(aircraftTable)
    .values({ name: AC_NAME, active: true })
    .returning();
  aircraftId = ac.id;

  const [tier] = await db
    .insert(marginTiersTable)
    .values({ label: "EU test 25%", margin: MARGIN, isDefault: false })
    .returning();
  marginTierId = tier.id;

  await db.insert(largeProjectCostBasisTable).values({
    aircraftId,
    baseYear: BASE_YEAR,
    hourlyCost: BASE_HOURLY_COST,
    weeklyCost: BASE_WEEKLY_COST,
  });

  const createRes = await agent.post("/api/quotes").send({
    customer: "Exclusive Use golden test",
    project: "EU rates only 2027",
    startYear: BASE_YEAR,
    numYears: 1,
    weeksOnProject: 10,
    pricingPath: "exclusive_use",
    marginTierId,
  });
  expect(createRes.status).toBe(201);
  quoteId = createRes.body.quote.id;

  // Point the seeded default aircraft at the catalog aircraft with a basis.
  const seeded = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.quoteId, quoteId));
  expect(seeded.length).toBe(1);
  await db
    .update(quoteAircraftTable)
    .set({ aircraftId, aircraftName: AC_NAME })
    .where(eq(quoteAircraftTable.id, seeded[0].id));
}, 60_000);

afterAll(async () => {
  if (quoteId) {
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quoteId));
    await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, quoteId));
    await db.delete(quotesTable).where(eq(quotesTable.id, quoteId));
  }
  if (aircraftId) {
    await db
      .delete(largeProjectCostBasisTable)
      .where(eq(largeProjectCostBasisTable.aircraftId, aircraftId));
    await db.delete(aircraftTable).where(eq(aircraftTable.id, aircraftId));
  }
  if (marginTierId)
    await db.delete(marginTiersTable).where(eq(marginTiersTable.id, marginTierId));
  await pool.end();
}, 30_000);

describe("exclusive-use quote — defaults from pricing basis", () => {
  it("never shows a project total, even for project_total quote type", async () => {
    const res = await agent.get(`/api/quotes/${quoteId}`);
    expect(res.status).toBe(200);
    expect(res.body.quote.pricingPath).toBe("exclusive_use");
    expect(res.body.quote.showProjectTotal).toBe(false);
  });

  it("generates exactly two eu_rate lines (weekly + hourly) per aircraft", async () => {
    const genRes = await agent
      .post(`/api/quotes/${quoteId}/generate-line-items`)
      .send({});
    expect(genRes.status).toBe(200);
    expect(genRes.body.warnings ?? []).toEqual([]);

    const lines = await fetchLines(quoteId);
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.section === "eu_rate")).toBe(true);

    const weekly = lines.find((l) => l.unit === "week");
    const hourly = lines.find((l) => l.unit === "hr");
    expect(weekly).toBeDefined();
    expect(hourly).toBeDefined();
    expect(weekly!.rate).toBeCloseTo(EXPECTED_WEEKLY_SELL, 2);
    expect(hourly!.rate).toBeCloseTo(EXPECTED_HOURLY_SELL, 2);
    // Rate-only lines carry no extension so no total can ever accumulate.
    expect(weekly!.extension).toBe(0);
    expect(hourly!.extension).toBe(0);
    // No 18-hr minimum multiplication: timeDistance stays 1 on the hourly line.
    expect(hourly!.timeDistance).toBe(1);
  });

  it("preview shows the eu_rate section with $0 subtotal and $0 grand total", async () => {
    const res = await agent.get(`/api/quotes/${quoteId}/preview`);
    expect(res.status).toBe(200);
    const year = res.body.years[0];
    expect(year.sections.length).toBe(1);
    expect(year.sections[0].section).toBe("eu_rate");
    expect(year.sections[0].subtotal).toBe(0);
    expect(res.body.grandTotal).toBe(0);
  });
});

describe("exclusive-use quote — per-quote rate overrides", () => {
  it("uses the override rates when set, replacing the basis defaults", async () => {
    const patchRes = await agent.patch(`/api/quotes/${quoteId}`).send({
      euWeeklyRate: OVERRIDE_WEEKLY,
      euHourlyRate: OVERRIDE_HOURLY,
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.quote.euWeeklyRate).toBe(OVERRIDE_WEEKLY);
    expect(patchRes.body.quote.euHourlyRate).toBe(OVERRIDE_HOURLY);

    const genRes = await agent
      .post(`/api/quotes/${quoteId}/generate-line-items`)
      .send({});
    expect(genRes.status).toBe(200);

    const lines = await fetchLines(quoteId);
    const weekly = lines.find((l) => l.unit === "week");
    const hourly = lines.find((l) => l.unit === "hr");
    expect(weekly!.rate).toBe(OVERRIDE_WEEKLY);
    expect(hourly!.rate).toBe(OVERRIDE_HOURLY);
  });

  it("clearing the overrides falls back to the pricing-basis defaults", async () => {
    const patchRes = await agent.patch(`/api/quotes/${quoteId}`).send({
      euWeeklyRate: null,
      euHourlyRate: null,
    });
    expect(patchRes.status).toBe(200);

    const genRes = await agent
      .post(`/api/quotes/${quoteId}/generate-line-items`)
      .send({});
    expect(genRes.status).toBe(200);

    const lines = await fetchLines(quoteId);
    const weekly = lines.find((l) => l.unit === "week");
    const hourly = lines.find((l) => l.unit === "hr");
    expect(weekly!.rate).toBeCloseTo(EXPECTED_WEEKLY_SELL, 2);
    expect(hourly!.rate).toBeCloseTo(EXPECTED_HOURLY_SELL, 2);
  });
});

describe("exclusive-use quote — pricing path switches", () => {
  it("switching back to standard restores the project total", async () => {
    const toStd = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ pricingPath: "standard" });
    expect(toStd.status).toBe(200);
    expect(toStd.body.quote.showProjectTotal).toBe(true);

    const toEu = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ pricingPath: "exclusive_use" });
    expect(toEu.status).toBe(200);
    expect(toEu.body.quote.showProjectTotal).toBe(false);
  });

  it("clears any lingering rate set when switching to exclusive use", async () => {
    // A rate set overrides the pricing path at generation time, so leaving one
    // attached would silently re-route an EU quote to another engine while
    // totals stay hidden. Switching to EU must drop it.
    await db
      .update(quotesTable)
      .set({ pricingPath: "standard", rateSetId: 999999 })
      .where(eq(quotesTable.id, quoteId));
    const res = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ pricingPath: "exclusive_use" });
    expect(res.status).toBe(200);
    expect(res.body.quote.rateSetId).toBeNull();
    expect(res.body.quote.showProjectTotal).toBe(false);
  });

  it("multi-year EU quotes render only years that carry lines (no empty year blocks)", async () => {
    const patchRes = await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ numYears: 3, weeksOnProject: 30 });
    expect(patchRes.status).toBe(200);

    const genRes = await agent
      .post(`/api/quotes/${quoteId}/generate-line-items`)
      .send({});
    expect(genRes.status).toBe(200);

    const res = await agent.get(`/api/quotes/${quoteId}/preview`);
    expect(res.status).toBe(200);
    expect(res.body.years.length).toBe(1);
    expect(res.body.years[0].year).toBe(BASE_YEAR);

    await agent.patch(`/api/quotes/${quoteId}`).send({ numYears: 1, weeksOnProject: 10 });
  });

  it("duplicating an exclusive-use quote keeps showProjectTotal false and the overrides", async () => {
    await agent.patch(`/api/quotes/${quoteId}`).send({
      euWeeklyRate: OVERRIDE_WEEKLY,
      euHourlyRate: OVERRIDE_HOURLY,
    });
    const res = await agent.post(`/api/quotes/${quoteId}/duplicate`).send({});
    expect(res.status).toBe(201);
    const dupId = res.body.quote.id as number;
    expect(res.body.quote.showProjectTotal).toBe(false);
    expect(res.body.quote.euWeeklyRate).toBe(OVERRIDE_WEEKLY);
    expect(res.body.quote.euHourlyRate).toBe(OVERRIDE_HOURLY);
    // Cleanup the duplicate inline (afterAll only knows the primary quote).
    await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, dupId));
    await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.quoteId, dupId));
    await db.delete(quotesTable).where(eq(quotesTable.id, dupId));
    // Reset overrides for any later tests.
    await agent
      .patch(`/api/quotes/${quoteId}`)
      .send({ euWeeklyRate: null, euHourlyRate: null });
  });
});
