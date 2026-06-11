import app from "./app";
import { pool } from "@workspace/db";
import { logger } from "./lib/logger";
import { ensureStorage } from "./lib/storage";
import {
  seedIfEmpty,
  flagSeedAdminPasswordChange,
  migrateFleetToMd500530,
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
