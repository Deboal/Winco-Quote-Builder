/**
 * Copy a SINGLE quote (and all of its child rows) from a SOURCE (test/dev)
 * database into a TARGET (production) database.
 *
 * Why this exists: `copy-config-to-prod` deliberately leaves all quote tables
 * empty in production. When a specific, already-approved quote needs to live in
 * the published app (e.g. to share with the team), this script carries that one
 * quote across without touching configuration, other quotes, or audit history.
 *
 * What it copies (for the given quote id only):
 *   - the `quotes` row
 *   - `quote_aircraft`, `quote_line_items`, `quote_lineman_detail`
 *   - `quote_documents` (the generated PDF/Excel rows)
 *
 * The generated documents themselves live in object storage under the repl's
 * shared bucket (same bucket id in dev and production), so copying the
 * `quote_documents` rows is enough for the PDF/Excel to download in production —
 * the bytes do not need to be re-uploaded. If production ever uses a different
 * bucket, open the quote in the published app and click Produce to regenerate
 * the documents into production storage instead.
 *
 * Ordering: run this AFTER `copy-config-to-prod`. The quote references config
 * rows (rate schedule, margin tier, created-by user) and its children reference
 * locals / classifications / aircraft by id; those ids must already exist in the
 * target. This script pre-checks the obvious ones and refuses to run if they are
 * missing, with a message telling you to run `copy-config-to-prod` first.
 *
 * Safety (mirrors copy-config-to-prod):
 *  - Requires BOTH connection strings explicitly (SOURCE_DATABASE_URL and
 *    TARGET_DATABASE_URL) so it can never guess and write to the wrong database.
 *  - Refuses to run if source and target point at the same database.
 *  - All target writes happen in a single transaction: a failure leaves the
 *    target unchanged.
 *  - Idempotent: re-running produces the same end state. The quote's existing
 *    rows in the target are deleted first, then re-inserted with their original
 *    primary keys, and each quote table's identity sequence is reset.
 *
 * Usage:
 *   SOURCE_DATABASE_URL="<dev/test connection string>" \
 *   TARGET_DATABASE_URL="<production connection string>" \
 *   QUOTE_ID=50 \
 *   pnpm --filter @workspace/scripts run copy-quote-to-prod
 *
 *   (QUOTE_ID may also be passed as the first CLI argument.)
 */
import pg from "pg";

const { Client } = pg;

// Child tables of a quote, in foreign-key-safe INSERT order. The parent
// `quotes` row is inserted first (handled separately), then these children.
// We delete in the reverse of [quotes, ...CHILD_TABLES].
const CHILD_TABLES = [
  "quote_aircraft",
  "quote_line_items",
  "quote_lineman_detail",
  "quote_documents",
] as const;

// Every quote table whose identity sequence we reset after inserting explicit
// primary keys, so later production inserts don't collide.
const ALL_QUOTE_TABLES = ["quotes", ...CHILD_TABLES] as const;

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

function resolveQuoteId(): number {
  const raw = process.env.QUOTE_ID ?? process.argv[2];
  if (!raw || !String(raw).trim()) {
    throw new Error(
      "QUOTE_ID must be set (env var or first CLI argument), e.g. QUOTE_ID=50.",
    );
  }
  const id = Number(String(raw).trim());
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(`QUOTE_ID must be a positive integer, got: ${raw}`);
  }
  return id;
}

// Normalize a connection string for an identity comparison so we can refuse to
// copy a database onto itself.
function normalizeConn(conn: string): string {
  return conn.trim().replace(/\/+$/, "");
}

async function readRows(
  client: pg.Client,
  table: string,
  quoteId: number,
): Promise<Record<string, unknown>[]> {
  const res = await client.query(
    `SELECT * FROM "${table}" WHERE quote_id = $1 ORDER BY id ASC`,
    [quoteId],
  );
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
// collide with the explicit primary keys we just copied.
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

async function rowExists(
  client: pg.Client,
  table: string,
  id: number,
): Promise<boolean> {
  const res = await client.query(
    `SELECT 1 FROM "${table}" WHERE id = $1 LIMIT 1`,
    [id],
  );
  return (res.rowCount ?? 0) > 0;
}

async function main(): Promise<void> {
  const sourceConn = requireEnv("SOURCE_DATABASE_URL");
  const targetConn = requireEnv("TARGET_DATABASE_URL");
  const quoteId = resolveQuoteId();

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
    // 1) Read the quote and its children from the source.
    console.log(`Reading quote #${quoteId} from source database...`);
    const quoteRes = await source.query(
      `SELECT * FROM "quotes" WHERE id = $1 LIMIT 1`,
      [quoteId],
    );
    const quoteRow = quoteRes.rows[0] as Record<string, unknown> | undefined;
    if (!quoteRow) {
      throw new Error(
        `Quote #${quoteId} does not exist in the source database. Nothing to copy.`,
      );
    }
    console.log(`  quotes: 1 row (${String(quoteRow.quote_number ?? "")})`);

    const children = new Map<string, Record<string, unknown>[]>();
    for (const table of CHILD_TABLES) {
      const rows = await readRows(source, table, quoteId);
      children.set(table, rows);
      console.log(`  ${table}: ${rows.length} rows`);
    }

    // 2) Pre-flight: the config this quote references must already exist in the
    // target. If not, the operator forgot to run copy-config-to-prod first.
    const rateScheduleId = quoteRow.rate_schedule_id as number | null;
    const marginTierId = quoteRow.margin_tier_id as number | null;
    if (rateScheduleId != null && !(await rowExists(target, "rate_schedules", rateScheduleId))) {
      throw new Error(
        `Target is missing rate_schedules id=${rateScheduleId} that quote #${quoteId} references. ` +
          `Run copy-config-to-prod against this target FIRST, then re-run this script.`,
      );
    }
    if (marginTierId != null && !(await rowExists(target, "margin_tiers", marginTierId))) {
      throw new Error(
        `Target is missing margin_tiers id=${marginTierId} that quote #${quoteId} references. ` +
          `Run copy-config-to-prod against this target FIRST, then re-run this script.`,
      );
    }

    // 3) Replace this quote's rows in the target, in a single transaction.
    console.log("\nWriting to target database (transactional)...");
    await target.query("BEGIN");

    // Delete existing rows for this quote (children first, then the quote).
    for (const table of [...CHILD_TABLES].reverse()) {
      await target.query(`DELETE FROM "${table}" WHERE quote_id = $1`, [quoteId]);
    }
    await target.query(`DELETE FROM "quotes" WHERE id = $1`, [quoteId]);

    // Insert the quote, then its children, preserving primary keys.
    await insertRows(target, "quotes", [quoteRow]);
    console.log(`  quotes: wrote 1 row`);
    for (const table of CHILD_TABLES) {
      const rows = children.get(table) ?? [];
      await insertRows(target, table, rows);
      console.log(`  ${table}: wrote ${rows.length} rows`);
    }

    // Reset sequences across all quote tables so later inserts don't collide.
    for (const table of ALL_QUOTE_TABLES) {
      await resetSequence(target, table);
    }

    await target.query("COMMIT");
    console.log(`\nDone. Quote #${quoteId} copied to target.`);
    console.log(
      "Note: the produced PDF/Excel live in shared object storage; the copied " +
        "quote_documents rows reference them directly. If downloads 404 in " +
        "production (different bucket), open the quote and click Produce.",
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
  console.error(
    "\ncopy-quote-to-prod failed:",
    err instanceof Error ? err.message : err,
  );
  process.exitCode = 1;
});
