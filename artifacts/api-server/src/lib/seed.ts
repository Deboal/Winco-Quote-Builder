import {
  db,
  usersTable,
  aircraftTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  pricingConfigTable,
  largeProjectCostBasisTable,
  marginTiersTable,
  localsTable,
  burdenConfigTable,
  classificationsTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { hashPassword } from "./auth";
import { DEFAULT_OT_CONFIG } from "./pricing";
import { logger } from "./logger";

// Legacy aircraft that Winco does not operate. They were seeded before the
// fleet was restricted to MD500/530 and must be removed from existing
// databases. MD530 is renamed (not deleted) to the combined "MD500/530".
const LEGACY_AIRCRAFT_TO_REMOVE = [
  "UH-60",
  "Bell 407",
  "CH-47",
  "Bell 212",
  "A-Star",
];
const COMBINED_AIRCRAFT_NAME = "MD500/530";

// Idempotent migration for already-seeded databases (seedIfEmpty short-circuits
// once any user exists, so it never re-runs). Renames the MD530 row to the
// combined "MD500/530" name and removes the non-Winco aircraft plus their
// large-project cost-basis rows. Historical quotes store the aircraft as a text
// snapshot (quotes.aircraftRequested), so removing aircraft rows never prevents
// old quotes from opening. Targets a fixed legacy name list so aircraft an admin
// adds later are left untouched.
export async function migrateFleetToMd500530(): Promise<void> {
  const hasCombined = await db
    .select()
    .from(aircraftTable)
    .where(eq(aircraftTable.name, COMBINED_AIRCRAFT_NAME))
    .limit(1);

  if (hasCombined.length === 0) {
    const renamed = await db
      .update(aircraftTable)
      .set({ name: COMBINED_AIRCRAFT_NAME })
      .where(eq(aircraftTable.name, "MD530"))
      .returning();
    if (renamed.length > 0) {
      logger.info("Renamed MD530 aircraft to MD500/530");
    }
  }

  const toRemove = await db
    .select()
    .from(aircraftTable)
    .where(inArray(aircraftTable.name, LEGACY_AIRCRAFT_TO_REMOVE));

  if (toRemove.length === 0) return;

  const ids = toRemove.map((a) => a.id);
  await db
    .delete(largeProjectCostBasisTable)
    .where(inArray(largeProjectCostBasisTable.aircraftId, ids));
  await db.delete(aircraftTable).where(inArray(aircraftTable.id, ids));
  logger.info(
    { removed: toRemove.map((a) => a.name) },
    "Removed non-Winco aircraft from fleet",
  );
}

// Appendix A1 — columns in order
const RATE_ITEMS: {
  itemKey: string;
  label: string;
  section: "mobdemob" | "weekly";
  unit: string;
  minNote?: string;
  derivedRule?: string;
}[] = [
  { itemKey: "mileage", label: "Mileage", section: "mobdemob", unit: "per_mile" },
  { itemKey: "ac_hourly_mob", label: "AC Hourly MOB", section: "mobdemob", unit: "per_hour" },
  { itemKey: "per_diem", label: "Per Diem / Lodging", section: "mobdemob", unit: "per_day_per_crew" },
  { itemKey: "lineman_st", label: "Lineman ST", section: "mobdemob", unit: "per_hour" },
  { itemKey: "weekly_ac", label: "Weekly AC", section: "weekly", unit: "per_week" },
  { itemKey: "ac_hourly", label: "AC Hourly", section: "weekly", unit: "per_hour", minNote: "18 hr/week minimum" },
  { itemKey: "lineman_dt", label: "Lineman DT", section: "weekly", unit: "per_hour", derivedRule: "lineman_dt = lineman_st x 2" },
  { itemKey: "trailer_wk", label: "Trailer & Tooling", section: "weekly", unit: "per_week" },
  { itemKey: "trailer_day", label: "Trailer / Day", section: "weekly", unit: "per_day", derivedRule: "trailer_day = trailer_wk / 7" },
  { itemKey: "linemen_6_10", label: "Linemen 6-10", section: "weekly", unit: "per_week_per_lineman", derivedRule: "linemen_6_10 = lineman_st x 80" },
];

// rows: year then values matching RATE_ITEMS order
const RATE_ROWS: [number, ...number[]][] = [
  [2025, 4.75, 1950.0, 270.0, 160.0, 36750.0, 1575.0, 320.0, 2000.0, 285.71, 12800.0],
  [2026, 5.0, 2048.0, 284.0, 172.8, 38588.0, 1654.0, 345.6, 2100.0, 300.0, 13824.0],
  [2027, 5.25, 2150.4, 298.2, 186.62, 40517.4, 1736.7, 373.24, 2205.0, 315.0, 14929.6],
  [2028, 5.51, 2257.92, 313.11, 201.55, 42543.27, 1823.54, 403.1, 2315.25, 330.75, 16124.0],
  [2029, 5.79, 2370.82, 328.77, 217.67, 44670.43, 1914.71, 435.34, 2431.01, 347.29, 17413.6],
  [2030, 6.08, 2489.36, 345.2, 228.55, 46903.96, 2010.45, 457.11, 2552.56, 364.65, 18284.28],
  [2031, 6.38, 2613.82, 362.46, 239.98, 49249.15, 2110.97, 479.96, 2680.19, 382.88, 19198.49],
  [2032, 6.7, 2744.52, 380.59, 251.98, 51711.61, 2216.52, 503.96, 2814.2, 402.03, 20158.42],
  [2033, 7.04, 2881.74, 399.62, 264.58, 54297.19, 2327.34, 529.16, 2954.91, 422.13, 21166.34],
  [2034, 7.39, 3025.83, 419.6, 277.81, 57012.05, 2443.71, 555.62, 3102.66, 443.24, 22224.66],
  [2035, 7.76, 3177.12, 440.58, 291.7, 59862.65, 2565.9, 583.4, 3257.79, 465.4, 23335.89],
];

const AIRCRAFT_BASIS: { name: string; hourly: number; weekly: number }[] = [
  { name: "MD500/530", hourly: 750.75, weekly: 35044.625 },
];

const LOCALS_SEED = [
  { localNumber: "125", name: "IBEW Local 125", region: "Portland, OR", hourlyWage: 62.5 },
  { localNumber: "77", name: "IBEW Local 77", region: "Seattle, WA", hourlyWage: 64.2 },
  { localNumber: "1245", name: "IBEW Local 1245", region: "Vacaville, CA", hourlyWage: 68.9 },
];

export async function seedIfEmpty(): Promise<void> {
  const existing = await db.select().from(usersTable).limit(1);
  if (existing.length > 0) return;

  logger.info("Seeding initial Winco data...");

  await db.insert(usersTable).values([
    {
      name: "Winco Administrator",
      email: "admin@winco.com",
      passwordHash: hashPassword("winco123"),
      role: "Administrator",
      active: true,
    },
    {
      name: "Ross Palubeski",
      email: "estimator@winco.com",
      passwordHash: hashPassword("winco123"),
      role: "Estimator",
      active: true,
    },
    {
      name: "Winco Viewer",
      email: "viewer@winco.com",
      passwordHash: hashPassword("winco123"),
      role: "Viewer",
      active: true,
    },
  ]);

  await db.insert(aircraftTable).values(
    AIRCRAFT_BASIS.map((a) => ({ name: a.name, active: true })),
  );
  const aircraft = await db.select().from(aircraftTable);
  const acByName = new Map(aircraft.map((a) => [a.name, a.id]));

  const [schedule] = await db
    .insert(rateSchedulesTable)
    .values({
      name: "Winco Standard 2026-2035 v1",
      description: "Authoritative standard rate schedule (2025-2035).",
      isDefault: true,
      active: true,
    })
    .returning();

  const itemRows = await db
    .insert(rateScheduleItemsTable)
    .values(
      RATE_ITEMS.map((it, idx) => ({
        scheduleId: schedule.id,
        itemKey: it.itemKey,
        label: it.label,
        section: it.section,
        unit: it.unit,
        minNote: it.minNote ?? null,
        sortOrder: idx + 1,
        derivedRule: it.derivedRule ?? null,
      })),
    )
    .returning();

  const valueRows: { scheduleItemId: number; year: number; rate: number }[] = [];
  for (const row of RATE_ROWS) {
    const year = row[0];
    for (let i = 0; i < RATE_ITEMS.length; i++) {
      valueRows.push({
        scheduleItemId: itemRows[i].id,
        year,
        rate: row[i + 1],
      });
    }
  }
  await db.insert(rateScheduleValuesTable).values(valueRows);

  await db.insert(pricingConfigTable).values({
    annualInflation: 0.05,
    perDiemDirectbillThreshold: 284,
  });

  await db.insert(largeProjectCostBasisTable).values(
    AIRCRAFT_BASIS.map((a) => ({
      aircraftId: acByName.get(a.name)!,
      baseYear: 2024,
      hourlyCost: a.hourly,
      weeklyCost: a.weekly,
      source: "Large Project Pricing Calculator (Aug 25)",
    })),
  );

  await db.insert(marginTiersTable).values([
    { label: "0%", margin: 0, isDefault: false },
    { label: "12.5%", margin: 0.125, isDefault: true },
    { label: "15%", margin: 0.15, isDefault: false },
    { label: "17.5%", margin: 0.175, isDefault: false },
    { label: "20%", margin: 0.2, isDefault: false },
  ]);

  await db.insert(burdenConfigTable).values({
    ficaSs: 0.062,
    ficaSsWageBase: 168600,
    ficaMed: 0.0145,
    futaEffective: 0.006,
    sutaEffective: 0.02,
    wcRate: 0.08,
    wcBasis: "straight_time",
    glPct: 0.0,
    otherPct: 0.0,
  });

  await db.insert(classificationsTable).values([
    { label: "Foreman", wageFactor: 1.15, sortOrder: 1, active: true },
    { label: "Journeyman Lineman", wageFactor: 1.0, sortOrder: 2, active: true },
    { label: "Apprentice", wageFactor: 0.7, sortOrder: 3, active: true },
    { label: "Groundman / Operator", wageFactor: 0.85, sortOrder: 4, active: true },
  ]);

  await db.insert(localsTable).values(
    LOCALS_SEED.map((l) => ({
      localNumber: l.localNumber,
      name: l.name,
      agreement: "Outside Line Construction",
      region: l.region,
      hourlyWage: l.hourlyWage,
      hw: 8.5,
      neapType: "pct" as const,
      neapAmount: 0.03,
      hra: 2.0,
      ltd: 0.35,
      jatc: 0.85,
      otherFlat: 0,
      otherPct: 0,
      otConfig: DEFAULT_OT_CONFIG,
      verified: false,
      source: "Requires CBA verification",
      notes: "Placeholder fringe data pending CBA verification.",
    })),
  );

  logger.info("Seed complete.");
}
