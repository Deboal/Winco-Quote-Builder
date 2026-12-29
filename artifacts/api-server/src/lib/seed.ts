import {
  db,
  pool,
  usersTable,
  aircraftTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  rateSetsTable,
  pricingConfigTable,
  largeProjectCostBasisTable,
  marginTiersTable,
  localsTable,
  localRateYearsTable,
  localRoleWagesTable,
  burdenConfigTable,
  classificationsTable,
  quotesTable,
  quoteAircraftTable,
} from "@workspace/db";
import type { OtConfig } from "@workspace/db";
import { eq, inArray, and, ne } from "drizzle-orm";
import { hashPassword, verifyPassword } from "./auth";
import { DEFAULT_OT_CONFIG, defaultAvgHoursForPricingPath } from "./pricing";
import { logger } from "./logger";
import { DAILY_RATE_ITEMS, DAILY_WORKBOOK_RATES } from "./dailyRates";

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

// Idempotent migration that backfills the rate_sets registry — the unifying
// pricing selector that references existing structures. seedIfEmpty
// short-circuits once a user exists, so this runs separately on every boot and
// guards each built-in set by its stable seed_key, never overwriting a set an
// admin has since edited. Creates:
//   - one "schedule" set per existing rate_schedule (delegates lookups to it)
//   - one "escalator" set ("Large Project") driven by pricing_config inflation
//   - a "Brink" placeholder: a schedule set backed by a CLONE of the default
//     schedule's item structure with every rate ZEROED (no invented numbers)
export async function migrateRateSets(): Promise<void> {
  const schedules = await db.select().from(rateSchedulesTable);
  if (schedules.length === 0) return; // nothing to reference yet

  const existingSets = await db.select().from(rateSetsTable);
  const bySeedKey = new Map(
    existingSets
      .filter((s) => s.seedKey)
      .map((s) => [s.seedKey as string, s] as const),
  );

  // Schedule ids already backed by a rate set (under ANY seed key). The Brink
  // placeholder schedule is created below with its own `brink` set, so without
  // this guard a later boot's generic loop would ALSO create a `schedule:<id>`
  // set for it — yielding two Brink entries in the quote selector.
  const coveredScheduleIds = new Set(
    existingSets
      .filter((s) => s.method === "schedule" && s.scheduleId != null)
      .map((s) => s.scheduleId as number),
  );

  // One schedule-backed set per existing rate schedule.
  let order = 1;
  for (const sch of schedules) {
    const seedKey = `schedule:${sch.id}`;
    if (!bySeedKey.has(seedKey) && !coveredScheduleIds.has(sch.id)) {
      await db.insert(rateSetsTable).values({
        name: sch.isDefault ? "Standard Winco" : sch.name,
        description: sch.description ?? null,
        method: "schedule",
        pricingPath: "standard",
        scheduleId: sch.id,
        appliesMargin: false,
        active: sch.active,
        isDefault: sch.isDefault,
        sortOrder: order,
        seedKey,
      });
      coveredScheduleIds.add(sch.id);
    }
    order += 1;
  }

  // One-time cleanup: an earlier boot (before the guard above) could have
  // created BOTH a `brink` set and a generic `schedule:<brinkId>` set for the
  // same Brink placeholder schedule. Drop any duplicate schedule-backed set so
  // Brink appears exactly once. Keeps the canonical `brink` set.
  const brinkSet = existingSets.find((s) => s.seedKey === "brink");
  if (brinkSet?.scheduleId != null) {
    await db
      .delete(rateSetsTable)
      .where(
        and(
          eq(rateSetsTable.scheduleId, brinkSet.scheduleId),
          ne(rateSetsTable.id, brinkSet.id),
        ),
      );
  }

  // Escalator set for Large Project pricing (base-year cost compounded yearly).
  if (!bySeedKey.has("large-project")) {
    const [cfg] = await db.select().from(pricingConfigTable).limit(1);
    const [basis] = await db
      .select()
      .from(largeProjectCostBasisTable)
      .limit(1);
    await db.insert(rateSetsTable).values({
      name: "Large Project",
      description: "Escalator pricing: base-year cost compounded annually.",
      method: "escalator",
      pricingPath: "large_project",
      baseYear: basis?.baseYear ?? 2024,
      annualRate: cfg?.annualInflation ?? 0.05,
      appliesMargin: true,
      active: true,
      isDefault: false,
      sortOrder: 50,
      seedKey: "large-project",
    });
  }

  // Brink placeholder — a schedule set backed by a zero-valued clone of the
  // default schedule's structure. Intentionally seeds ZEROS (placeholders),
  // never invented Brink numbers; an estimator fills these in later.
  if (!bySeedKey.has("brink")) {
    const defaultSchedule = schedules.find((s) => s.isDefault) ?? schedules[0];
    const items = await db
      .select()
      .from(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, defaultSchedule.id));
    const [brinkSchedule] = await db
      .insert(rateSchedulesTable)
      .values({
        name: "Brink (placeholder)",
        description:
          "Placeholder Brink schedule — all rates zero until provided.",
        isDefault: false,
        active: true,
      })
      .returning();
    if (items.length > 0) {
      // Copy the item STRUCTURE only — NO values. Brink is a placeholder with
      // no provided rates; seeding zeros would be invented data that silently
      // prices quotes at $0 instead of surfacing "rates not provided" (the rate
      // resolver throws out-of-coverage when a year has no value).
      await db.insert(rateScheduleItemsTable).values(
        items.map((it) => ({
          scheduleId: brinkSchedule.id,
          itemKey: it.itemKey,
          label: it.label,
          section: it.section,
          unit: it.unit,
          minNote: it.minNote,
          sortOrder: it.sortOrder,
          derivedRule: it.derivedRule,
          derivedFromKey: it.derivedFromKey,
          derivedOp: it.derivedOp,
          derivedFactor: it.derivedFactor,
        })),
      );
    }
    await db.insert(rateSetsTable).values({
      name: "Brink",
      description: "Brink pricing (placeholder — rates not yet provided).",
      method: "schedule",
      pricingPath: "standard",
      scheduleId: brinkSchedule.id,
      appliesMargin: false,
      active: true,
      isDefault: false,
      sortOrder: 60,
      seedKey: "brink",
    });
  }

  // Brink must stay an EMPTY placeholder. Earlier seeds inserted rate:0 rows for
  // every item/year; strip any zero placeholder values so quote resolution
  // surfaces "rates not provided" (out-of-coverage) rather than silently pricing
  // Brink at $0. Real non-zero admin entries are preserved. Runs every boot.
  const [brinkSetRow] = await db
    .select()
    .from(rateSetsTable)
    .where(eq(rateSetsTable.seedKey, "brink"));
  if (brinkSetRow?.scheduleId != null) {
    const brinkItemIds = (
      await db
        .select({ id: rateScheduleItemsTable.id })
        .from(rateScheduleItemsTable)
        .where(eq(rateScheduleItemsTable.scheduleId, brinkSetRow.scheduleId))
    ).map((r) => r.id);
    if (brinkItemIds.length > 0) {
      await db
        .delete(rateScheduleValuesTable)
        .where(
          and(
            inArray(rateScheduleValuesTable.scheduleItemId, brinkItemIds),
            eq(rateScheduleValuesTable.rate, 0),
          ),
        );
    }
  }

  logger.info("Rate sets registry ensured.");
}

// Idempotent backfill of the structured derivation fields for databases seeded
// before they existed. Parses the legacy `derived_rule` text ("X = base x N" or
// "X = base / N") into derivedFromKey/derivedOp/derivedFactor for any item that
// has a rule but no structured derivation yet. Runs on every boot; once a row is
// populated it is skipped, so it never overwrites admin edits.
export async function migrateDerivedItemMetadata(): Promise<void> {
  const items = await db.select().from(rateScheduleItemsTable);
  for (const it of items) {
    if (it.derivedFromKey != null) continue; // already structured
    if (!it.derivedRule) continue; // entered row, nothing to derive
    // RHS of "target = <base> <op> <factor>"
    const rhs = it.derivedRule.split("=")[1]?.trim();
    if (!rhs) continue;
    const mult = rhs.match(/^(\S+)\s*[x*]\s*([\d.]+)$/i);
    const div = rhs.match(/^(\S+)\s*\/\s*([\d.]+)$/);
    let fromKey: string | null = null;
    let op: "multiply" | "divide" | null = null;
    let factor: number | null = null;
    if (mult) {
      fromKey = mult[1];
      op = "multiply";
      factor = Number(mult[2]);
    } else if (div) {
      fromKey = div[1];
      op = "divide";
      factor = Number(div[2]);
    }
    if (fromKey == null || factor == null || Number.isNaN(factor)) continue;
    await db
      .update(rateScheduleItemsTable)
      .set({ derivedFromKey: fromKey, derivedOp: op, derivedFactor: factor })
      .where(eq(rateScheduleItemsTable.id, it.id));
  }
  logger.info("Derived rate-item metadata backfilled.");
}

// Appendix A1 — columns in order. Derived rows carry the structured derivation
// (base item key + operation + factor); `derivedRule` is the human-readable
// echo of the same relationship, kept for display only.
const RATE_ITEMS: {
  itemKey: string;
  label: string;
  section: "mobdemob" | "weekly";
  unit: string;
  minNote?: string;
  derivedRule?: string;
  derivedFromKey?: string;
  derivedOp?: "multiply" | "divide";
  derivedFactor?: number;
}[] = [
  { itemKey: "mileage", label: "Mileage", section: "mobdemob", unit: "per_mile" },
  { itemKey: "ac_hourly_mob", label: "AC Hourly MOB", section: "mobdemob", unit: "per_hour" },
  { itemKey: "per_diem", label: "Per Diem / Lodging", section: "mobdemob", unit: "per_day_per_crew" },
  { itemKey: "lineman_st", label: "Lineman ST", section: "mobdemob", unit: "per_hour" },
  { itemKey: "weekly_ac", label: "Weekly AC", section: "weekly", unit: "per_week" },
  { itemKey: "ac_hourly", label: "AC Hourly", section: "weekly", unit: "per_hour", minNote: "18 hr/week minimum" },
  { itemKey: "lineman_dt", label: "Lineman DT", section: "weekly", unit: "per_hour", derivedRule: "lineman_dt = lineman_st x 2", derivedFromKey: "lineman_st", derivedOp: "multiply", derivedFactor: 2 },
  { itemKey: "trailer_wk", label: "Trailer & Tooling", section: "weekly", unit: "per_week" },
  { itemKey: "trailer_day", label: "Trailer / Day", section: "weekly", unit: "per_day" },
  { itemKey: "linemen_6_10", label: "Linemen 6-10", section: "weekly", unit: "per_week_per_lineman", derivedRule: "linemen_6_10 = lineman_st x 80", derivedFromKey: "lineman_st", derivedOp: "multiply", derivedFactor: 80 },
  ...DAILY_RATE_ITEMS,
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

// Default journeyman ("JL") scale used by the Winco Lineman Rate Calculator for
// 2026 (~2.5%/yr). The calculator treats wage as a single scale, not per-local,
// so every library local defaults to this unless a verified local wage is known.
const JOURNEYMAN_SCALE_2026 = 69.41;

// NEAP-% and Other-% are stored as percentage NUMBERS (e.g. 25 means 25%, 1.1
// means 1.1%), matching the calculator's LOCAL_DB. The pricing engine divides by
// 100. NEAP flat amounts and all other flat fringes are dollars per hour worked.

// OT presets, resolved into the stored OtConfig shape. The calculator's
// d8_15_16_2 ("Winco default") is the only preset referenced by the library.
const OT_PRESETS: Record<string, OtConfig> = {
  d8_15_16_2: {
    mode: "daily",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 16,
    dtMult: 2.0,
    satMult: 1.5,
    sunMult: 2.0,
    holMult: 2.0,
  },
  d8_15_12_2: {
    mode: "daily",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 12,
    dtMult: 2.0,
    satMult: 1.5,
    sunMult: 2.0,
    holMult: 2.0,
  },
  outside_dt8: {
    mode: "daily",
    dailyReg: 8,
    otMult: 2.0,
    dailyDT: 8,
    dtMult: 2.0,
    satMult: 2.0,
    sunMult: 2.0,
    holMult: 2.0,
  },
  weekly40: {
    mode: "weekly40",
    dailyReg: 8,
    otMult: 1.5,
    dailyDT: 12,
    dtMult: 2.0,
    satMult: 1.0,
    sunMult: 2.0,
    holMult: 2.0,
  },
};

interface LocalLibEntry {
  localNumber: string;
  name: string;
  agreement: string;
  verified: boolean;
  verifiedDate?: string;
  effectiveDate?: string; // ISO date for verified locals
  otPreset: keyof typeof OT_PRESETS;
  hw: number;
  neapType: "flat" | "pct";
  neap: number;
  hra: number;
  ltd: number;
  jatc: number;
  otherFlat: number;
  otherPct: number;
  note: string;
}

// Transcribed from the Winco Lineman Rate Calculator's LOCAL_DB (full IBEW
// library across NW Line JATC, ALB, Western Line, Southwestern, Mountain
// West/States, and the Northeast).
const LOCAL_LIBRARY: LocalLibEntry[] = [
  // ── NW Line JATC ──
  { localNumber: "125", name: "Local 125 – Portland, OR", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 19.84, neapType: "flat", neap: 13.5, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC rates are login-gated. Oregon jurisdiction. Verify fringe + OT schedule with current Four Local Agreement." },
  { localNumber: "77", name: "Local 77 – Seattle / Spokane / Kennewick, WA", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 20.5, neapType: "flat", neap: 14.0, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC. WA jurisdiction. Verify fringe + OT with Four Local Agreement." },
  { localNumber: "483", name: "Local 483 – Pendleton / Eastern OR & WA", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 18.75, neapType: "flat", neap: 12.75, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC. Eastern OR/WA. Verify fringe + OT with Four Local Agreement." },
  { localNumber: "659", name: "Local 659 – Salem / Medford, OR", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 18.75, neapType: "flat", neap: 13.0, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC. Southern Oregon. Verify fringe + OT with Four Local Agreement." },
  { localNumber: "76", name: "Local 76 – Tacoma, WA", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 20.0, neapType: "flat", neap: 13.75, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC. WA. Verify fringe + OT with Four Local Agreement." },
  { localNumber: "191", name: "Local 191 – Everett, WA", agreement: "NW Line JATC", verified: false, otPreset: "d8_15_16_2", hw: 20.0, neapType: "flat", neap: 13.75, hra: 1.5, ltd: 0.75, jatc: 0.55, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NW Line JATC. WA. Verify fringe + OT with Four Local Agreement." },

  // ── American Line Builders (ALB) ──
  { localNumber: "702", name: "Local 702 – Southern IL / MO / IN", agreement: "ALB – American Line Builders", verified: true, verifiedDate: "Jan 2026", effectiveDate: "2026-01-01", otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 1.36, otherPct: 1.1, note: "VERIFIED Jan 2026. LineCo $7.50/hr. NEAP = 25% of gross wages. Other flat = $1.35/hr Retiree Welfare + $0.01/hr NLMCC. Other% = ALBAT 1% + ALBAMF 0.1%. Verify OT schedule." },
  { localNumber: "1393", name: "Local 1393 – Northern Indiana (Calumet)", agreement: "ALB – American Line Builders", verified: true, verifiedDate: "Jan 2026", effectiveDate: "2026-01-01", otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.3, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "VERIFIED Jan 2026 (Agmt 6-1393-A). LineCo $7.50/hr. HRA $0.30/hr. NEAP = 25% gross. NLMCC $0.01/hr. ALBAT 1% + ALBAMF 0.1%. $0.45/hr FR clothing paid to employee, add separately if applicable. Verify OT schedule." },
  { localNumber: "369", name: "Local 369 – Kentucky", agreement: "ALB – American Line Builders", verified: true, verifiedDate: "Sep 2024 (eff. 1/6/25)", effectiveDate: "2025-01-06", otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 22, hra: 0.15, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "VERIFIED Sep 2024 (eff. 1/6/25). LineCo $7.50/hr. HRA $0.15/hr. NEAP = 22% gross. NLMCC $0.01/hr. ALBAT 1% + ALBAMF 0.1%. Verify OT schedule." },
  { localNumber: "159", name: "Local 159 – Tennessee / Alabama", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 159." },
  { localNumber: "71", name: "Local 71 – North Carolina", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 71." },
  { localNumber: "265", name: "Local 265 – ND / SD / MN", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 265." },
  { localNumber: "245", name: "Local 245 – Kansas / Missouri", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 245." },
  { localNumber: "388", name: "Local 388 – Michigan", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 388." },
  { localNumber: "1520", name: "Local 1520 – Ohio", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 1520." },
  { localNumber: "66", name: "Local 66 – Texas / Oklahoma", agreement: "ALB – American Line Builders", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "pct", neap: 25, hra: 0.0, ltd: 0.0, jatc: 0.0, otherFlat: 0.01, otherPct: 1.1, note: "ESTIMATED standard ALB structure. Verify fringe + OT for Local 66." },

  // ── Western Line Constructors NECA ──
  { localNumber: "47", name: "Local 47 – Southern California", agreement: "Western Line Constructors NECA", verified: true, verifiedDate: "Jun 2026 (CBA 2022–2027)", effectiveDate: "2026-06-01", otPreset: "d8_15_16_2", hw: 7.0, neapType: "flat", neap: 14.33, hra: 1.4, ltd: 0.0, jatc: 0.0, otherFlat: 0.0, otherPct: 1.25, note: "VERIFIED CBA 2022–2027, eff. 6/1/2026. LineCo $7.00/hr. NEAP $14.33/hr. HRA $1.40/hr. Other% = JATC 0.75% + AMF 0.50%. Verify OT schedule." },
  { localNumber: "1245", name: "Local 1245 – Northern CA / Nevada", agreement: "Western Line Constructors NECA", verified: true, verifiedDate: "Jun 2026 (CBA 2022–2027)", effectiveDate: "2026-06-01", otPreset: "d8_15_16_2", hw: 7.0, neapType: "flat", neap: 14.33, hra: 1.4, ltd: 0.0, jatc: 0.0, otherFlat: 0.0, otherPct: 1.25, note: "VERIFIED CBA 2022–2027, eff. 6/1/2026. Same agreement as Local 47. Verify OT schedule." },
  { localNumber: "396", name: "Local 396 – Nevada (Southern / Western)", agreement: "Western Line Constructors NECA", verified: false, otPreset: "d8_15_16_2", hw: 7.0, neapType: "flat", neap: 13.5, hra: 1.2, ltd: 0.0, jatc: 0.0, otherFlat: 0.0, otherPct: 1.25, note: "ESTIMATED Western Line structure. Verify fringe + OT." },

  // ── Southwestern / Mountain / Northeast ──
  { localNumber: "769", name: "Local 769 – Arizona / New Mexico", agreement: "Southwestern Line Constructors NECA", verified: false, otPreset: "d8_15_16_2", hw: 7.25, neapType: "flat", neap: 0.0, hra: 1.6, ltd: 0.0, jatc: 0.75, otherFlat: 0.04, otherPct: 0.0, note: "ESTIMATED 2023–2026 CBA. LineCo ~$7.25/hr. HRA $1.60/hr. NEAP not confirmed, enter manually. Verify fringe + OT." },
  { localNumber: "57", name: "Local 57 – Salt Lake City, UT", agreement: "Mountain West", verified: false, otPreset: "d8_15_16_2", hw: 7.5, neapType: "flat", neap: 11.0, hra: 0.5, ltd: 0.0, jatc: 0.5, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. Verify fringe + OT." },
  { localNumber: "111", name: "Local 111 – Colorado (Statewide)", agreement: "Mountain States NECA", verified: false, otPreset: "d8_15_16_2", hw: 8.0, neapType: "flat", neap: 10.5, hra: 0.5, ltd: 0.0, jatc: 0.5, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED 2020 CO agreement (outdated). Verify 2026 fringe + OT." },
  { localNumber: "113", name: "Local 113 – Denver / Front Range, CO", agreement: "Mountain States NECA", verified: false, otPreset: "d8_15_16_2", hw: 8.0, neapType: "flat", neap: 10.5, hra: 0.5, ltd: 0.0, jatc: 0.5, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. Verify 2026 fringe + OT." },
  { localNumber: "1049", name: "Local 1049 – New York (Long Island)", agreement: "Northeast", verified: false, otPreset: "d8_15_16_2", hw: 12.0, neapType: "flat", neap: 15.0, hra: 2.0, ltd: 0.0, jatc: 0.75, otherFlat: 0.0, otherPct: 0.0, note: "ESTIMATED. NY fringes tend to run higher. Verify fringe + OT." },
];

// Derive the human region (location) from the calculator name, e.g.
// "Local 125 – Portland, OR" → "Portland, OR".
function regionFromName(name: string): string {
  const parts = name.split(" – ");
  return parts.length > 1 ? parts[1] : name;
}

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
      mustChangePassword: true,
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
        derivedFromKey: it.derivedFromKey ?? null,
        derivedOp: it.derivedOp ?? null,
        derivedFactor: it.derivedFactor ?? null,
      })),
    )
    .returning();

  const valueRows: { scheduleItemId: number; year: number; rate: number }[] = [];
  for (const row of RATE_ROWS) {
    const year = row[0];
    for (let i = 0; i < 10; i++) {
      valueRows.push({
        scheduleItemId: itemRows[i].id,
        year,
        // New databases get the precise workbook trailer daily cell. Existing
        // databases are only backfilled (never overwritten) by the migration.
        rate: RATE_ITEMS[i].itemKey === "trailer_day"
          ? DAILY_WORKBOOK_RATES.find((r) => r.year === year)?.trailer_day ?? row[i + 1]
          : row[i + 1],
      });
    }
  }
  for (const row of DAILY_WORKBOOK_RATES) {
    for (const key of ["ac_blended_hourly", "lineman_day"] as const) {
      const item = itemRows.find((it) => it.itemKey === key);
      if (item) valueRows.push({ scheduleItemId: item.id, year: row.year, rate: row[key] });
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
    { label: "Foreman", sortOrder: 1, active: true },
    { label: "Journeyman Lineman", sortOrder: 2, active: true },
    { label: "Apprentice", sortOrder: 3, active: false },
    { label: "Groundman / Operator", sortOrder: 4, active: false },
  ]);

  logger.info("Seed complete.");
}

// Force a password change for the seed admin if it is still using the well-known
// default credential. Runs on every boot for databases that were seeded before
// the forced-change feature existed. Idempotent: once the admin changes their
// password, verifyPassword no longer matches "winco123" so the flag is left
// alone (and an admin who already cleared the flag is never re-flagged).
export async function flagSeedAdminPasswordChange(): Promise<void> {
  const [admin] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, "admin@winco.com"))
    .limit(1);
  if (!admin) return;
  if (admin.mustChangePassword) return;
  if (!verifyPassword("winco123", admin.passwordHash)) return;
  await db
    .update(usersTable)
    .set({ mustChangePassword: true, updatedAt: new Date() })
    .where(eq(usersTable.id, admin.id));
  logger.info("Flagged seed admin for forced password change.");
}

// Build the persisted rate fields for a library entry (everything except the
// base wage, which has its own preserve-vs-default logic in syncLocals).
function libRateFields(entry: LocalLibEntry) {
  return {
    name: entry.name,
    agreement: entry.agreement,
    region: regionFromName(entry.name),
    // Carry the obvious 1:1 fringe values from the researched library data:
    // the legacy `hw` (Health & Welfare) fund maps to LINECO, and NEAP / HRA /
    // JATC carry as-is. The remaining named categories (AMF, UHEALTH, UOSHE,
    // ULLMCC, NLMCC, UIND) start at 0 and NEBF defaults to 3% — estimators
    // re-verify these per the governing CBA.
    amfType: "flat",
    amfAmount: 0,
    uhealthType: "flat",
    uhealthAmount: 0,
    neapType: entry.neapType,
    neapAmount: entry.neap,
    uosheType: "flat",
    uosheAmount: 0,
    hra: entry.hra,
    lineco: entry.hw,
    ullmcc: 0,
    nlmcc: 0,
    uind: 0,
    jatc: entry.jatc,
    nebf: 3,
    otConfig: OT_PRESETS[entry.otPreset] ?? DEFAULT_OT_CONFIG,
    verified: entry.verified,
    effectiveDate: entry.effectiveDate ? new Date(entry.effectiveDate) : null,
    source: entry.verified
      ? `Verified ${entry.verifiedDate ?? ""}`.trim()
      : "Estimated — requires CBA verification",
    notes: entry.note,
  };
}

// Idempotently load the calculator's full union-local library. Runs on every
// boot: a fresh DB gets the full set; an existing DB has each local's rate data
// refreshed (upsert keyed by local number, no duplicates). An already-customized
// base wage is preserved; otherwise the 2026 journeyman scale is applied.
export async function syncLocals(): Promise<void> {
  const existing = await db.select().from(localsTable);
  const byNumber = new Map(existing.map((l) => [l.localNumber, l]));

  let inserted = 0;
  let updated = 0;
  for (const entry of LOCAL_LIBRARY) {
    const rateFields = libRateFields(entry);
    const current = byNumber.get(entry.localNumber);
    if (current) {
      const hourlyWage =
        current.hourlyWage > 0 ? current.hourlyWage : JOURNEYMAN_SCALE_2026;
      await db
        .update(localsTable)
        .set({ ...rateFields, hourlyWage, updatedAt: new Date() })
        .where(eq(localsTable.id, current.id));
      updated++;
    } else {
      await db.insert(localsTable).values({
        localNumber: entry.localNumber,
        hourlyWage: JOURNEYMAN_SCALE_2026,
        ...rateFields,
      });
      inserted++;
    }
  }
  logger.info({ inserted, updated }, "Union local library synced.");
}

// Seed per-year rate data for locals that predate the rate-year feature. For
// any local with no rate years yet, create a single rate year (derived from the
// local's effective-date year, else the current year) copying the legacy fringe
// and OT fields, with one role wage per active classification seeded from the
// local's journeyman base wage as a starting approximation. Idempotent: a
// local that already has any rate year is left untouched.
export async function backfillLocalRateYears(): Promise<void> {
  const locals = await db.select().from(localsTable);
  if (locals.length === 0) return;
  const existingYears = await db.select().from(localRateYearsTable);
  const localsWithYears = new Set(existingYears.map((y) => y.localId));
  await pool.query(`CREATE TABLE IF NOT EXISTS union_schedule_initializations (local_id integer PRIMARY KEY)`);
  const initialized = await pool.query<{ local_id: number }>(`SELECT local_id FROM union_schedule_initializations`);
  for (const row of initialized.rows) localsWithYears.add(row.local_id);
  const classifications = await db
    .select()
    .from(classificationsTable)
    .where(eq(classificationsTable.active, true));

  let created = 0;
  for (const local of locals) {
    if (localsWithYears.has(local.id)) continue;
    const year = local.effectiveDate
      ? new Date(local.effectiveDate).getFullYear()
      : new Date().getFullYear();
    const [rateYear] = await db
      .insert(localRateYearsTable)
      .values({
        localId: local.id,
        year,
        amfType: local.amfType,
        amfAmount: local.amfAmount,
        uhealthType: local.uhealthType,
        uhealthAmount: local.uhealthAmount,
        neapType: local.neapType,
        neapAmount: local.neapAmount,
        uosheType: local.uosheType,
        uosheAmount: local.uosheAmount,
        hra: local.hra,
        lineco: local.lineco,
        ullmcc: local.ullmcc,
        nlmcc: local.nlmcc,
        uind: local.uind,
        jatc: local.jatc,
        nebf: local.nebf,
        otConfig: local.otConfig ?? DEFAULT_OT_CONFIG,
        verified: local.verified,
        effectiveDate: local.effectiveDate,
        source: local.source,
        notes: local.notes,
      })
      .returning();
    if (classifications.length > 0) {
      await db.insert(localRoleWagesTable).values(
        classifications.map((c) => ({
          rateYearId: rateYear.id,
          classificationId: c.id,
          // Use the local's journeyman base wage as a starting approximation
          // for all classifications. Rates should be verified and updated to
          // the correct per-classification negotiated values.
          hourlyWage: local.hourlyWage,
        })),
      );
    }
    created++;
    await pool.query(`INSERT INTO union_schedule_initializations(local_id) VALUES ($1) ON CONFLICT DO NOTHING`, [local.id]);
  }
  logger.info({ created }, "Local rate years backfilled.");
}

// Backfill: give every existing quote a single quote_aircraft row derived from
// its legacy aircraftRequested text snapshot, so quotes created before the
// multi-aircraft feature open and price unchanged. Idempotent — skips any quote
// that already has at least one aircraft row.
export async function migrateQuoteAircraft(): Promise<void> {
  const quotes = await db.select().from(quotesTable);
  if (!quotes.length) return;
  const existing = await db.select().from(quoteAircraftTable);
  const haveRows = new Set(existing.map((a) => a.quoteId));
  const fleet = await db.select().from(aircraftTable);

  let created = 0;
  for (const q of quotes) {
    if (haveRows.has(q.id)) continue;
    let aircraftId: number | null = null;
    let aircraftName = q.aircraftRequested?.trim() || "Aircraft 1";
    if (q.aircraftRequested) {
      const match = fleet.find(
        (a) =>
          a.name.toLowerCase() === q.aircraftRequested!.toLowerCase() ||
          q.aircraftRequested!.toLowerCase().includes(a.name.toLowerCase()),
      );
      if (match) {
        aircraftId = match.id;
        aircraftName = match.name;
      }
    }
    await db.insert(quoteAircraftTable).values({
      quoteId: q.id,
      aircraftId,
      aircraftName,
      weeksOnProject:
        q.weeksOnProject && q.weeksOnProject > 0 ? q.weeksOnProject : 1,
      avgHoursPerWeek: defaultAvgHoursForPricingPath(q.pricingPath),
      sortOrder: 0,
    });
    created++;
  }
  if (created) logger.info({ created }, "Backfilled quote aircraft rows.");
}
