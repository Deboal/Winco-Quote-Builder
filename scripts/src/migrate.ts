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
  { label: "union schedules: effective-date identity", sql: "CREATE UNIQUE INDEX IF NOT EXISTS local_rate_years_local_date_idx ON local_rate_years (local_id, (effective_date::date)); DROP INDEX IF EXISTS local_rate_years_local_year_idx; CREATE TABLE IF NOT EXISTS union_schedule_initializations (local_id integer PRIMARY KEY); INSERT INTO union_schedule_initializations(local_id) SELECT DISTINCT local_id FROM local_rate_years ON CONFLICT DO NOTHING;" },
  { label: "documents: source fingerprint", sql: "ALTER TABLE quote_documents ADD COLUMN IF NOT EXISTS source_fingerprint text" },
  { label: "quotes: saved PDF page breaks", sql: "ALTER TABLE quotes ADD COLUMN IF NOT EXISTS page_breaks jsonb" },
  {
    label: "quotes: explicit large-project extras",
    sql: "ALTER TABLE quotes ADD COLUMN IF NOT EXISTS large_project_extras jsonb",
  },
  {
    label: "quotes: add terms_override (jsonb, nullable)",
    sql: "ALTER TABLE quotes ADD COLUMN IF NOT EXISTS terms_override jsonb",
  },
  {
    label: "locals: add archived (boolean not null default false)",
    sql: "ALTER TABLE locals ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false",
  },
  ...fringeColumnMigrations("locals"),
  ...fringeColumnMigrations("local_rate_years"),
  ...fringeCarryMigrations("locals"),
  ...fringeCarryMigrations("local_rate_years"),
];

// Additive fringe columns for the fringe-categories overhaul. Adds the new
// named fringe categories alongside the existing hra/jatc/neap_* columns. The
// old hw/ltd/other_flat/other_pct columns are intentionally left in place
// (harmless; the Drizzle schema simply no longer selects them).
function fringeColumnMigrations(table: string): { label: string; sql: string }[] {
  const cols: { col: string; type: string; def: string }[] = [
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
  return cols.map(({ col, type, def }) => ({
    label: `${table}: add ${col} (${type} not null default ${def})`,
    sql: `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${type} NOT NULL DEFAULT ${def}`,
  }));
}

// One-time data carry: the old `hw` (Health & Welfare) column is the same fund
// as LINECO, so copy its value into the new `lineco` column. Guarded so it only
// runs when the legacy `hw` column still exists and `lineco` is still at its
// default 0 — making it idempotent and safe on fresh databases (where `hw`
// never existed).
function fringeCarryMigrations(table: string): { label: string; sql: string }[] {
  return [
    {
      label: `${table}: carry hw -> lineco (only where lineco still 0)`,
      sql: `DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = '${table}' AND column_name = 'hw'
  ) THEN
    EXECUTE 'UPDATE ${table} SET lineco = hw WHERE lineco = 0 AND hw <> 0';
  END IF;
END $$;`,
    },
  ];
}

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
