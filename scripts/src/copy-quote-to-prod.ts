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
 * Two modes:
 *
 *  - DEFAULT (overwrite-by-id): inserts the quote with its ORIGINAL primary
 *    keys, deleting any existing rows for that id first. Safe only when the
 *    target does not already use that id for a DIFFERENT quote — e.g. a freshly
 *    seeded production database. Idempotent: re-running replaces only that
 *    quote's rows.
 *
 *  - AS_NEW=1 (insert-as-new): the target already contains other quotes (a live
 *    production database). The quote is inserted under FRESH primary keys
 *    (allocated from each table's current MAX(id)) so nothing existing is
 *    touched or overwritten. The quote_number is preserved. Refuses if a quote
 *    with the same quote_number already exists in the target, so re-running does
 *    not create duplicates.
 *
 * Ordering: run this AFTER `copy-config-to-prod`. The quote references config
 * rows (rate schedule, margin tier, created-by user) and its children reference
 * locals / classifications / aircraft by id; those ids must already exist in the
 * target. This script pre-checks the rate schedule / margin tier and refuses to
 * run if they are missing, telling you to run `copy-config-to-prod` first.
 *
 * Safety (mirrors copy-config-to-prod):
 *  - Requires BOTH connection strings explicitly (SOURCE_DATABASE_URL and
 *    TARGET_DATABASE_URL) so it can never guess and write to the wrong database.
 *  - Refuses to run if source and target point at the same database.
 *  - All target writes happen in a single transaction: a failure leaves the
 *    target unchanged.
 *  - Resets each quote table's identity sequence after writing explicit primary
 *    keys, so later production inserts don't collide.
 *
 * Usage:
 *   # Insert into a LIVE production database under a new id (recommended):
 *   SOURCE_DATABASE_URL="<dev/test connection string>" \
 *   TARGET_DATABASE_URL="<production connection string>" \
 *   QUOTE_ID=50 AS_NEW=1 \
 *   pnpm --filter @workspace/scripts run copy-quote-to-prod
 *
 *   # Overwrite-by-id into a freshly seeded (empty) production database:
 *   SOURCE_DATABASE_URL="..." TARGET_DATABASE_URL="..." QUOTE_ID=50 \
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

function resolveAsNew(): boolean {
  const raw = (process.env.AS_NEW ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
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

async function maxId(client: pg.Client, table: string): Promise<number> {
  const res = await client.query(
    `SELECT COALESCE(MAX(id), 0) AS m FROM "${table}"`,
  );
  return Number((res.rows[0] as { m: string | number }).m);
}

// Remap a quote_line_items.source_note that points at a lineman detail row
// (`lineman-detail:<id>`) to the detail row's NEW id when inserting as new.
function remapSourceNote(
  value: unknown,
  linemanIdMap: Map<number, number>,
): unknown {
  if (typeof value !== "string") return value;
  const m = value.match(/^lineman-detail:(\d+)$/);
  if (!m) return value;
  const oldId = Number(m[1]);
  const newId = linemanIdMap.get(oldId);
  return newId == null ? value : `lineman-detail:${newId}`;
}

async function main(): Promise<void> {
  const sourceConn = requireEnv("SOURCE_DATABASE_URL");
  const targetConn = requireEnv("TARGET_DATABASE_URL");
  const quoteId = resolveQuoteId();
  const asNew = resolveAsNew();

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
    console.log(
      `Reading quote #${quoteId} from source database (mode: ${asNew ? "insert-as-new" : "overwrite-by-id"})...`,
    );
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
    const quoteNumber = String(quoteRow.quote_number ?? "");
    console.log(`  quotes: 1 row (${quoteNumber})`);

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

    if (asNew) {
      // Guard against duplicates: refuse if this quote_number already exists.
      const dup = await target.query(
        `SELECT id FROM "quotes" WHERE quote_number = $1 LIMIT 1`,
        [quoteNumber],
      );
      if ((dup.rowCount ?? 0) > 0) {
        const existingId = (dup.rows[0] as { id: number }).id;
        throw new Error(
          `Target already has a quote numbered ${quoteNumber} (id=${existingId}). ` +
            `Refusing to insert a duplicate. Nothing was changed.`,
        );
      }

      // Allocate fresh primary keys from each table's current MAX(id).
      const newQuoteId = (await maxId(target, "quotes")) + 1;
      const childIdMaps = new Map<string, Map<number, number>>();
      for (const table of CHILD_TABLES) {
        const rows = children.get(table) ?? [];
        let next = await maxId(target, table);
        const m = new Map<number, number>();
        for (const row of rows) {
          next += 1;
          m.set(Number(row.id), next);
        }
        childIdMaps.set(table, m);
      }
      const linemanIdMap =
        childIdMaps.get("quote_lineman_detail") ?? new Map<number, number>();

      console.log(
        `\nInserting as a NEW quote in target (transactional): id ${quoteId} -> ${newQuoteId}, keeping number ${quoteNumber}...`,
      );
      await target.query("BEGIN");

      // Parent quote under its new id (everything else preserved).
      const newQuote = { ...quoteRow, id: newQuoteId };
      await insertRows(target, "quotes", [newQuote]);
      console.log(`  quotes: wrote 1 row (id=${newQuoteId})`);

      // Children under fresh ids, all pointing at the new quote id.
      for (const table of CHILD_TABLES) {
        const rows = children.get(table) ?? [];
        const idMap = childIdMaps.get(table)!;
        const remapped = rows.map((row) => {
          const next: Record<string, unknown> = {
            ...row,
            id: idMap.get(Number(row.id)),
            quote_id: newQuoteId,
          };
          if (table === "quote_line_items" && "source_note" in next) {
            next.source_note = remapSourceNote(next.source_note, linemanIdMap);
          }
          return next;
        });
        await insertRows(target, table, remapped);
        console.log(`  ${table}: wrote ${remapped.length} rows`);
      }

      for (const table of ALL_QUOTE_TABLES) {
        await resetSequence(target, table);
      }

      await target.query("COMMIT");
      console.log(
        `\nDone. Quote ${quoteNumber} inserted as new quote id ${newQuoteId} in target (no existing rows changed).`,
      );
    } else {
      // 3) Overwrite-by-id: replace this quote's rows in the target.
      console.log("\nWriting to target database (overwrite-by-id, transactional)...");
      await target.query("BEGIN");

      for (const table of [...CHILD_TABLES].reverse()) {
        await target.query(`DELETE FROM "${table}" WHERE quote_id = $1`, [quoteId]);
      }
      await target.query(`DELETE FROM "quotes" WHERE id = $1`, [quoteId]);

      await insertRows(target, "quotes", [quoteRow]);
      console.log(`  quotes: wrote 1 row`);
      for (const table of CHILD_TABLES) {
        const rows = children.get(table) ?? [];
        await insertRows(target, table, rows);
        console.log(`  ${table}: wrote ${rows.length} rows`);
      }

      for (const table of ALL_QUOTE_TABLES) {
        await resetSequence(target, table);
      }

      await target.query("COMMIT");
      console.log(`\nDone. Quote #${quoteId} copied to target.`);
    }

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
