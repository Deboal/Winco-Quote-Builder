import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, aircraftTable } from "@workspace/db";
import {
  CreateAircraftBody,
  UpdateAircraftBody,
  UpdateAircraftParams,
} from "@workspace/api-zod";
import { requireEditor } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapAircraft } from "../lib/serializers";

const router: IRouter = Router();

router.get("/aircraft", async (_req, res) => {
  const rows = await db.select().from(aircraftTable).orderBy(aircraftTable.name);
  res.json(rows.map(mapAircraft));
});

router.post("/aircraft", requireEditor, async (req, res) => {
  const body = parseBody(CreateAircraftBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .insert(aircraftTable)
    .values({ name: body.name, active: true })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "aircraft",
    recordId: row.id,
    newValue: mapAircraft(row),
  });
  res.status(201).json(mapAircraft(row));
});

router.patch("/aircraft/:id", requireEditor, async (req, res) => {
  const params = UpdateAircraftParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateAircraftBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = {};
  if (body.name !== undefined) update.name = body.name;
  if (body.active !== undefined) update.active = body.active;
  const [row] = await db
    .update(aircraftTable)
    .set(update)
    .where(eq(aircraftTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Aircraft not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "aircraft",
    recordId: row.id,
    newValue: mapAircraft(row),
  });
  res.json(mapAircraft(row));
});

export default router;
