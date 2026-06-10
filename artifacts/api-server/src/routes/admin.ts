import { Router, type IRouter } from "express";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { getTableName } from "drizzle-orm";
import {
  db,
  auditLogsTable,
  usersTable,
  aircraftTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  pricingConfigTable,
  largeProjectCostBasisTable,
  marginTiersTable,
  localsTable,
  burdenConfigTable,
  classificationsTable,
  quotesTable,
  quoteLineItemsTable,
  quoteLinemanDetailTable,
  quoteDocumentsTable,
} from "@workspace/db";
import { ListAuditLogsQueryParams, GetDbTableRowsQueryParams } from "@workspace/api-zod";
import { requireAdmin } from "../lib/auth";
import { mapAuditLog } from "../lib/serializers";
import type { PgTable } from "drizzle-orm/pg-core";

const router: IRouter = Router();

const PAGE_SIZE = 50;

const TABLES: PgTable[] = [
  usersTable,
  aircraftTable,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  pricingConfigTable,
  largeProjectCostBasisTable,
  marginTiersTable,
  localsTable,
  burdenConfigTable,
  classificationsTable,
  quotesTable,
  quoteLineItemsTable,
  quoteLinemanDetailTable,
  quoteDocumentsTable,
  auditLogsTable,
];

const TABLE_MAP = new Map<string, PgTable>(TABLES.map((t) => [getTableName(t), t]));

// ---- Audit logs ----
router.get("/audit-logs", requireAdmin, async (req, res) => {
  const query = ListAuditLogsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid query" });
    return;
  }
  const conds: SQL[] = [];
  if (query.data.tableName) conds.push(eq(auditLogsTable.tableName, query.data.tableName));
  if (query.data.userId !== undefined)
    conds.push(eq(auditLogsTable.userId, query.data.userId));
  const rows = await db
    .select()
    .from(auditLogsTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(auditLogsTable.timestamp))
    .limit(500);
  res.json(rows.map(mapAuditLog));
});

// ---- DB viewer ----
router.get("/admin/db/tables", requireAdmin, async (_req, res) => {
  const out: { name: string; rowCount: number }[] = [];
  for (const [name, table] of TABLE_MAP) {
    const [r] = await db.select({ count: sql<number>`count(*)::int` }).from(table);
    out.push({ name, rowCount: r?.count ?? 0 });
  }
  res.json(out);
});

router.get("/admin/db/rows", requireAdmin, async (req, res) => {
  const query = GetDbTableRowsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid query" });
    return;
  }
  const table = TABLE_MAP.get(query.data.table);
  if (!table) {
    res.status(404).json({ error: "Unknown table" });
    return;
  }
  const page = query.data.page && query.data.page > 0 ? query.data.page : 1;
  const search = query.data.search?.toLowerCase().trim();

  let rows = (await db.select().from(table)) as Record<string, unknown>[];
  const columns = rows.length ? Object.keys(rows[0]) : [];

  if (search) {
    rows = rows.filter((row) =>
      Object.values(row).some((v) =>
        v != null && JSON.stringify(v).toLowerCase().includes(search),
      ),
    );
  }
  // Redact password hashes from the viewer.
  rows = rows.map((row) => {
    if ("passwordHash" in row) {
      const { passwordHash, ...rest } = row;
      void passwordHash;
      return { ...rest, passwordHash: "***" };
    }
    return row;
  });

  const total = rows.length;
  const start = (page - 1) * PAGE_SIZE;
  const paged = rows.slice(start, start + PAGE_SIZE);

  res.json({
    columns: columns.length ? columns : rows.length ? Object.keys(rows[0]) : [],
    rows: paged,
    total,
    page,
    pageSize: PAGE_SIZE,
  });
});

export default router;
