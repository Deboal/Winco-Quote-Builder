import { Router, type IRouter } from "express";
import { eq, inArray, and, desc, count } from "drizzle-orm";
import {
  db,
  rateSchedulesTable,
  rateScheduleItemsTable,
  rateScheduleValuesTable,
  rateSetsTable,
  pricingConfigTable,
  largeProjectCostBasisTable,
  aircraftTable,
  marginTiersTable,
  auditLogsTable,
  quotesTable,
} from "@workspace/db";
import {
  CreateRateScheduleBody,
  GetRateScheduleParams,
  UpdateRateScheduleBody,
  UpdateRateScheduleParams,
  CloneRateScheduleBody,
  CloneRateScheduleParams,
  ExtendRateScheduleYearParams,
  UpdateRateScheduleValueBody,
  UpdateRateScheduleValueParams,
  UpdatePricingConfigBody,
  UpdateLargeProjectCostBasisBody,
  UpdateLargeProjectCostBasisParams,
  PreviewLargeProjectRateBody,
  CreateMarginTierBody,
  UpdateMarginTierBody,
  UpdateMarginTierParams,
  CreateRateSetBody,
  UpdateRateSetBody,
  UpdateRateSetParams,
  DeleteRateSetParams,
  CloneRateSetBody,
  CloneRateSetParams,
} from "@workspace/api-zod";
import { requireEditor, requireAuth, requireAdmin } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import {
  mapRateSchedule,
  mapRateScheduleDetail,
  mapRateValue,
  mapPricingConfig,
  mapCostBasis,
  mapMarginTier,
  mapAuditLog,
  mapRateSet,
} from "../lib/serializers";
import { ListConfigHistoryQueryParams } from "@workspace/api-zod";
import {
  computeLargeProjectRate,
  getScheduleRateMap,
  escalate,
} from "../lib/pricing";
import { round2 } from "../lib/money";
import type { RateScheduleValueRow } from "@workspace/db";

const router: IRouter = Router();

async function loadScheduleDetail(scheduleId: number) {
  const [schedule] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, scheduleId))
    .limit(1);
  if (!schedule) return null;
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, scheduleId))
    .orderBy(rateScheduleItemsTable.sortOrder);
  const itemIds = items.map((i) => i.id);
  const values = itemIds.length
    ? await db
        .select()
        .from(rateScheduleValuesTable)
        .where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds))
    : [];
  const byItem = new Map<number, RateScheduleValueRow[]>();
  for (const v of values) {
    if (!byItem.has(v.scheduleItemId)) byItem.set(v.scheduleItemId, []);
    byItem.get(v.scheduleItemId)!.push(v);
  }
  for (const arr of byItem.values()) arr.sort((a, b) => a.year - b.year);
  return mapRateScheduleDetail(schedule, items, byItem);
}

// ---- Rate schedules ----
router.get("/rate-schedules", requireAuth, async (_req, res) => {
  const rows = await db.select().from(rateSchedulesTable).orderBy(rateSchedulesTable.id);
  res.json(rows.map(mapRateSchedule));
});

router.post("/rate-schedules", requireEditor, async (req, res) => {
  const body = parseBody(CreateRateScheduleBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .insert(rateSchedulesTable)
    .values({
      name: body.name,
      description: body.description ?? null,
      isDefault: false,
      active: true,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedules",
    recordId: row.id,
    newValue: mapRateSchedule(row),
  });
  const detail = await loadScheduleDetail(row.id);
  res.status(201).json(detail);
});

router.get("/rate-schedules/:id", requireAuth, async (req, res) => {
  const params = GetRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const detail = await loadScheduleDetail(params.data.id);
  if (!detail) {
    res.status(404).json({ error: "Rate schedule not found" });
    return;
  }
  res.json(detail);
});

router.patch("/rate-schedules/:id", requireEditor, async (req, res) => {
  const params = UpdateRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateScheduleBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (body.name !== undefined) update.name = body.name;
  if (body.description !== undefined) update.description = body.description;
  if (body.active !== undefined) update.active = body.active;
  if (body.isDefault === true) {
    await db
      .update(rateSchedulesTable)
      .set({ isDefault: false })
      .where(eq(rateSchedulesTable.isDefault, true));
    update.isDefault = true;
  } else if (body.isDefault === false) {
    update.isDefault = false;
  }
  const [row] = await db
    .update(rateSchedulesTable)
    .set(update)
    .where(eq(rateSchedulesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Rate schedule not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "rate_schedules",
    recordId: row.id,
    newValue: mapRateSchedule(row),
  });
  const detail = await loadScheduleDetail(row.id);
  res.json(detail);
});

router.delete("/rate-schedules/:id", requireAdmin, async (req, res) => {
  const params = GetRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [schedule] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, params.data.id))
    .limit(1);
  if (!schedule) {
    res.status(404).json({ error: "Rate schedule not found" });
    return;
  }
  if (schedule.isDefault) {
    res.status(409).json({
      error: "Can't delete the default schedule. Set another schedule as the default first.",
    });
    return;
  }
  const [usage] = await db
    .select({ value: count() })
    .from(quotesTable)
    .where(eq(quotesTable.rateScheduleId, schedule.id));
  const quoteCount = usage?.value ?? 0;
  if (quoteCount > 0) {
    res.status(409).json({
      error: `Can't delete this schedule because ${quoteCount} quote${quoteCount === 1 ? "" : "s"} reference it. Deactivate it instead to retire it from new quotes.`,
    });
    return;
  }
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, schedule.id));
  const itemIds = items.map((i) => i.id);
  if (itemIds.length) {
    await db
      .delete(rateScheduleValuesTable)
      .where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds));
    await db
      .delete(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, schedule.id));
  }
  await db.delete(rateSchedulesTable).where(eq(rateSchedulesTable.id, schedule.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "rate_schedules",
    recordId: schedule.id,
    previousValue: mapRateSchedule(schedule),
  });
  res.json({ ok: true });
});

router.post("/rate-schedules/:id/clone", requireEditor, async (req, res) => {
  const params = CloneRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(CloneRateScheduleBody, req.body, res);
  if (!body) return;

  const [source] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, params.data.id))
    .limit(1);
  if (!source) {
    res.status(404).json({ error: "Rate schedule not found" });
    return;
  }
  const [clone] = await db
    .insert(rateSchedulesTable)
    .values({
      name: body.name,
      description: body.description ?? source.description,
      isDefault: false,
      active: true,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();

  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, source.id));
  for (const item of items) {
    const [newItem] = await db
      .insert(rateScheduleItemsTable)
      .values({
        scheduleId: clone.id,
        itemKey: item.itemKey,
        label: item.label,
        section: item.section,
        unit: item.unit,
        minNote: item.minNote,
        sortOrder: item.sortOrder,
        derivedRule: item.derivedRule,
      })
      .returning();
    const values = await db
      .select()
      .from(rateScheduleValuesTable)
      .where(eq(rateScheduleValuesTable.scheduleItemId, item.id));
    if (values.length) {
      await db.insert(rateScheduleValuesTable).values(
        values.map((v) => ({
          scheduleItemId: newItem.id,
          year: v.year,
          rate: v.rate,
        })),
      );
    }
  }
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedules",
    recordId: clone.id,
    newValue: { clonedFrom: source.id, name: clone.name },
  });
  const detail = await loadScheduleDetail(clone.id);
  res.status(201).json(detail);
});

// ---- Rate sets (unifying registry/selector across pricing methods) ----

router.get("/rate-sets", requireAuth, async (_req, res) => {
  const rows = await db
    .select()
    .from(rateSetsTable)
    .orderBy(rateSetsTable.sortOrder, rateSetsTable.id);
  res.json(rows.map(mapRateSet));
});

router.post("/rate-sets", requireAdmin, async (req, res) => {
  const body = parseBody(CreateRateSetBody, req.body, res);
  if (!body) return;
  if (body.isDefault === true) {
    await db
      .update(rateSetsTable)
      .set({ isDefault: false })
      .where(eq(rateSetsTable.isDefault, true));
  }
  const [row] = await db
    .insert(rateSetsTable)
    .values({
      name: body.name,
      description: body.description ?? null,
      method: body.method,
      pricingPath: body.pricingPath,
      scheduleId: body.scheduleId ?? null,
      baseYear: body.baseYear ?? null,
      annualRate: body.annualRate ?? null,
      appliesMargin: body.appliesMargin ?? false,
      active: body.active ?? true,
      isDefault: body.isDefault ?? false,
      sortOrder: body.sortOrder ?? 0,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_sets",
    recordId: row.id,
    newValue: mapRateSet(row),
  });
  res.status(201).json(mapRateSet(row));
});

router.patch("/rate-sets/:id", requireAdmin, async (req, res) => {
  const params = UpdateRateSetParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateSetBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of [
    "name",
    "description",
    "method",
    "pricingPath",
    "scheduleId",
    "baseYear",
    "annualRate",
    "appliesMargin",
    "active",
    "sortOrder",
  ] as const) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  if (body.isDefault === true) {
    await db
      .update(rateSetsTable)
      .set({ isDefault: false })
      .where(eq(rateSetsTable.isDefault, true));
    update.isDefault = true;
  } else if (body.isDefault === false) {
    update.isDefault = false;
  }
  const [row] = await db
    .update(rateSetsTable)
    .set(update)
    .where(eq(rateSetsTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Rate set not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "rate_sets",
    recordId: row.id,
    newValue: mapRateSet(row),
  });
  res.json(mapRateSet(row));
});

router.delete("/rate-sets/:id", requireAdmin, async (req, res) => {
  const params = DeleteRateSetParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [set] = await db
    .select()
    .from(rateSetsTable)
    .where(eq(rateSetsTable.id, params.data.id))
    .limit(1);
  if (!set) {
    res.status(404).json({ error: "Rate set not found" });
    return;
  }
  if (set.isDefault) {
    res.status(409).json({
      error: "Can't delete the default rate set. Set another rate set as the default first.",
    });
    return;
  }
  const [usage] = await db
    .select({ value: count() })
    .from(quotesTable)
    .where(eq(quotesTable.rateSetId, set.id));
  const quoteCount = usage?.value ?? 0;
  if (quoteCount > 0) {
    res.status(409).json({
      error: `Can't delete this rate set because ${quoteCount} quote${quoteCount === 1 ? "" : "s"} reference it. Deactivate it instead to retire it from new quotes.`,
    });
    return;
  }
  await db.delete(rateSetsTable).where(eq(rateSetsTable.id, set.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "rate_sets",
    recordId: set.id,
    previousValue: mapRateSet(set),
  });
  res.json({ ok: true });
});

router.post("/rate-sets/:id/clone", requireAdmin, async (req, res) => {
  const params = CloneRateSetParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(CloneRateSetBody, req.body, res);
  if (!body) return;
  const [source] = await db
    .select()
    .from(rateSetsTable)
    .where(eq(rateSetsTable.id, params.data.id))
    .limit(1);
  if (!source) {
    res.status(404).json({ error: "Rate set not found" });
    return;
  }
  const [clone] = await db
    .insert(rateSetsTable)
    .values({
      name: body.name,
      description: body.description ?? source.description,
      method: source.method,
      pricingPath: source.pricingPath,
      scheduleId: source.scheduleId,
      baseYear: source.baseYear,
      annualRate: source.annualRate,
      appliesMargin: source.appliesMargin,
      active: true,
      isDefault: false,
      sortOrder: source.sortOrder,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_sets",
    recordId: clone.id,
    newValue: { clonedFrom: source.id, name: clone.name },
  });
  res.status(201).json(mapRateSet(clone));
});

// Resolved-rate preview across upcoming years. Always routes through the single
// `resolveRate` math (schedule = exact per-year lookup, missing flagged not
// invented; escalator = base-year factor compounded forward). No customer
// cost/margin is involved — this is the admin manager's rate inspector.
router.get("/rate-sets/:id/preview", requireAuth, async (req, res) => {
  const params = UpdateRateSetParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [set] = await db
    .select()
    .from(rateSetsTable)
    .where(eq(rateSetsTable.id, params.data.id))
    .limit(1);
  if (!set) {
    res.status(404).json({ error: "Rate set not found" });
    return;
  }
  const startYear = new Date().getFullYear();
  const numYears = 5;
  const years = Array.from({ length: numYears }, (_, i) => startYear + i);

  if (set.method === "escalator") {
    const baseYear = set.baseYear ?? startYear;
    const annualRate = set.annualRate ?? 0;
    const rows = [
      {
        itemKey: "escalation_factor",
        label: "Escalation factor (× base-year rate)",
        values: years.map((year) => ({
          year,
          rate: Math.round(escalate(1, annualRate, baseYear, year) * 1e4) / 1e4,
          missing: false,
        })),
      },
    ];
    res.json({
      rateSetId: set.id,
      method: set.method,
      note: `Escalator: base year ${baseYear}, ${(annualRate * 100).toFixed(2)}% annual. Each year multiplies the base-year rate by this factor.`,
      years,
      rows,
    });
    return;
  }

  // "schedule" method — exact per-year lookup; a missing year is flagged, never
  // back-filled with a guessed number.
  if (set.scheduleId == null) {
    res.json({
      rateSetId: set.id,
      method: set.method,
      note: "This schedule rate set is not linked to a rate schedule.",
      years,
      rows: [],
    });
    return;
  }
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, set.scheduleId));
  items.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const { rates } = await getScheduleRateMap(set.scheduleId);
  const rows = items.map((it) => ({
    itemKey: it.itemKey,
    label: it.label,
    values: years.map((year) => {
      const rate = rates.get(it.itemKey)?.get(year);
      return rate == null
        ? { year, rate: null, missing: true }
        : { year, rate: round2(rate), missing: false };
    }),
  }));
  res.json({
    rateSetId: set.id,
    method: set.method,
    note: null,
    years,
    rows,
  });
});

router.post("/rate-schedules/:id/extend-year", requireEditor, async (req, res) => {
  const params = ExtendRateScheduleYearParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, params.data.id));
  if (!items.length) {
    res.status(404).json({ error: "Rate schedule not found or has no items" });
    return;
  }
  const [config] = await db.select().from(pricingConfigTable).limit(1);
  const inflation = config?.annualInflation ?? 0.05;

  const itemIds = items.map((i) => i.id);
  const values = await db
    .select()
    .from(rateScheduleValuesTable)
    .where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds));
  let maxYear = 0;
  for (const v of values) maxYear = Math.max(maxYear, v.year);
  if (maxYear === 0) {
    res.status(400).json({ error: "Schedule has no values to extend" });
    return;
  }
  const newYear = maxYear + 1;
  const newValues: { scheduleItemId: number; year: number; rate: number }[] = [];
  for (const item of items) {
    const lastVal = values.find(
      (v) => v.scheduleItemId === item.id && v.year === maxYear,
    );
    if (!lastVal) continue;
    newValues.push({
      scheduleItemId: item.id,
      year: newYear,
      rate: round2(lastVal.rate * (1 + inflation)),
    });
  }
  if (newValues.length) await db.insert(rateScheduleValuesTable).values(newValues);
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedule_values",
    recordId: params.data.id,
    newValue: { year: newYear, count: newValues.length },
  });
  const detail = await loadScheduleDetail(params.data.id);
  res.json(detail);
});

// ---- Rate schedule values ----
router.patch("/rate-schedule-values/:id", requireEditor, async (req, res) => {
  const params = UpdateRateScheduleValueParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateScheduleValueBody, req.body, res);
  if (!body) return;
  const [row] = await db
    .update(rateScheduleValuesTable)
    .set({ rate: body.rate })
    .where(eq(rateScheduleValuesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Value not found" });
    return;
  }
  // Apply derived rules for the same year.
  const [item] = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.id, row.scheduleItemId))
    .limit(1);
  if (item) {
    const siblings = await db
      .select()
      .from(rateScheduleItemsTable)
      .where(eq(rateScheduleItemsTable.scheduleId, item.scheduleId));
    const derive = async (key: string, factor: number) => {
      const target = siblings.find((s) => s.itemKey === key);
      if (!target) return;
      await db
        .update(rateScheduleValuesTable)
        .set({ rate: round2(body.rate * factor) })
        .where(
          and(
            eq(rateScheduleValuesTable.scheduleItemId, target.id),
            eq(rateScheduleValuesTable.year, row.year),
          ),
        );
    };
    if (item.itemKey === "lineman_st") {
      await derive("lineman_dt", 2);
      await derive("linemen_6_10", 80);
    } else if (item.itemKey === "trailer_wk") {
      await derive("trailer_day", 1 / 7);
    }
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "rate_schedule_values",
    recordId: row.id,
    newValue: mapRateValue(row),
  });
  res.json(mapRateValue(row));
});

// ---- Pricing config ----
router.get("/pricing-config", requireAuth, async (_req, res) => {
  let [row] = await db.select().from(pricingConfigTable).limit(1);
  if (!row) [row] = await db.insert(pricingConfigTable).values({}).returning();
  res.json(mapPricingConfig(row));
});

router.patch("/pricing-config", requireEditor, async (req, res) => {
  const body = parseBody(UpdatePricingConfigBody, req.body, res);
  if (!body) return;
  let [existing] = await db.select().from(pricingConfigTable).limit(1);
  if (!existing) [existing] = await db.insert(pricingConfigTable).values({}).returning();
  const update: Record<string, unknown> = { effectiveDate: new Date() };
  if (body.annualInflation !== undefined) update.annualInflation = body.annualInflation;
  if (body.perDiemDirectbillThreshold !== undefined)
    update.perDiemDirectbillThreshold = body.perDiemDirectbillThreshold;
  if (body.weeklyPerDiemEnabled !== undefined)
    update.weeklyPerDiemEnabled = body.weeklyPerDiemEnabled;
  if (body.weeklyPerDiemDays !== undefined)
    update.weeklyPerDiemDays = body.weeklyPerDiemDays;
  const [row] = await db
    .update(pricingConfigTable)
    .set(update)
    .where(eq(pricingConfigTable.id, existing.id))
    .returning();
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "pricing_config",
    recordId: row.id,
    newValue: mapPricingConfig(row),
  });
  res.json(mapPricingConfig(row));
});

// ---- Config change history ----
const CONFIG_HISTORY_TABLES = ["pricing_config", "burden_config"] as const;

router.get("/config/history", requireEditor, async (req, res) => {
  const query = ListConfigHistoryQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid query" });
    return;
  }
  const tableFilter = query.data.tableName
    ? eq(auditLogsTable.tableName, query.data.tableName)
    : inArray(auditLogsTable.tableName, [...CONFIG_HISTORY_TABLES]);
  const rows = await db
    .select()
    .from(auditLogsTable)
    .where(tableFilter)
    .orderBy(desc(auditLogsTable.timestamp))
    .limit(100);
  res.json(rows.map(mapAuditLog));
});

// ---- Large project cost basis ----
router.get("/large-project/cost-basis", requireAuth, async (_req, res) => {
  const rows = await db.select().from(largeProjectCostBasisTable);
  const aircraft = await db.select().from(aircraftTable);
  const acName = new Map(aircraft.map((a) => [a.id, a.name]));
  res.json(rows.map((r) => mapCostBasis(r, acName.get(r.aircraftId) ?? "")));
});

router.patch("/large-project/cost-basis/:id", requireAdmin, async (req, res) => {
  const params = UpdateLargeProjectCostBasisParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateLargeProjectCostBasisBody, req.body, res);
  if (!body) return;
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (body.hourlyCost !== undefined) update.hourlyCost = body.hourlyCost;
  if (body.weeklyCost !== undefined) update.weeklyCost = body.weeklyCost;
  if (body.baseYear !== undefined) update.baseYear = body.baseYear;
  if (body.source !== undefined) update.source = body.source;
  const [row] = await db
    .update(largeProjectCostBasisTable)
    .set(update)
    .where(eq(largeProjectCostBasisTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Cost basis not found" });
    return;
  }
  const [aircraft] = await db
    .select()
    .from(aircraftTable)
    .where(eq(aircraftTable.id, row.aircraftId))
    .limit(1);
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "large_project_cost_basis",
    recordId: row.id,
    newValue: mapCostBasis(row, aircraft?.name ?? ""),
  });
  res.json(mapCostBasis(row, aircraft?.name ?? ""));
});

router.post("/large-project/preview", requireAuth, async (req, res) => {
  const body = parseBody(PreviewLargeProjectRateBody, req.body, res);
  if (!body) return;
  const [tier] = await db
    .select()
    .from(marginTiersTable)
    .where(eq(marginTiersTable.id, body.marginTierId))
    .limit(1);
  if (!tier) {
    res.status(404).json({ error: "Margin tier not found" });
    return;
  }
  const rate = await computeLargeProjectRate(body.aircraftId, body.year, tier.margin);
  if (!rate) {
    res.status(404).json({ error: "No cost basis for that aircraft" });
    return;
  }
  res.json(rate);
});

// ---- Margin tiers ----
router.get("/margin-tiers", requireAuth, async (_req, res) => {
  const rows = await db.select().from(marginTiersTable).orderBy(marginTiersTable.margin);
  res.json(rows.map(mapMarginTier));
});

router.post("/margin-tiers", requireAdmin, async (req, res) => {
  const body = parseBody(CreateMarginTierBody, req.body, res);
  if (!body) return;
  if (body.isDefault) {
    await db
      .update(marginTiersTable)
      .set({ isDefault: false })
      .where(eq(marginTiersTable.isDefault, true));
  }
  const [row] = await db
    .insert(marginTiersTable)
    .values({
      label: body.label,
      margin: body.margin,
      isDefault: body.isDefault ?? false,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "margin_tiers",
    recordId: row.id,
    newValue: mapMarginTier(row),
  });
  res.status(201).json(mapMarginTier(row));
});

router.patch("/margin-tiers/:id", requireAdmin, async (req, res) => {
  const params = UpdateMarginTierParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateMarginTierBody, req.body, res);
  if (!body) return;
  if (body.isDefault === true) {
    await db
      .update(marginTiersTable)
      .set({ isDefault: false })
      .where(eq(marginTiersTable.isDefault, true));
  }
  const update: Record<string, unknown> = {};
  if (body.label !== undefined) update.label = body.label;
  if (body.margin !== undefined) update.margin = body.margin;
  if (body.isDefault !== undefined) update.isDefault = body.isDefault;
  const [row] = await db
    .update(marginTiersTable)
    .set(update)
    .where(eq(marginTiersTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Margin tier not found" });
    return;
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "margin_tiers",
    recordId: row.id,
    newValue: mapMarginTier(row),
  });
  res.json(mapMarginTier(row));
});

export default router;
