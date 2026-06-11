/**
 * Idempotent additive schema migration for the dev database.
 *
 * Why this exists:
 *   `drizzle-kit push` fails in non-interactive TTY environments AND prompts to
 *   DROP the `session` table (which is intentionally outside the Drizzle schema
 *   because connect-pg-simple can't create it under the esbuild bundle). Using
 *   raw `ALTER TABLE … ADD COLUMN IF NOT EXISTS` statements avoids both problems.
 *
 * Usage:
 *   pnpm --filter @workspace/scripts run migrate
 *
 * Safety:
 *   - Every statement uses IF NOT EXISTS / IF EXISTS so re-running is harmless.
 *   - Only additive changes (new columns, new indexes). Never drops anything.
 *   - Reads DATABASE_URL from the environment (same as the server).
 */
import pg from "pg";

const { Client } = pg;

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("ERROR: DATABASE_URL is not set");
  process.exit(1);
}

const MIGRATIONS: { label: string; sql: string }[] = [
  {
    label: "quotes: add terms_override (jsonb, nullable)",
    sql: "ALTER TABLE quotes ADD COLUMN IF NOT EXISTS terms_override jsonb",
  },
  {
    label: "locals: add archived (boolean not null default false)",
    sql: "ALTER TABLE locals ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false",
  },
];

async function run() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    for (const { label, sql } of MIGRATIONS) {
      process.stdout.write(`  • ${label} … `);
      await client.query(sql);
      console.log("ok");
    }
    console.log("Migration complete.");
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
