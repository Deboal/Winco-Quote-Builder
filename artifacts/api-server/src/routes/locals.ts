import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  localsTable,
  burdenConfigTable,
  classificationsTable,
} from "@workspace/db";
import {
  CreateLocalBody,
  UpdateLocalBody,
  UpdateLocalParams,
  GetLocalParams,
  UpdateBurdenConfigBody,
  CreateClassificationBody,
  UpdateClassificationBody,
  UpdateClassificationParams,
} from "@workspace/api-zod";
import { requireEditor, requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapLocal, mapBurden, mapClassification } from "../lib/serializers";
import { DEFAULT_OT_CONFIG } from "../lib/pricing";
import { coerceOt } from "./lineman";

const router: IRouter = Router();

// ---- Locals ----
router.get("/locals", requireAuth, async (_req, res) => {
  const rows = await db.select().from(localsTable).orderBy(localsTable.localNumber);
  res.json(rows.map(mapLocal));
});

router.get("/locals/:id", requireAuth, async (req, res) => {
  const params = GetLocalParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, params.data.id))
    .limit(1);
  if (!row) {
    res.status(404).json({ error: "Local not found" });
    return;
  }
  res.json(mapLocal(row));
});

router.post("/locals", requireEditor, async (req, res) => {
  const body = parseBody(CreateLocalBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .insert(localsTable)
    .values({
      localNumber: body.localNumber,
      name: body.name,
      agreement: body.agreement ?? null,
      region: body.region ?? null,
      hourlyWage: body.hourlyWage ?? 0,
      hw: body.hw ?? 0,
      neapType: body.neapType ?? "pct",
      neapAmount: body.neapAmount ?? 0,
      hra: body.hra ?? 0,
      ltd: body.ltd ?? 0,
      jatc: body.jatc ?? 0,
      otherFlat: body.otherFlat ?? 0,
      otherPct: body.otherPct ?? 0,
      otConfig: coerceOt(body.otConfig) ?? DEFAULT_OT_CONFIG,
      verified: body.verified ?? false,
      effectiveDate: body.effectiveDate ? new Date(body.effectiveDate) : null,
      source: body.source ?? null,
      notes: body.notes ?? null,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "locals",
    recordId: row.id,
    newValue: mapLocal(row),
  });
  res.status(201).json(mapLocal(row));
});

router.patch("/locals/:id", requireEditor, async (req, res) => {
  const params = UpdateLocalParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateLocalBody, req.body, res);
  if (!body) return;
  const [prev] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Local not found" });
    return;
  }
  const update: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of [
    "localNumber",
    "name",
    "agreement",
    "region",
    "hourlyWage",
    "hw",
    "neapType",
    "neapAmount",
    "hra",
    "ltd",
    "jatc",
    "otherFlat",
    "otherPct",
    "verified",
    "source",
    "notes",
  ] as const) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  if (body.otConfig !== undefined) update.otConfig = coerceOt(body.otConfig);
  if (body.effectiveDate !== undefined)
    update.effectiveDate = body.effectiveDate ? new Date(body.effectiveDate) : null;

  const [row] = await db
    .update(localsTable)
    .set(update)
    .where(eq(localsTable.id, params.data.id))
    .returning();
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "locals",
    recordId: row.id,
    previousValue: mapLocal(prev),
    newValue: mapLocal(row),
  });
  res.json(mapLocal(row));
});

// ---- Burden config ----
router.get("/burden-config", requireAuth, async (_req, res) => {
  let [row] = await db.select().from(burdenConfigTable).limit(1);
  if (!row) {
    [row] = await db.insert(burdenConfigTable).values({}).returning();
  }
  res.json(mapBurden(row));
});

router.patch("/burden-config", requireEditor, async (req, res) => {
  const body = parseBody(UpdateBurdenConfigBody, req.body, res);
  if (!body) return;
  let [existing] = await db.select().from(burdenConfigTable).limit(1);
  if (!existing) {
    [existing] = await db.insert(burdenConfigTable).values({}).returning();
  }
  const [row] = await db
    .update(burdenConfigTable)
    .set({ ...body, effectiveDate: new Date() })
    .where(eq(burdenConfigTable.id, existing.id))
    .returning();
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "burden_config",
    recordId: row.id,
    newValue: mapBurden(row),
  });
  res.json(mapBurden(row));
});

// ---- Classifications ----
router.get("/classifications", requireAuth, async (_req, res) => {
  const rows = await db
    .select()
    .from(classificationsTable)
    .orderBy(classificationsTable.sortOrder);
  res.json(rows.map(mapClassification));
});

router.post("/classifications", requireEditor, async (req, res) => {
  const body = parseBody(CreateClassificationBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .insert(classificationsTable)
    .values({
      label: body.label,
      wageFactor: body.wageFactor,
      sortOrder: body.sortOrder ?? 0,
      active: body.active ?? true,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "classifications",
    recordId: row.id,
    newValue: mapClassification(row),
  });
  res.status(201).json(mapClassification(row));
});

router.patch("/classifications/:id", requireEditor, async (req, res) => {
  const params = UpdateClassificationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateClassificationBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = {
    label: body.label,
    wageFactor: body.wageFactor,
  };
  if (body.sortOrder !== undefined) update.sortOrder = body.sortOrder;
  if (body.active !== undefined) update.active = body.active;
  const [row] = await db
    .update(classificationsTable)
    .set(update)
    .where(eq(classificationsTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Classification not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "classifications",
    recordId: row.id,
    newValue: mapClassification(row),
  });
  res.json(mapClassification(row));
});

export default router;
