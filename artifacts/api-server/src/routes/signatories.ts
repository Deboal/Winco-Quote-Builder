import { Router, type IRouter } from "express";
import { eq, asc } from "drizzle-orm";
import { db, signatoriesTable } from "@workspace/db";
import {
  CreateSignatoryBody,
  UpdateSignatoryBody,
  UpdateSignatoryParams,
  DeleteSignatoryParams,
} from "@workspace/api-zod";
import { requireEditor, requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapSignatory } from "../lib/serializers";

const router: IRouter = Router();

router.get("/signatories", requireAuth, async (_req, res) => {
  const rows = await db
    .select()
    .from(signatoriesTable)
    .orderBy(asc(signatoriesTable.sortOrder), asc(signatoriesTable.name));
  res.json(rows.map(mapSignatory));
});

router.post("/signatories", requireEditor, async (req, res) => {
  const body = parseBody(CreateSignatoryBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .insert(signatoriesTable)
    .values({
      name: body.name,
      title: body.title ?? "",
      entity: body.entity ?? "",
      sortOrder: body.sortOrder ?? 0,
      active: body.active ?? true,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "signatories",
    recordId: row.id,
    newValue: mapSignatory(row),
  });
  res.status(201).json(mapSignatory(row));
});

router.patch("/signatories/:id", requireEditor, async (req, res) => {
  const params = UpdateSignatoryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateSignatoryBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = {};
  if (body.name !== undefined) update.name = body.name;
  if (body.title !== undefined) update.title = body.title;
  if (body.entity !== undefined) update.entity = body.entity;
  if (body.sortOrder !== undefined) update.sortOrder = body.sortOrder;
  if (body.active !== undefined) update.active = body.active;
  const [previous] = await db
    .select()
    .from(signatoriesTable)
    .where(eq(signatoriesTable.id, params.data.id));
  const [row] = await db
    .update(signatoriesTable)
    .set(update)
    .where(eq(signatoriesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Signatory not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "signatories",
    recordId: row.id,
    previousValue: previous ? mapSignatory(previous) : undefined,
    newValue: mapSignatory(row),
  });
  res.json(mapSignatory(row));
});

router.delete("/signatories/:id", requireEditor, async (req, res) => {
  const params = DeleteSignatoryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [previous] = await db
    .select()
    .from(signatoriesTable)
    .where(eq(signatoriesTable.id, params.data.id));
  if (!previous) {
    res.status(404).json({ error: "Signatory not found" });
    return;
  }
  await db
    .delete(signatoriesTable)
    .where(eq(signatoriesTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "signatories",
    recordId: params.data.id,
    previousValue: mapSignatory(previous),
  });
  res.json({ ok: true });
});

export default router;
