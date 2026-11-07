import { pool } from "@workspace/db";

/** Changes identity only: no schedule dates, wages or saved quotes are altered. */
export async function ensureUnionDateIdentity() {
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    // Create first: duplicate calendar dates abort without removing old protection.
    await connection.query(`CREATE UNIQUE INDEX IF NOT EXISTS local_rate_years_local_date_idx ON local_rate_years (local_id, (effective_date::date))`);
    await connection.query(`DROP INDEX IF EXISTS local_rate_years_local_year_idx`);
    // Remember initialization separately from current row count: deliberately
    // deleting the last schedule must not resurrect seeded wages on reboot.
    await connection.query(`CREATE TABLE IF NOT EXISTS union_schedule_initializations (local_id integer PRIMARY KEY)`);
    await connection.query(`INSERT INTO union_schedule_initializations(local_id) SELECT DISTINCT local_id FROM local_rate_years ON CONFLICT DO NOTHING`);
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally { connection.release(); }
}
