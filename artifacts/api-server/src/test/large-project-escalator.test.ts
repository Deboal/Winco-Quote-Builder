/**
 * Regression: escalator rate sets are AUTHORITATIVE for Large Project pricing.
 *
 * Proves the Round 2 requirement that a selected escalator `rate_set` drives the
 * generated quote math — its admin-edited base year + annual rate control every
 * per-year cost — rather than always falling back to pricing_config inflation.
 *
 * Drives the REAL Express route handlers (supertest, no mocked internals):
 *   POST /api/quotes                         (large_project + rateSetId)
 *   POST /api/quotes/:id/generate-line-items
 *   GET  /api/quotes/:id                     (line item assertions)
 *
 * Three quotes share one aircraft + cost basis + margin tier:
 *   - quote A: escalator set @ 5%/yr   → year+1 weekly sell = base*1.05 / (1-margin)
 *   - quote B: escalator set @ 12%/yr  → year+1 weekly sell = base*1.12 / (1-margin)
 *   - quote C: NO rateSetId (legacy)   → year+1 weekly sell uses pricing_config
 *                                         inflation, i.e. UNCHANGED by the sets.
 * The A vs B difference is the proof the set is authoritative; C proves legacy
 * quotes are untouched.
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
  rateSetsTable,
  pricingConfigTable,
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
  email: "test-escalator@winco.com",
  name: "Escalator Test Admin",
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

// ── Fixture values ────────────────────────────────────────────────────────────

const BASE_YEAR = 2024;
const START_YEAR = 2024;
const NEXT_YEAR = 2025; // one year of escalation from the base year
const NUM_YEARS = 2;
const TOTAL_WEEKS = 2; // even split → 1 week per year
const MARGIN = 0.2;
const BASE_WEEKLY_COST = 100_000;
const BASE_HOURLY_COST = 1_000;
const RATE_A = 0.05;
const RATE_B = 0.12;

const AC_NAME = "AStar (escalator-golden)";

let aircraftId = 0;
let marginTierId = 0;
let setAId = 0;
let setBId = 0;
let setIncompleteId = 0;
let configInflation = 0.05;
const quoteIds: number[] = [];

type AnyRecord = Record<string, any>;

const weeklyByQuote = new Map<number, AnyRecord[]>();

async function makeQuote(agent: supertest.Agent, rateSetId: number | null) {
  const createRes = await agent.post("/api/quotes").send({
    customer: "Escalator regression",
    project: "Large Project escalator",
    aircraftRequested: AC_NAME,
    startYear: START_YEAR,
    numYears: NUM_YEARS,
    weeksOnProject: TOTAL_WEEKS,
    pricingPath: "large_project",
    marginTierId,
    ...(rateSetId != null ? { rateSetId } : {}),
  });
  expect(createRes.status).toBe(201);
  const id = createRes.body.quote.id as number;
  quoteIds.push(id);

  const genRes = await agent.post(`/api/quotes/${id}/generate-line-items`).send({});
  expect(genRes.status).toBe(200);

  const detailRes = await agent.get(`/api/quotes/${id}`);
  expect(detailRes.status).toBe(200);
  weeklyByQuote.set(id, detailRes.body.lineItems ?? []);
  return id;
}

function weeklyAircraftRate(quoteId: number, year: number): number {
  const lines = weeklyByQuote.get(quoteId) ?? [];
  const l = lines.find(
    (li) =>
      li.year === year && String(li.label).toLowerCase().includes("aircraft weekly rate"),
  );
  expect(l, `quote ${quoteId} missing weekly aircraft line for ${year}`).toBeDefined();
  return Number(l!.rate);
}

beforeAll(async () => {
  // Mirror boot-time DDL (idempotent) so the fixture works on a bare dev DB.
  await pool.query(`ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "rate_set_id" integer;`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "rate_sets" (
      "id" serial PRIMARY KEY,
      "name" text NOT NULL,
      "description" text,
      "method" text NOT NULL DEFAULT 'schedule',
      "pricing_path" text NOT NULL DEFAULT 'standard',
      "schedule_id" integer,
      "base_year" integer,
      "annual_rate" double precision,
      "applies_margin" boolean NOT NULL DEFAULT false,
      "active" boolean NOT NULL DEFAULT true,
      "is_default" boolean NOT NULL DEFAULT false,
      "sort_order" integer NOT NULL DEFAULT 0,
      "seed_key" text,
      "created_by" integer,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );
  `);

  const [ac] = await db
    .insert(aircraftTable)
    .values({ name: AC_NAME, active: true })
    .returning();
  aircraftId = ac.id;

  const [tier] = await db
    .insert(marginTiersTable)
    .values({ label: "Escalator test 20%", margin: MARGIN, isDefault: false })
    .returning();
  marginTierId = tier.id;

  await db.insert(largeProjectCostBasisTable).values({
    aircraftId,
    baseYear: BASE_YEAR,
    hourlyCost: BASE_HOURLY_COST,
    weeklyCost: BASE_WEEKLY_COST,
  });

  const [setA] = await db
    .insert(rateSetsTable)
    .values({
      name: "Escalator A 5%",
      method: "escalator",
      pricingPath: "large_project",
      baseYear: BASE_YEAR,
      annualRate: RATE_A,
      appliesMargin: true,
      active: true,
    })
    .returning();
  setAId = setA.id;

  const [setB] = await db
    .insert(rateSetsTable)
    .values({
      name: "Escalator B 12%",
      method: "escalator",
      pricingPath: "large_project",
      baseYear: BASE_YEAR,
      annualRate: RATE_B,
      appliesMargin: true,
      active: true,
    })
    .returning();
  setBId = setB.id;

  const [setIncomplete] = await db
    .insert(rateSetsTable)
    .values({
      name: "Escalator incomplete",
      method: "escalator",
      pricingPath: "large_project",
      baseYear: null,
      annualRate: null,
      appliesMargin: true,
      active: true,
    })
    .returning();
  setIncompleteId = setIncomplete.id;

  const [config] = await db.select().from(pricingConfigTable).limit(1);
  configInflation = config?.annualInflation ?? 0.05;

  const agent = supertest(buildTestApp());
  await makeQuote(agent, setAId);
  await makeQuote(agent, setBId);
  await makeQuote(agent, null);
}, 60_000);

afterAll(async () => {
  if (quoteIds.length) {
    await db.delete(quoteLineItemsTable).where(inArray(quoteLineItemsTable.quoteId, quoteIds));
    await db.delete(quoteAircraftTable).where(inArray(quoteAircraftTable.quoteId, quoteIds));
    await db.delete(quotesTable).where(inArray(quotesTable.id, quoteIds));
  }
  if (setAId) await db.delete(rateSetsTable).where(eq(rateSetsTable.id, setAId));
  if (setBId) await db.delete(rateSetsTable).where(eq(rateSetsTable.id, setBId));
  if (setIncompleteId)
    await db.delete(rateSetsTable).where(eq(rateSetsTable.id, setIncompleteId));
  if (aircraftId) {
    await db
      .delete(largeProjectCostBasisTable)
      .where(eq(largeProjectCostBasisTable.aircraftId, aircraftId));
    await db.delete(aircraftTable).where(eq(aircraftTable.id, aircraftId));
  }
  if (marginTierId) await db.delete(marginTiersTable).where(eq(marginTiersTable.id, marginTierId));
  await pool.end();
}, 30_000);

describe("escalator rate sets drive Large Project pricing", () => {
  it("5% set: 2025 weekly sell = base*1.05 / (1-margin)", () => {
    const expected = Math.round(((BASE_WEEKLY_COST * (1 + RATE_A)) / (1 - MARGIN)) * 100) / 100;
    expect(weeklyAircraftRate(quoteIds[0], NEXT_YEAR)).toBeCloseTo(expected, 2);
  });

  it("12% set: 2025 weekly sell = base*1.12 / (1-margin)", () => {
    const expected = Math.round(((BASE_WEEKLY_COST * (1 + RATE_B)) / (1 - MARGIN)) * 100) / 100;
    expect(weeklyAircraftRate(quoteIds[1], NEXT_YEAR)).toBeCloseTo(expected, 2);
  });

  it("a higher annual rate yields a strictly higher escalated rate", () => {
    expect(weeklyAircraftRate(quoteIds[1], NEXT_YEAR)).toBeGreaterThan(
      weeklyAircraftRate(quoteIds[0], NEXT_YEAR),
    );
  });

  it("base year is unescalated for both sets (factor = 1)", () => {
    const baseSell = Math.round((BASE_WEEKLY_COST / (1 - MARGIN)) * 100) / 100;
    expect(weeklyAircraftRate(quoteIds[0], START_YEAR)).toBeCloseTo(baseSell, 2);
    expect(weeklyAircraftRate(quoteIds[1], START_YEAR)).toBeCloseTo(baseSell, 2);
  });

  it("legacy quote (no rateSetId) uses pricing_config inflation, not the sets", () => {
    const expected =
      Math.round(((BASE_WEEKLY_COST * (1 + configInflation)) / (1 - MARGIN)) * 100) / 100;
    expect(weeklyAircraftRate(quoteIds[2], NEXT_YEAR)).toBeCloseTo(expected, 2);
  });

  it("escalator set missing base year / annual rate rejects generation with 400", async () => {
    const agent = supertest(buildTestApp());
    const createRes = await agent.post("/api/quotes").send({
      customer: "Escalator regression",
      project: "Incomplete escalator set",
      aircraftRequested: AC_NAME,
      startYear: START_YEAR,
      numYears: NUM_YEARS,
      weeksOnProject: TOTAL_WEEKS,
      pricingPath: "large_project",
      marginTierId,
      rateSetId: setIncompleteId,
    });
    expect(createRes.status).toBe(201);
    const id = createRes.body.quote.id as number;
    quoteIds.push(id);

    const genRes = await agent.post(`/api/quotes/${id}/generate-line-items`).send({});
    expect(genRes.status).toBe(400);
    expect(String(genRes.body.error)).toMatch(/base year and annual rate/i);
  });
});
