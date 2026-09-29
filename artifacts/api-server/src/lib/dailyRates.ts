import {
  db,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { logger } from "./logger";

// Cached numeric cells from attached_assets/2026-2035_rates_1790697514410.xlsx,
// sheet1, rows 5–14: A=year, P=blended AC hourly, N=lineman day,
// J=trailer day (NOT column I's weekly trailer). Keep Excel's cached precision;
// round only at the pricing engine's currency boundary.
export const DAILY_WORKBOOK_RATES = [
  { year: 2026, ac_blended_hourly: 3797.7777777777778, lineman_day: 2304, trailer_day: 300 },
  { year: 2027, ac_blended_hourly: 3987.6666666666665, lineman_day: 2488.2666666666669, trailer_day: 315 },
  { year: 2028, ac_blended_hourly: 4187.05, lineman_day: 2687.3333333333335, trailer_day: 330.75 },
  { year: 2029, ac_blended_hourly: 4396.4025000000001, lineman_day: 2902.2666666666664, trailer_day: 347.28749999999997 },
  { year: 2030, ac_blended_hourly: 4616.2226250000012, lineman_day: 3047.3799999999997, trailer_day: 364.65187499999996 },
  { year: 2031, ac_blended_hourly: 4847.0337562500008, lineman_day: 3199.7489999999998, trailer_day: 382.88446874999994 },
  { year: 2032, ac_blended_hourly: 5089.3854440625009, lineman_day: 3359.7364500000003, trailer_day: 402.02869218749993 },
  { year: 2033, ac_blended_hourly: 5343.8547162656259, lineman_day: 3527.7232725000008, trailer_day: 422.13012679687489 },
  { year: 2034, ac_blended_hourly: 5611.0474520789076, lineman_day: 3704.1094361250002, trailer_day: 443.23663313671869 },
  { year: 2035, ac_blended_hourly: 5891.5998246828531, lineman_day: 3889.3149079312511, trailer_day: 465.39846479355458 },
] as const;

export const STANDARD_SCHEDULE_NAME = "Winco Standard 2026-2035 v1";
export const DAILY_RATE_ITEMS = [
  { itemKey: "ac_blended_hourly", label: "AC Blended Hourly", section: "weekly", unit: "per_hour", sortOrder: 11 },
  { itemKey: "lineman_day", label: "Lineman / Day", section: "weekly", unit: "per_day_per_lineman", sortOrder: 12 },
] as const;
// Already supplied by seed.ts on fresh installs. Older/customized canonical
// schedules can lack it; create it as an entered item without deriving/rounding.
const TRAILER_DAY_ITEM = {
  itemKey: "trailer_day", label: "Trailer / Day", section: "weekly", unit: "per_day", sortOrder: 9,
} as const;

type WorkbookKey = "ac_blended_hourly" | "lineman_day" | "trailer_day";
const WORKBOOK_KEYS: WorkbookKey[] = ["ac_blended_hourly", "lineman_day", "trailer_day"];

// Separating the insert plan makes it explicit that a preexisting rate (even
// zero or an edited value) wins over the workbook on every subsequent boot.
export function missingDailyValues(
  itemIds: Partial<Record<WorkbookKey, number>>,
  existing: ReadonlyArray<{ scheduleItemId: number; year: number }>,
): { scheduleItemId: number; year: number; rate: number }[] {
  const occupied = new Set(existing.map((v) => `${v.scheduleItemId}:${v.year}`));
  const additions: { scheduleItemId: number; year: number; rate: number }[] = [];
  for (const row of DAILY_WORKBOOK_RATES) {
    for (const key of WORKBOOK_KEYS) {
      const scheduleItemId = itemIds[key];
      if (scheduleItemId == null) continue;
      const identity = `${scheduleItemId}:${row.year}`;
      if (occupied.has(identity)) continue;
      additions.push({ scheduleItemId, year: row.year, rate: row[key] });
      occupied.add(identity);
    }
  }
  return additions;
}

// Run after seedIfEmpty on every boot. Name alone is not a unique DB constraint:
// ambiguous matches are an error rather than writing into an arbitrary default,
// clone, Brink placeholder, or user-created schedule.
export async function migrateDailyWorkbookRates(): Promise<void> {
  await db.transaction(async (tx) => {
    // Lock BEFORE reading: concurrent boots must not both observe a missing
    // item/cell and insert duplicates (these tables have no uniqueness indexes).
    // The two fixed int keys namespace this migration across all app processes.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(1748964951, 20262035)`);
    const schedules = await tx
      .select()
      .from(rateSchedulesTable)
      .where(eq(rateSchedulesTable.name, STANDARD_SCHEDULE_NAME));
    if (schedules.length === 0) {
      logger.info("Canonical Winco schedule not found; daily workbook migration skipped.");
      return;
    }
    if (schedules.length !== 1) {
      throw new Error(`Ambiguous canonical schedule "${STANDARD_SCHEDULE_NAME}" (${schedules.length} matches).`);
    }
    const schedule = schedules[0];
    const items = await tx
      .select()
      .from(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, schedule.id));
    const byKey = new Map(items.map((item) => [item.itemKey, item]));
    for (const definition of [...DAILY_RATE_ITEMS, TRAILER_DAY_ITEM]) {
      if (byKey.has(definition.itemKey)) continue;
      const [item] = await tx.insert(rateScheduleItemsTable).values({
        scheduleId: schedule.id,
        ...definition,
      }).returning();
      byKey.set(item.itemKey, item);
    }

    // Old seeds mark trailer_day as derived from trailer_wk / 7, which rounds
    // to cents on edits and prevents editing the workbook's daily value.
    // Detach ONLY that exact legacy derivation; leave every rate cell unchanged.
    const trailer = byKey.get("trailer_day");
    if (trailer?.derivedFromKey === "trailer_wk" && trailer.derivedOp === "divide" && trailer.derivedFactor === 7) {
      await tx.update(rateScheduleItemsTable).set({
        derivedFromKey: null, derivedOp: null, derivedFactor: null, derivedRule: null,
      }).where(eq(rateScheduleItemsTable.id, trailer.id));
    }

    const itemIds: Partial<Record<WorkbookKey, number>> = {};
    for (const key of WORKBOOK_KEYS) {
      const item = byKey.get(key);
      if (item) itemIds[key] = item.id;
    }
    const ids = Object.values(itemIds);
    const existing = ids.length
      ? await tx.select().from(rateScheduleValuesTable).where(inArray(rateScheduleValuesTable.scheduleItemId, ids))
      : [];
    const additions = missingDailyValues(itemIds, existing);
    if (additions.length) await tx.insert(rateScheduleValuesTable).values(additions);
    logger.info({ scheduleId: schedule.id, added: additions.length }, "Daily workbook rates ensured.");
  });
}