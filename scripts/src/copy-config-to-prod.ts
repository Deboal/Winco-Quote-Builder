/**
 * Copy Winco configuration + user accounts from a SOURCE (test/dev) database
 * into a TARGET (production) database.
 *
 * Why this exists: when the app is published, production runs against its own
 * separate, empty database. The schema is created automatically and the server
 * seeds DEFAULT rows on first boot. This script overwrites those seeded
 * defaults with the user's real test setup.
 *
 * What it copies: configuration + user accounts only. Quotes, quote documents,
 * and audit logs are intentionally left behind (production starts with a clean
 * slate of quote history).
 *
 * Safety:
 *  - Requires BOTH connection strings explicitly (SOURCE_DATABASE_URL and
 *    TARGET_DATABASE_URL) so it can never guess and write to the wrong database.
 *  - Refuses to run if source and target point at the same database.
 *  - All target writes happen in a single transaction: a failure leaves the
 *    target unchanged.
 *  - Idempotent: re-running produces the same end state. Rows are inserted with
 *    their original primary keys, then each table's identity sequence is reset.
 *
 * Usage:
 *   SOURCE_DATABASE_URL="<dev/test connection string>" \
 *   TARGET_DATABASE_URL="<production connection string>" \
 *   pnpm --filter @workspace/scripts run copy-config-to-prod
 */
import pg from "pg";

const { Client } = pg;

// Configuration + user tables, in foreign-key-safe INSERT order (parents first).
// Children reference parents by id (schedule -> items -> values, local ->
// rate years -> role wages, etc.), so we insert in this order and delete in
// reverse. Quote tables and audit_logs are deliberately excluded.
const TABLES_INSERT_ORDER = [
  "users",
  "aircraft",
  "classifications",
  "signatories",
  "margin_tiers",
  "rate_schedules",
  "rate_schedule_items",
  "rate_schedule_values",
  "rate_sets",
  "pricing_config",
  "large_project_cost_basis",
  "locals",
  "local_rate_years",
  "local_role_wages",
  "burden_config",
] as const;

// Never touched by this script (must remain empty / untouched in production).
const EXCLUDED_TABLES = [
  "quotes",
  "quote_line_items",
  "quote_aircraft",
  "quote_lineman_detail",
  "quote_documents",
  "audit_logs",
];

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(
      `${name} must be set. This script requires BOTH SOURCE_DATABASE_URL and ` +
        `TARGET_DATABASE_URL explicitly so it can never write to the wrong database.`,
    );
  }
  return value.trim();
}

// Normalize a connection string for an identity comparison so we can refuse to
// copy a database onto itself.
function normalizeConn(conn: string): string {
  return conn.trim().replace(/\/+$/, "");
}

async function readTable(
  client: pg.Client,
  table: string,
): Promise<Record<string, unknown>[]> {
  const res = await client.query(`SELECT * FROM "${table}" ORDER BY id ASC`);
  return res.rows as Record<string, unknown>[];
}

async function insertRows(
  client: pg.Client,
  table: string,
  rows: Record<string, unknown>[],
): Promise<void> {
  for (const row of rows) {
    const cols = Object.keys(row);
    const colList = cols.map((c) => `"${c}"`).join(", ");
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
    const values = cols.map((c) => {
      const v = row[c];
      // jsonb columns come back as parsed objects/arrays; re-serialize so
      // node-postgres does not coerce them incorrectly (arrays in particular
      // would otherwise be treated as native PG arrays).
      if (v !== null && typeof v === "object" && !(v instanceof Date)) {
        return JSON.stringify(v);
      }
      return v;
    });
    await client.query(
      `INSERT INTO "${table}" (${colList}) VALUES (${placeholders})`,
      values,
    );
  }
}

// Reset the table's serial sequence so future inserts in production don't
// collide with the explicit primary keys we just copied. For an empty table,
// set the sequence so the next value is 1.
async function resetSequence(client: pg.Client, table: string): Promise<void> {
  await client.query(
    `SELECT setval(
       pg_get_serial_sequence($1, 'id'),
       COALESCE((SELECT MAX(id) FROM "${table}"), 1),
       (SELECT MAX(id) IS NOT NULL FROM "${table}")
     )`,
    [table],
  );
}

async function main(): Promise<void> {
  const sourceConn = requireEnv("SOURCE_DATABASE_URL");
  const targetConn = requireEnv("TARGET_DATABASE_URL");

  if (normalizeConn(sourceConn) === normalizeConn(targetConn)) {
    throw new Error(
      "SOURCE_DATABASE_URL and TARGET_DATABASE_URL point at the same database. " +
        "Refusing to run — set TARGET to the production database.",
    );
  }

  const source = new Client({ connectionString: sourceConn });
  const target = new Client({ connectionString: targetConn });

  await source.connect();
  await target.connect();

  try {
    // 1) Read all configuration + user rows from the source.
    console.log("Reading configuration from source database...");
    const data = new Map<string, Record<string, unknown>[]>();
    for (const table of TABLES_INSERT_ORDER) {
      const rows = await readTable(source, table);
      data.set(table, rows);
      console.log(`  ${table}: ${rows.length} rows`);
    }

    // 2) Replace the target's config + user tables in a single transaction.
    console.log("\nWriting to target database (transactional)...");
    await target.query("BEGIN");

    // Delete in reverse order (children before parents).
    for (const table of [...TABLES_INSERT_ORDER].reverse()) {
      await target.query(`DELETE FROM "${table}"`);
    }

    // Insert in forward order, preserving primary keys.
    for (const table of TABLES_INSERT_ORDER) {
      const rows = data.get(table) ?? [];
      await insertRows(target, table, rows);
      await resetSequence(target, table);
      console.log(`  ${table}: wrote ${rows.length} rows`);
    }

    await target.query("COMMIT");
    console.log("\nDone. Configuration + user accounts copied to target.");
    console.log(
      `Untouched in target (quote history / audit): ${EXCLUDED_TABLES.join(", ")}`,
    );
  } catch (err) {
    await target.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await source.end();
    await target.end();
  }
}

main().catch((err) => {
  console.error("\ncopy-config-to-prod failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
