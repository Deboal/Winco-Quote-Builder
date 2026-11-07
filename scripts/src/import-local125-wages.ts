/**
 * Approved wage-only import. Defaults to rollback (preview); --apply commits
 * to the workspace DATABASE_URL. Never reads or targets PROD_DATABASE_URL.
 * No new classifications, quote edits, margin changes or rate recalculation.
 */
import pg from "pg";

const wages = [
  { year: 2024, foreman: 73.80, journeyman: 64.17 },
  { year: 2025, foreman: 77.49, journeyman: 67.38 },
  { year: 2026, foreman: 81.36, journeyman: 70.75 },
  { year: 2027, foreman: 86.65, journeyman: 75.35 },
  { year: 2028, foreman: 92.29, journeyman: 80.25 },
];
const source = "NW Line / IBEW Four Local POWER Agreement, Wage Rate Sheets 2024-2028, supplied by Winco";
const note = "Wage-only import: Foreman = LINE CREW FOREMAN 115%; Journeyman Lineman = JOURNEYMAN LINEMAN 100%. Effective February 1 of the stated year (2028 schedule through January 31, 2029). App currently selects by calendar year, not exact effective date. Other generic role mappings not approved; no new roles added. Fringe/benefit and OT values retained from existing configuration (2026 template for newly added years), NOT verified by this wage sheet. HRA/NEAP sheets absent; future LINECO unspecified. Verify benefits before issuing a quote.";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const local = (await client.query("SELECT id FROM locals WHERE local_number='125'")).rows;
  if (local.length !== 1) throw new Error("Expected exactly one Local 125");
  const localId = local[0].id;
  const classes = (await client.query("SELECT id,label FROM classifications WHERE active AND label IN ('Foreman','Journeyman Lineman')")).rows;
  if (classes.length !== 2) throw new Error("Expected the two existing active lineman classifications");
  const template = (await client.query("SELECT * FROM local_rate_years WHERE local_id=$1 AND year=2026", [localId])).rows;
  if (template.length !== 1) throw new Error("Missing unique 2026 baseline; do not invent fringe configuration");
  for (const wage of wages) {
    let existing = (await client.query("SELECT * FROM local_rate_years WHERE local_id=$1 AND effective_date::date=$2::date FOR UPDATE", [localId, `${wage.year}-02-01`])).rows[0];
    const prior = existing ? structuredClone(existing) : null;
    if (!existing) {
      const { id, updated_at, updated_by, ...values } = template[0];
      Object.assign(values, { year: wage.year, verified: false, effective_date: `${wage.year}-02-01`, source, notes: note });
      const keys = Object.keys(values);
      existing = (await client.query(
        `INSERT INTO local_rate_years (${keys.map(k => `"${k}"`).join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
        keys.map(k => values[k]),
      )).rows[0];
    }
    const previousWages = (await client.query("SELECT * FROM local_role_wages WHERE rate_year_id=$1 ORDER BY classification_id", [existing.id])).rows;
    let changed = !prior;
    for (const cls of classes) {
      const amount = cls.label === "Foreman" ? wage.foreman : wage.journeyman;
      const old = previousWages.filter(r => r.classification_id === cls.id);
      if (old.length > 1) throw new Error(`Duplicate role wages for ${wage.year}/${cls.label}`);
      if (old.length && old[0].hourly_wage === amount) continue;
      if (old.length) await client.query("UPDATE local_role_wages SET hourly_wage=$1 WHERE id=$2", [amount, old[0].id]);
      else await client.query("INSERT INTO local_role_wages(rate_year_id,classification_id,hourly_wage) VALUES($1,$2,$3)", [existing.id, cls.id, amount]);
      changed = true;
    }
    if (!existing.notes?.includes(note)) {
      await client.query("UPDATE local_rate_years SET notes=$1, source=$2,effective_date=$3,verified=false,updated_at=now() WHERE id=$4",
        [[existing.notes, note].filter(Boolean).join("\n"), source, `${wage.year}-02-01`, existing.id]);
      changed = true;
    }
    if (changed) await client.query(
      "INSERT INTO audit_logs(user_name,action,table_name,record_id,field_name,previous_value,new_value) VALUES($1,$2,$3,$4,$5,$6,$7)",
      ["Approved rate import", prior ? "UPDATE" : "INSERT", "local_rate_years", String(existing.id), "source_wage_import", JSON.stringify({ rateYear: prior, wages: previousWages }), JSON.stringify({ ...wage, source, note })],
    );
    console.log(`${wage.year}: Foreman $${wage.foreman.toFixed(2)}; Journeyman $${wage.journeyman.toFixed(2)} — ${changed ? "updated" : "already current"}`);
  }
  const apply = process.argv.includes("--apply");
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(apply ? "Committed to workspace database only." : "Preview only: all changes rolled back. Use --apply to commit.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally { await client.end(); }
