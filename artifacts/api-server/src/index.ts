import app from "./app";
import { ensureUnionDateIdentity } from "./lib/unionMigration";
import { pool } from "@workspace/db";
import { logger } from "./lib/logger";
import { ensureStorage } from "./lib/storage";
import { migrateDailyWorkbookRates } from "./lib/dailyRates";
import {
  seedIfEmpty,
  flagSeedAdminPasswordChange,
  migrateFleetToMd500530,
  migrateRateSets,
  migrateDerivedItemMetadata,
  syncLocals,
  backfillLocalRateYears,
  migrateQuoteAircraft,
} from "./lib/seed";

async function ensureSessionTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "session" (
      "sid" varchar NOT NULL PRIMARY KEY,
      "sess" json NOT NULL,
      "expire" timestamp(6) NOT NULL
    );
  `);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");`,
  );
}

// Additive DDL applied at boot for columns the Drizzle schema declares but
// existing databases may lack. drizzle-kit push is unusable in this repo (TTY +
// wants to drop the raw-SQL session table), so additive columns are applied
// here idempotently. Must run before any query touches usersTable.
async function ensureUserColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false;`,
  );
}

// Additive DDL for the locals table. The archived column was added to the
// Drizzle schema after some dev databases were already created, so it must be
// applied idempotently at boot. Must run before syncLocals() selects all locals.
async function ensureLocalsColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "locals" ADD COLUMN IF NOT EXISTS "archived" boolean NOT NULL DEFAULT false;`,
  );
}

// Additive DDL for the fringe-categories overhaul. Adds the new named fringe
// columns to both the locals and local_rate_years tables, then carries the
// legacy `hw` (Health & Welfare) value into the new `lineco` column. The old
// hw/ltd/other_flat/other_pct columns are intentionally left in place — the
// Drizzle schema simply no longer selects them. Must run before any query
// touches these tables (i.e. before syncLocals / backfillLocalRateYears).
async function ensureLocalsFringeColumns(): Promise<void> {
  const FRINGE_COLUMNS: { col: string; type: string; def: string }[] = [
    { col: "amf_type", type: "text", def: "'flat'" },
    { col: "amf_amount", type: "double precision", def: "0" },
    { col: "uhealth_type", type: "text", def: "'flat'" },
    { col: "uhealth_amount", type: "double precision", def: "0" },
    { col: "uoshe_type", type: "text", def: "'flat'" },
    { col: "uoshe_amount", type: "double precision", def: "0" },
    { col: "lineco", type: "double precision", def: "0" },
    { col: "ullmcc", type: "double precision", def: "0" },
    { col: "nlmcc", type: "double precision", def: "0" },
    { col: "uind", type: "double precision", def: "0" },
    { col: "nebf", type: "double precision", def: "3" },
  ];
  for (const table of ["locals", "local_rate_years"]) {
    for (const { col, type, def } of FRINGE_COLUMNS) {
      await pool.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${col}" ${type} NOT NULL DEFAULT ${def};`,
      );
    }
    await pool.query(`DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = '${table}' AND column_name = 'hw'
  ) THEN
    EXECUTE 'UPDATE ${table} SET lineco = hw WHERE lineco = 0 AND hw <> 0';
  END IF;
END $$;`);
  }
}

// Additive DDL for the per-line weeks model. The `weeks` column was added to the
// Drizzle schema after some databases were already created; without it every
// line-item query fails (the schema now selects the column). It is applied
// idempotently here. When the column is first created we run a ONE-TIME backfill
// so pre-existing quotes preserve their prior effective totals: the old totals
// logic multiplied non-mob, weeksApplied=false lines (standard weekly + lineman)
// by the quote's project weeks (NULL → 1); mob lines were never multiplied and
// aircraft lines (weeksApplied=true) already baked weeks into their extension, so
// both correctly stay at the default weeks=1. The backfill is guarded on the
// column not yet existing so a reboot never resets user-edited line weeks.
// Additive DDL for the show_project_total flag on quotes. Defaults to true
// for existing rows (preserves prior behaviour); the value is then auto-set
// on save based on weeksOnProject, or can be overridden manually via the toggle.
async function ensureQuoteCountColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "crew_size" integer NOT NULL DEFAULT 6;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "lineman_count" integer NOT NULL DEFAULT 4;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "truck_count" integer NOT NULL DEFAULT 3;`,
  );
}

async function ensureQuoteColumns(): Promise<void> {
  await pool.query(`ALTER TABLE quote_documents ADD COLUMN IF NOT EXISTS source_fingerprint text`);
  await pool.query(`ALTER TABLE quotes ADD COLUMN IF NOT EXISTS page_breaks jsonb`);
  await pool.query(`ALTER TABLE quotes ADD COLUMN IF NOT EXISTS large_project_extras jsonb`);
  await pool.query(`ALTER TABLE quotes
    ADD COLUMN IF NOT EXISTS daily_quote boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS billable_days double precision NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS trailer_count integer NOT NULL DEFAULT 1`);
  await pool.query(`ALTER TABLE quote_aircraft
    ADD COLUMN IF NOT EXISTS daily_flight_hours double precision NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS daily_mob_hours double precision NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS daily_demob_hours double precision NOT NULL DEFAULT 0`);
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "show_project_total" boolean NOT NULL DEFAULT true;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "quote_type" text NOT NULL DEFAULT 'project_total';`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "exclude_aircraft" boolean NOT NULL DEFAULT false;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "hours_per_day" integer;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory_name" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory_title" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory_entity" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory_label" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_name" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_title" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_entity" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "signatory2_label" text;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "rate_set_id" integer;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "days_per_week" integer NOT NULL DEFAULT 6;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "use_daily_rate" boolean NOT NULL DEFAULT false;`,
  );
  // Exclusive-use pricing: optional per-quote overrides for the two aircraft rates.
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "eu_weekly_rate" double precision;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "eu_hourly_rate" double precision;`,
  );
}

// Additive DDL for the rate_sets registry (the unifying pricing selector that
// references existing rate schedules / escalator config). drizzle push is
// unusable here, so the table + its unique seed-key index are created
// idempotently with raw DDL. The migration that seeds the built-in sets lives
// in seed.ts (migrateRateSets), run after seeding.
async function ensureRateSetsTable(): Promise<void> {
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
  await pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS "rate_sets_seed_key_idx" ON "rate_sets" ("seed_key");`,
  );
}

// Additive DDL for the admin weekly per-diem defaults on pricing_config. These
// replace the previously hardcoded weekly per-diem (7 days). Defaults preserve
// prior behaviour (enabled, 7 days).
async function ensurePricingConfigColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "pricing_config" ADD COLUMN IF NOT EXISTS "weekly_per_diem_enabled" boolean NOT NULL DEFAULT true;`,
  );
  await pool.query(
    `ALTER TABLE "pricing_config" ADD COLUMN IF NOT EXISTS "weekly_per_diem_days" integer NOT NULL DEFAULT 7;`,
  );
}

// Additive DDL for the preview-staleness markers on quotes. Two nullable
// timestamps track when line items were last generated and when a
// pricing-relevant input last changed; the preview is "behind" when the inputs
// changed after the last generation (or were never generated). Applied
// idempotently here because drizzle push is unusable in this environment.
async function ensureQuoteStalenessColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "line_items_generated_at" timestamp;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "pricing_inputs_updated_at" timestamp;`,
  );
}

// Creates the signatories table (config for the quote signature block) and
// seeds a sensible default set the first time it is created. drizzle-kit push is
// unusable in this repo (TTY + wants to drop the raw-SQL session table), so the
// table is created here idempotently with raw DDL. The default seed runs ONLY
// when the table is first created so an admin who deletes every signatory does
// not get them recreated on the next boot. Seth Gunsauls is intentionally NOT
// seeded (he was removed as a built-in signatory).
async function ensureSignatories(): Promise<void> {
  const { rows: existed } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_name = 'signatories';`,
  );
  const tableExisted = existed.length > 0;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "signatories" (
      "id" serial PRIMARY KEY,
      "name" text NOT NULL,
      "title" text NOT NULL DEFAULT '',
      "entity" text NOT NULL DEFAULT '',
      "sort_order" integer NOT NULL DEFAULT 0,
      "active" boolean NOT NULL DEFAULT true
    );
  `);
  if (!tableExisted) {
    await pool.query(
      `INSERT INTO "signatories" ("name", "title", "entity", "sort_order", "active")
       VALUES ($1, $2, $3, $4, $5);`,
      ["Trever Walker", "President", "Winco, Inc.", 1, true],
    );
  }
}

async function ensureLinemanDetailColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "quote_lineman_detail" ADD COLUMN IF NOT EXISTS "schedule_snapshot" jsonb;`,
  );
}

async function ensureQuoteMobColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_truck_miles" integer;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_per_diem_days" integer;`,
  );
  await pool.query(
    `ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "mob_lineman_hours" integer;`,
  );
}

async function ensureLineItemColumns(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'quote_line_items' AND column_name = 'weeks';`,
  );
  const hadColumn = rows.length > 0;
  await pool.query(
    `ALTER TABLE "quote_line_items" ADD COLUMN IF NOT EXISTS "weeks" double precision NOT NULL DEFAULT 1;`,
  );
  if (!hadColumn) {
    await pool.query(
      `UPDATE quote_line_items li
       SET weeks = COALESCE(q.weeks_on_project, 1)
       FROM quotes q
       WHERE li.quote_id = q.id
         AND li.weeks_applied = false
         AND li.section <> 'mobdemob';`,
    );
  }
  await pool.query(
    `ALTER TABLE "quote_line_items" ADD COLUMN IF NOT EXISTS "unit" text;`,
  );
  await pool.query(
    `ALTER TABLE "quote_line_items" ADD COLUMN IF NOT EXISTS "noun" text;`,
  );
}

// Additive DDL for the structured rate-schedule-item derivation model + the
// optional per-item escalator. These replace the old hardcoded derive() cases
// with metadata the engine reads generically. drizzle push is unusable here, so
// the columns are applied idempotently. The structured fields are backfilled
// from the legacy derived_rule text by migrateDerivedItemMetadata (in seed.ts).
async function ensureRateScheduleItemColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "rate_schedule_items" ADD COLUMN IF NOT EXISTS "derived_from_key" text;`,
  );
  await pool.query(
    `ALTER TABLE "rate_schedule_items" ADD COLUMN IF NOT EXISTS "derived_op" text;`,
  );
  await pool.query(
    `ALTER TABLE "rate_schedule_items" ADD COLUMN IF NOT EXISTS "derived_factor" double precision;`,
  );
  await pool.query(
    `ALTER TABLE "rate_schedule_items" ADD COLUMN IF NOT EXISTS "escalator" double precision;`,
  );
}

// Additive DDL for the admin-only cost-basis provenance fields. Both are
// internal and never reach a customer document.
async function ensureCostBasisColumns(): Promise<void> {
  await pool.query(
    `ALTER TABLE "large_project_cost_basis" ADD COLUMN IF NOT EXISTS "cost_basis_as_of" date;`,
  );
  await pool.query(
    `ALTER TABLE "large_project_cost_basis" ADD COLUMN IF NOT EXISTS "basis_note" text;`,
  );
}

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function main(): Promise<void> {
  ensureStorage();
  try {
    await ensureSessionTable();
  } catch (err) {
    logger.error({ err }, "Failed to ensure session table");
  }
  try {
    await ensureUserColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure user columns");
  }
  try {
    await ensureLocalsColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure locals columns");
  }
  try {
    await ensureLocalsFringeColumns();
    await ensureUnionDateIdentity();
  } catch (err) {
    logger.error({ err }, "Failed to ensure locals fringe columns");
  }
  try {
    await ensureQuoteCountColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure quote count columns");
  }
  try {
    await ensureQuoteColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure quote columns");
  }
  try {
    await ensureQuoteStalenessColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure quote staleness columns");
  }
  try {
    await ensureRateSetsTable();
  } catch (err) {
    logger.error({ err }, "Failed to ensure rate_sets table");
  }
  try {
    await ensurePricingConfigColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure pricing config columns");
  }
  try {
    await ensureSignatories();
  } catch (err) {
    logger.error({ err }, "Failed to ensure signatories table");
  }
  try {
    await ensureLinemanDetailColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure lineman detail columns");
  }
  try {
    await ensureQuoteMobColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure quote mob columns");
  }
  try {
    await ensureLineItemColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure line item columns");
  }
  try {
    await ensureRateScheduleItemColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure rate schedule item columns");
  }
  try {
    await ensureCostBasisColumns();
  } catch (err) {
    logger.error({ err }, "Failed to ensure cost basis columns");
  }
  try {
    await seedIfEmpty();
  } catch (err) {
    logger.error({ err }, "Seeding failed");
  }
  try {
    await flagSeedAdminPasswordChange();
  } catch (err) {
    logger.error({ err }, "Seed admin password-change flagging failed");
  }
  try {
    await migrateFleetToMd500530();
  } catch (err) {
    logger.error({ err }, "Fleet migration failed");
  }
  try {
    await migrateRateSets();
  } catch (err) {
    logger.error({ err }, "Rate sets migration failed");
  }
  try {
    await migrateDerivedItemMetadata();
  } catch (err) {
    logger.error({ err }, "Derived item metadata backfill failed");
  }
  try {
    await migrateDailyWorkbookRates();
  } catch (err) {
    logger.error({ err }, "Daily workbook rate migration failed");
  }
  try {
    await syncLocals();
  } catch (err) {
    logger.error({ err }, "Union local sync failed");
  }
  try {
    await backfillLocalRateYears();
  } catch (err) {
    logger.error({ err }, "Local rate-year backfill failed");
  }
  try {
    await migrateQuoteAircraft();
  } catch (err) {
    logger.error({ err }, "Quote aircraft backfill failed");
  }

  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
  });
}

void main();
