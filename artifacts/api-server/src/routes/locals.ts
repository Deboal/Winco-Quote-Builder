import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { eq, inArray, asc, and, ne, sql } from "drizzle-orm";
import { dateOnly } from "../lib/unionDates";
import {
  db,
  localsTable,
  localRateYearsTable,
  localRoleWagesTable,
  burdenConfigTable,
  classificationsTable,
  quoteLinemanDetailTable,
} from "@workspace/db";
import {
  CreateLocalBody,
  UpdateLocalBody,
  UpdateLocalParams,
  GetLocalParams,
  ListLocalRateYearsParams,
  CreateLocalRateYearParams,
  CreateLocalRateYearBody,
  UpdateLocalRateYearParams,
  UpdateLocalRateYearBody,
  DeleteLocalRateYearParams,
  UpdateBurdenConfigBody,
  CreateClassificationBody,
  UpdateClassificationBody,
  UpdateClassificationParams,
} from "@workspace/api-zod";
import { requireEditor, requireAuth } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import {
  mapLocal,
  mapLocalRateYear,
  mapBurden,
  mapClassification,
} from "../lib/serializers";
import { DEFAULT_OT_CONFIG } from "../lib/pricing";
import { coerceOt } from "./lineman";

type RoleWageInput = { classificationId: number; hourlyWage: number };

async function loadRoleWages(rateYearIds: number[]) {
  if (rateYearIds.length === 0) return new Map<number, typeof localRoleWagesTable.$inferSelect[]>();
  const rows = await db
    .select()
    .from(localRoleWagesTable)
    .where(inArray(localRoleWagesTable.rateYearId, rateYearIds));
  const byYear = new Map<number, typeof localRoleWagesTable.$inferSelect[]>();
  for (const r of rows) {
    const list = byYear.get(r.rateYearId) ?? [];
    list.push(r);
    byYear.set(r.rateYearId, list);
  }
  return byYear;
}

async function replaceRoleWages(rateYearId: number, roleWages: RoleWageInput[]) {
  await db
    .delete(localRoleWagesTable)
    .where(eq(localRoleWagesTable.rateYearId, rateYearId));
  if (roleWages.length > 0) {
    await db.insert(localRoleWagesTable).values(
      roleWages.map((w) => ({
        rateYearId,
        classificationId: w.classificationId,
        hourlyWage: w.hourlyWage,
      })),
    );
  }
}

const JOURNEYMAN_LABEL = "Journeyman Lineman";

// For each local, find the latest rate year and the journeyman wage in that
// year. Returns a map of localId -> { latestRateYear, latestJourneymanWage }.
async function loadLocalRateSummaries() {
  const summary = new Map<
    number,
    { latestRateYear: number | null; latestJourneymanWage: number | null }
  >();
  const years = await db.select().from(localRateYearsTable);
  if (years.length === 0) return summary;

  const latestByLocal = new Map<number, { id: number; year: number; date: string }>();
  for (const y of years) {
    const cur = latestByLocal.get(y.localId);
    const date = dateOnly(y.effectiveDate) ?? "";
    if (!cur || date > cur.date || (date === cur.date && y.year > cur.year)) latestByLocal.set(y.localId, { id: y.id, year: y.year, date });
  }

  const [journeyman] = await db
    .select()
    .from(classificationsTable)
    .where(eq(classificationsTable.label, JOURNEYMAN_LABEL))
    .limit(1);

  const latestYearIds = [...latestByLocal.values()].map((v) => v.id);
  const wagesByYear = await loadRoleWages(latestYearIds);

  for (const [localId, latest] of latestByLocal) {
    let wage: number | null = null;
    if (journeyman) {
      const wages = wagesByYear.get(latest.id) ?? [];
      const match = wages.find((w) => w.classificationId === journeyman.id);
      wage = match ? match.hourlyWage : null;
    }
    summary.set(localId, { latestRateYear: latest.year, latestJourneymanWage: wage });
  }
  return summary;
}

const router: IRouter = Router();

// ---- Locals ----
router.get("/locals", requireAuth, async (req, res) => {
  const includeArchived = req.query.includeArchived === "true";
  const rows = await db
    .select()
    .from(localsTable)
    .where(includeArchived ? undefined : eq(localsTable.archived, false))
    .orderBy(localsTable.localNumber);
  const summaries = await loadLocalRateSummaries();
  res.json(
    rows.map((r) =>
      mapLocal(
        r,
        summaries.get(r.id) ?? { latestRateYear: null, latestJourneymanWage: null },
      ),
    ),
  );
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

  const rateYears = (body.rateYears ?? []) as Array<
    NonNullable<typeof body.rateYears>[number]
  >;
  // Reject duplicate years in the request up front so we don't start a
  // transaction that's guaranteed to violate the (localId, year) constraint.
  const seenYears = new Set<string>();
  for (const ry of rateYears) {
    const date = dateOnly(ry.effectiveDate);
    if (!date) { res.status(400).json({ error: "Each union schedule needs a valid Effective From date." }); return; }
    if (seenYears.has(date)) {
      res.status(409).json({ error: `Effective date ${date} is listed more than once.` });
      return;
    }
    seenYears.add(date);
  }

  let result: {
    local: typeof localsTable.$inferSelect;
    years: {
      row: typeof localRateYearsTable.$inferSelect;
      wages: RoleWageInput[];
    }[];
  };
  try {
    result = await db.transaction(async (tx) => {
      const [local] = await tx
        .insert(localsTable)
        .values({
          localNumber: body.localNumber,
          name: body.name,
          agreement: body.agreement ?? null,
          region: body.region ?? null,
          hourlyWage: body.hourlyWage ?? 0,
          amfType: body.amfType ?? "flat",
          amfAmount: body.amfAmount ?? 0,
          uhealthType: body.uhealthType ?? "flat",
          uhealthAmount: body.uhealthAmount ?? 0,
          neapType: body.neapType ?? "pct",
          neapAmount: body.neapAmount ?? 0,
          uosheType: body.uosheType ?? "flat",
          uosheAmount: body.uosheAmount ?? 0,
          hra: body.hra ?? 0,
          lineco: body.lineco ?? 0,
          ullmcc: body.ullmcc ?? 0,
          nlmcc: body.nlmcc ?? 0,
          uind: body.uind ?? 0,
          jatc: body.jatc ?? 0,
          nebf: body.nebf ?? 3,
          otConfig: coerceOt(body.otConfig) ?? DEFAULT_OT_CONFIG,
          verified: body.verified ?? false,
          effectiveDate: body.effectiveDate ? new Date(body.effectiveDate) : null,
          source: body.source ?? null,
          notes: body.notes ?? null,
        })
        .returning();

      const years: {
        row: typeof localRateYearsTable.$inferSelect;
        wages: RoleWageInput[];
      }[] = [];
      for (const ry of rateYears) {
        const [yearRow] = await tx
          .insert(localRateYearsTable)
          .values({
            localId: local.id,
            year: ry.year,
            amfType: ry.amfType ?? "flat",
            amfAmount: ry.amfAmount ?? 0,
            uhealthType: ry.uhealthType ?? "flat",
            uhealthAmount: ry.uhealthAmount ?? 0,
            neapType: ry.neapType ?? "pct",
            neapAmount: ry.neapAmount ?? 0,
            uosheType: ry.uosheType ?? "flat",
            uosheAmount: ry.uosheAmount ?? 0,
            hra: ry.hra ?? 0,
            lineco: ry.lineco ?? 0,
            ullmcc: ry.ullmcc ?? 0,
            nlmcc: ry.nlmcc ?? 0,
            uind: ry.uind ?? 0,
            jatc: ry.jatc ?? 0,
            nebf: ry.nebf ?? 3,
            otConfig: coerceOt(ry.otConfig) ?? local.otConfig ?? DEFAULT_OT_CONFIG,
            verified: ry.verified ?? false,
            effectiveDate: new Date(`${dateOnly(ry.effectiveDate)}T00:00:00Z`),
            source: ry.source ?? null,
            notes: ry.notes ?? null,
          })
          .returning();
        const wages = (ry.roleWages ?? []) as RoleWageInput[];
        if (wages.length > 0) {
          await tx.insert(localRoleWagesTable).values(
            wages.map((w) => ({
              rateYearId: yearRow.id,
              classificationId: w.classificationId,
              hourlyWage: w.hourlyWage,
            })),
          );
        }
        years.push({ row: yearRow, wages });
      }
      return { local, years };
    });
  } catch (err) {
    req.log.error({ err }, "failed to create local with rate years");
    res.status(500).json({ error: "Failed to create local. No changes were saved." });
    return;
  }

  await writeAudit(req, {
    action: "INSERT",
    tableName: "locals",
    recordId: result.local.id,
    newValue: mapLocal(result.local),
  });
  for (const y of result.years) {
    await writeAudit(req, {
      action: "INSERT",
      tableName: "local_rate_years",
      recordId: y.row.id,
      newValue: mapLocalRateYear(
        y.row,
        y.wages.map((w) => ({
          classificationId: w.classificationId,
          hourlyWage: w.hourlyWage,
        })) as unknown as typeof localRoleWagesTable.$inferSelect[],
      ),
    });
  }
  res.status(201).json(mapLocal(result.local));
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
    "amfType",
    "amfAmount",
    "uhealthType",
    "uhealthAmount",
    "neapType",
    "neapAmount",
    "uosheType",
    "uosheAmount",
    "hra",
    "lineco",
    "ullmcc",
    "nlmcc",
    "uind",
    "jatc",
    "nebf",
    "verified",
    "archived",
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

router.delete("/locals/:id", requireEditor, async (req, res) => {
  const params = GetLocalParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [prev] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Local not found" });
    return;
  }
  const [referencing] = await db
    .select({ id: quoteLinemanDetailTable.id })
    .from(quoteLinemanDetailTable)
    .where(eq(quoteLinemanDetailTable.localId, params.data.id))
    .limit(1);
  if (referencing) {
    res.status(409).json({
      error:
        "This local is used by existing quotes' lineman entries and cannot be deleted.",
    });
    return;
  }
  const rateYears = await db
    .select({ id: localRateYearsTable.id })
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.localId, params.data.id));
  const rateYearIds = rateYears.map((y) => y.id);
  if (rateYearIds.length > 0) {
    await db
      .delete(localRoleWagesTable)
      .where(inArray(localRoleWagesTable.rateYearId, rateYearIds));
    await db
      .delete(localRateYearsTable)
      .where(eq(localRateYearsTable.localId, params.data.id));
  }
  await db.delete(localsTable).where(eq(localsTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "locals",
    recordId: params.data.id,
    previousValue: mapLocal(prev),
  });
  res.status(204).end();
});

// ---- Local rate years ----
router.get("/locals/:id/rate-years", requireAuth, async (req, res) => {
  const params = ListLocalRateYearsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const years = await db
    .select()
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.localId, params.data.id))
    .orderBy(asc(localRateYearsTable.effectiveDate), asc(localRateYearsTable.year));
  const wagesByYear = await loadRoleWages(years.map((y) => y.id));
  res.json(years.map((y) => mapLocalRateYear(y, wagesByYear.get(y.id) ?? [])));
});

router.post("/locals/:id/rate-years", requireEditor, async (req, res) => {
  const params = CreateLocalRateYearParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(CreateLocalRateYearBody, req.body, res);
  if (!body) return;
  const effective = dateOnly(body.effectiveDate);
  if (!effective) { res.status(400).json({ error: "Set a valid Effective From date for this schedule." }); return; }
  const [local] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, params.data.id))
    .limit(1);
  if (!local) {
    res.status(404).json({ error: "Local not found" });
    return;
  }
  const [dup] = await db
    .select({ id: localRateYearsTable.id })
    .from(localRateYearsTable)
    .where(
      and(
        eq(localRateYearsTable.localId, params.data.id),
        sql`${localRateYearsTable.effectiveDate}::date = ${effective}::date`,
      ),
    )
    .limit(1);
  if (dup) {
    res.status(409).json({ error: `Effective date ${effective} already exists for this local.` });
    return;
  }
  const [row] = await db
    .insert(localRateYearsTable)
    .values({
      localId: params.data.id,
      year: body.year,
      amfType: body.amfType ?? "flat",
      amfAmount: body.amfAmount ?? 0,
      uhealthType: body.uhealthType ?? "flat",
      uhealthAmount: body.uhealthAmount ?? 0,
      neapType: body.neapType ?? "pct",
      neapAmount: body.neapAmount ?? 0,
      uosheType: body.uosheType ?? "flat",
      uosheAmount: body.uosheAmount ?? 0,
      hra: body.hra ?? 0,
      lineco: body.lineco ?? 0,
      ullmcc: body.ullmcc ?? 0,
      nlmcc: body.nlmcc ?? 0,
      uind: body.uind ?? 0,
      jatc: body.jatc ?? 0,
      nebf: body.nebf ?? 3,
      otConfig: coerceOt(body.otConfig) ?? local.otConfig ?? DEFAULT_OT_CONFIG,
      verified: body.verified ?? false,
      effectiveDate: new Date(`${effective}T00:00:00Z`),
      source: body.source ?? null,
      notes: body.notes ?? null,
    })
    .returning();
  const roleWages = (body.roleWages ?? []) as RoleWageInput[];
  await replaceRoleWages(row.id, roleWages);
  const wagesByYear = await loadRoleWages([row.id]);
  const out = mapLocalRateYear(row, wagesByYear.get(row.id) ?? []);
  await writeAudit(req, {
    action: "INSERT",
    tableName: "local_rate_years",
    recordId: row.id,
    newValue: out,
  });
  res.status(201).json(out);
});

router.patch("/rate-years/:id", requireEditor, async (req, res) => {
  const params = UpdateLocalRateYearParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateLocalRateYearBody, req.body, res);
  if (!body) return;
  const [prev] = await db
    .select()
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Rate year not found" });
    return;
  }
  const effective = dateOnly(body.effectiveDate === undefined ? prev.effectiveDate : body.effectiveDate);
  if (!effective) { res.status(400).json({ error: "Confirm a valid Effective From date before saving this schedule." }); return; }
  const previousWages = await loadRoleWages([prev.id]);
  const previousValue = mapLocalRateYear(prev, previousWages.get(prev.id) ?? []);
  {
    const [dup] = await db
      .select({ id: localRateYearsTable.id })
      .from(localRateYearsTable)
      .where(
        and(
          eq(localRateYearsTable.localId, prev.localId),
          sql`${localRateYearsTable.effectiveDate}::date = ${effective}::date`,
          ne(localRateYearsTable.id, prev.id),
        ),
      )
      .limit(1);
    if (dup) {
      res.status(409).json({ error: `Effective date ${effective} already exists for this local.` });
      return;
    }
  }
  const update: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of [
    "year",
    "amfType",
    "amfAmount",
    "uhealthType",
    "uhealthAmount",
    "neapType",
    "neapAmount",
    "uosheType",
    "uosheAmount",
    "hra",
    "lineco",
    "ullmcc",
    "nlmcc",
    "uind",
    "jatc",
    "nebf",
    "verified",
    "source",
    "notes",
  ] as const) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  if (body.otConfig !== undefined) update.otConfig = coerceOt(body.otConfig);
  update.effectiveDate = new Date(`${effective}T00:00:00Z`);

  const [row] = await db
    .update(localRateYearsTable)
    .set(update)
    .where(eq(localRateYearsTable.id, params.data.id))
    .returning();
  if (body.roleWages !== undefined) {
    await replaceRoleWages(row.id, (body.roleWages ?? []) as RoleWageInput[]);
  }
  const wagesByYear = await loadRoleWages([row.id]);
  const out = mapLocalRateYear(row, wagesByYear.get(row.id) ?? []);
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "local_rate_years",
    recordId: row.id,
    previousValue,
    newValue: out,
  });
  res.json(out);
});

router.delete("/rate-years/:id", requireEditor, async (req, res) => {
  const params = DeleteLocalRateYearParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [prev] = await db
    .select()
    .from(localRateYearsTable)
    .where(eq(localRateYearsTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Rate year not found" });
    return;
  }
  await db.execute(sql`INSERT INTO union_schedule_initializations(local_id) VALUES (${prev.localId}) ON CONFLICT DO NOTHING`);
  await db
    .delete(localRoleWagesTable)
    .where(eq(localRoleWagesTable.rateYearId, params.data.id));
  await db
    .delete(localRateYearsTable)
    .where(eq(localRateYearsTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "local_rate_years",
    recordId: params.data.id,
    previousValue: { id: prev.id, localId: prev.localId, year: prev.year },
  });
  res.status(204).end();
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

// The unique date index also protects concurrent creates/edits.
router.use((error: any, _req: Request, res: Response, next: NextFunction) => {
  const cause = error?.cause ?? error;
  if (cause?.code === "23505" && cause?.constraint === "local_rate_years_local_date_idx") {
    res.status(409).json({ error: "This local already has a schedule with that Effective From date." });
    return;
  }
  next(error);
});

export default router;
