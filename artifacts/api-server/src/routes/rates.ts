import { Router, type IRouter } from "express";
import { eq, inArray, desc, count, or, sql } from "drizzle-orm";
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
  DeleteMarginTierParams,
  CreateRateSetBody,
  UpdateRateSetBody,
  UpdateRateSetParams,
  DeleteRateSetParams,
  CloneRateSetBody,
  CloneRateSetParams,
  AddRateScheduleItemBody,
  AddRateScheduleItemParams,
  UpdateRateScheduleItemBody,
  UpdateRateScheduleItemParams,
  DeleteRateScheduleItemParams,
  ReorderRateScheduleItemsBody,
  ReorderRateScheduleItemsParams,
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

// Generic derived-value math driven by item metadata. Replaces the old
// hardcoded item-key cases: a derived row's value for a year = the value of its
// base item (same year) combined with its factor under its operation.
function applyDerivation(
  op: string | null | undefined,
  baseRate: number,
  factor: number,
): number {
  return op === "divide" ? round2(baseRate / factor) : round2(baseRate * factor);
}

// Human-readable echo of a structured derivation, kept in `derivedRule` for
// display fallbacks. Returns null for entered (non-derived) items.
function buildDerivedRule(
  itemKey: string,
  derivedFromKey: string | null | undefined,
  derivedOp: string | null | undefined,
  derivedFactor: number | null | undefined,
): string | null {
  if (!derivedFromKey || derivedFactor == null) return null;
  const sym = derivedOp === "divide" ? "/" : "x";
  return `${itemKey} = ${derivedFromKey} ${sym} ${derivedFactor}`;
}

// Authoritatively recomputes every derived row in a schedule from its base
// item's per-year values. Derived values are never trusted from client input —
// they are always (re)written here so they stay exactly base op factor.
async function recomputeDerivedForSchedule(scheduleId: number): Promise<void> {
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, scheduleId));
  if (!items.length) return;
  const byKey = new Map(items.map((i) => [i.itemKey, i]));
  const itemIds = items.map((i) => i.id);
  const values = await db
    .select()
    .from(rateScheduleValuesTable)
    .where(inArray(rateScheduleValuesTable.scheduleItemId, itemIds));
  const valuesByItem = new Map<number, RateScheduleValueRow[]>();
  for (const v of values) {
    if (!valuesByItem.has(v.scheduleItemId)) valuesByItem.set(v.scheduleItemId, []);
    valuesByItem.get(v.scheduleItemId)!.push(v);
  }
  for (const it of items) {
    if (!it.derivedFromKey || it.derivedFactor == null) continue;
    const base = byKey.get(it.derivedFromKey);
    if (!base) continue;
    const baseVals = valuesByItem.get(base.id) ?? [];
    const ownVals = valuesByItem.get(it.id) ?? [];
    for (const bv of baseVals) {
      const derived = applyDerivation(it.derivedOp, bv.rate, it.derivedFactor);
      const existing = ownVals.find((v) => v.year === bv.year);
      if (existing) {
        if (existing.rate !== derived) {
          await db
            .update(rateScheduleValuesTable)
            .set({ rate: derived })
            .where(eq(rateScheduleValuesTable.id, existing.id));
        }
      } else {
        await db
          .insert(rateScheduleValuesTable)
          .values({ scheduleItemId: it.id, year: bv.year, rate: derived });
      }
    }
  }
}

// Case-insensitive uniqueness check for schedule names (optionally excluding the
// row being updated). Schedules are few, so an in-memory compare is fine.
async function scheduleNameTaken(name: string, excludeId?: number): Promise<boolean> {
  const target = name.trim().toLowerCase();
  const all = await db.select().from(rateSchedulesTable);
  return all.some(
    (s) => s.name.trim().toLowerCase() === target && s.id !== excludeId,
  );
}

// Keep the schedule-method rate_set registry in lockstep with a rate schedule's
// lifecycle. Each schedule has exactly one schedule-backed rate_set keyed by the
// stable seed_key `schedule:<id>`; this mirrors its name/active/default state so
// the quote selector (which lists rate_sets) reflects create/activate/default/
// deactivate without waiting for a reboot. Never invents values — it only points
// the set at the schedule. When the schedule becomes default, the matching set is
// promoted and any other default set is demoted (single-default invariant).
async function syncScheduleRateSet(scheduleId: number): Promise<void> {
  const [sch] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, scheduleId))
    .limit(1);
  if (!sch) return;
  const seedKey = `schedule:${sch.id}`;
  const [existing] = await db
    .select()
    .from(rateSetsTable)
    .where(eq(rateSetsTable.seedKey, seedKey))
    .limit(1);
  if (sch.isDefault) {
    await db
      .update(rateSetsTable)
      .set({ isDefault: false })
      .where(eq(rateSetsTable.isDefault, true));
  }
  if (!existing) {
    const all = await db.select().from(rateSetsTable);
    const maxSort = all.reduce((m, s) => Math.max(m, s.sortOrder ?? 0), 0);
    await db.insert(rateSetsTable).values({
      name: sch.name,
      description: sch.description ?? null,
      method: "schedule",
      pricingPath: "standard",
      scheduleId: sch.id,
      appliesMargin: false,
      active: sch.active,
      isDefault: sch.isDefault,
      sortOrder: maxSort + 1,
      seedKey,
    });
  } else {
    await db
      .update(rateSetsTable)
      .set({ active: sch.active, isDefault: sch.isDefault })
      .where(eq(rateSetsTable.id, existing.id));
  }
}

// ---- Rate schedules ----
router.get("/rate-schedules", requireAuth, async (_req, res) => {
  const rows = await db.select().from(rateSchedulesTable).orderBy(rateSchedulesTable.id);
  res.json(rows.map(mapRateSchedule));
});

router.post("/rate-schedules", requireAdmin, async (req, res) => {
  const body = parseBody(CreateRateScheduleBody, req.body, res);
  if (!body) return;
  if (!body.name.trim()) {
    res.status(400).json({ error: "Name is required." });
    return;
  }
  if (await scheduleNameTaken(body.name)) {
    res.status(409).json({ error: "A rate schedule with that name already exists." });
    return;
  }
  const items = body.items ?? [];
  // Validate the full create-from-scratch payload server-side (not UI-only). A
  // schedule must define real rates: at least one item, at least one entered
  // (non-derived) item, valid derivation links, and at least one numeric
  // year/value. Blank schedules are rejected.
  if (items.length === 0) {
    res.status(400).json({ error: "Add at least one item." });
    return;
  }
  const keys = items.map((i) => i.itemKey);
  if (keys.some((k) => !k || !k.trim())) {
    res.status(400).json({ error: "Every item needs a key." });
    return;
  }
  if (new Set(keys).size !== keys.length) {
    res.status(400).json({ error: "Item keys must be unique within a schedule." });
    return;
  }
  const entered = items.filter((i) => !i.derivedFromKey);
  if (entered.length === 0) {
    res.status(400).json({ error: "Add at least one entered (non-derived) item." });
    return;
  }
  const keySet = new Set(keys);
  for (const it of items) {
    if (it.derivedFromKey) {
      if (!keySet.has(it.derivedFromKey)) {
        res.status(400).json({
          error: `Derived item "${it.itemKey}" references unknown base "${it.derivedFromKey}".`,
        });
        return;
      }
      if (it.derivedFromKey === it.itemKey) {
        res.status(400).json({ error: `Item "${it.itemKey}" cannot derive from itself.` });
        return;
      }
      if (it.derivedFactor == null || !Number.isFinite(it.derivedFactor) || it.derivedFactor === 0) {
        res.status(400).json({
          error: `Derived item "${it.itemKey}" needs a non-zero factor.`,
        });
        return;
      }
    }
  }
  const years = new Set<number>();
  for (const it of entered) {
    for (const v of it.values ?? []) {
      if (v.rate != null && Number.isFinite(v.rate)) years.add(v.year);
    }
  }
  if (years.size === 0) {
    res.status(400).json({ error: "Enter at least one year of rates." });
    return;
  }

  if (body.isDefault === true) {
    await db
      .update(rateSchedulesTable)
      .set({ isDefault: false })
      .where(eq(rateSchedulesTable.isDefault, true));
  }
  const [row] = await db
    .insert(rateSchedulesTable)
    .values({
      name: body.name.trim(),
      description: body.description ?? null,
      isDefault: body.isDefault ?? false,
      active: body.active ?? true,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();

  for (const [idx, it] of items.entries()) {
    const [newItem] = await db
      .insert(rateScheduleItemsTable)
      .values({
        scheduleId: row.id,
        itemKey: it.itemKey,
        label: it.label,
        section: it.section,
        unit: it.unit,
        minNote: it.minNote ?? null,
        sortOrder: it.sortOrder ?? idx + 1,
        derivedFromKey: it.derivedFromKey ?? null,
        derivedOp: it.derivedOp ?? null,
        derivedFactor: it.derivedFactor ?? null,
        escalator: it.escalator ?? null,
        derivedRule: buildDerivedRule(
          it.itemKey,
          it.derivedFromKey,
          it.derivedOp,
          it.derivedFactor,
        ),
      })
      .returning();
    // Only entered items take client values; derived rows are computed below.
    if (!it.derivedFromKey) {
      const vals = (it.values ?? []).filter((v) => v.rate != null);
      if (vals.length) {
        await db.insert(rateScheduleValuesTable).values(
          vals.map((v) => ({ scheduleItemId: newItem.id, year: v.year, rate: v.rate })),
        );
      }
    }
  }
  await recomputeDerivedForSchedule(row.id);
  await syncScheduleRateSet(row.id);

  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedules",
    recordId: row.id,
    newValue: { ...mapRateSchedule(row), itemCount: items.length },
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

router.patch("/rate-schedules/:id", requireAdmin, async (req, res) => {
  const params = UpdateRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateScheduleBody, req.body, res);
  if (!body) return;
  if (body.name !== undefined && (await scheduleNameTaken(body.name, params.data.id))) {
    res.status(409).json({ error: "A rate schedule with that name already exists." });
    return;
  }
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (body.name !== undefined) update.name = body.name.trim();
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
  await syncScheduleRateSet(row.id);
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
    .where(or(
      eq(quotesTable.rateScheduleId, schedule.id),
      sql`${quotesTable.largeProjectExtras}->>'scheduleId' = ${String(schedule.id)}`,
    ));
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
  // Remove the schedule-backed rate_set so it disappears from the quote selector
  // along with the schedule it pointed at (no quotes reference it — guarded above).
  await db
    .delete(rateSetsTable)
    .where(eq(rateSetsTable.seedKey, `schedule:${schedule.id}`));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "rate_schedules",
    recordId: schedule.id,
    previousValue: mapRateSchedule(schedule),
  });
  res.json({ ok: true });
});

router.post("/rate-schedules/:id/clone", requireAdmin, async (req, res) => {
  const params = CloneRateScheduleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(CloneRateScheduleBody, req.body, res);
  if (!body) return;
  if (await scheduleNameTaken(body.name)) {
    res.status(409).json({ error: "A rate schedule with that name already exists." });
    return;
  }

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
        derivedFromKey: item.derivedFromKey,
        derivedOp: item.derivedOp,
        derivedFactor: item.derivedFactor,
        escalator: item.escalator,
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
  await recomputeDerivedForSchedule(clone.id);
  await syncScheduleRateSet(clone.id);
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedules",
    recordId: clone.id,
    newValue: { clonedFrom: source.id, name: clone.name },
  });
  const detail = await loadScheduleDetail(clone.id);
  res.status(201).json(detail);
});

// ---- Rate schedule items (add / rename / reorder / remove) ----

router.post("/rate-schedules/:id/items", requireAdmin, async (req, res) => {
  const params = AddRateScheduleItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(AddRateScheduleItemBody, req.body, res);
  if (!body) return;
  const [schedule] = await db
    .select()
    .from(rateSchedulesTable)
    .where(eq(rateSchedulesTable.id, params.data.id))
    .limit(1);
  if (!schedule) {
    res.status(404).json({ error: "Rate schedule not found" });
    return;
  }
  const existing = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, schedule.id));
  if (existing.some((i) => i.itemKey === body.itemKey)) {
    res.status(409).json({ error: `An item with key "${body.itemKey}" already exists.` });
    return;
  }
  if (body.derivedFromKey) {
    if (body.derivedFromKey === body.itemKey) {
      res.status(400).json({ error: "An item cannot derive from itself." });
      return;
    }
    if (!existing.some((i) => i.itemKey === body.derivedFromKey)) {
      res.status(400).json({
        error: `Derived item references unknown base "${body.derivedFromKey}".`,
      });
      return;
    }
    if (
      body.derivedFactor == null ||
      !Number.isFinite(body.derivedFactor) ||
      body.derivedFactor === 0
    ) {
      res.status(400).json({ error: "A derived item needs a non-zero factor." });
      return;
    }
  }
  const maxSort = existing.reduce((m, i) => Math.max(m, i.sortOrder ?? 0), 0);
  const [newItem] = await db
    .insert(rateScheduleItemsTable)
    .values({
      scheduleId: schedule.id,
      itemKey: body.itemKey,
      label: body.label,
      section: body.section,
      unit: body.unit,
      minNote: body.minNote ?? null,
      sortOrder: body.sortOrder ?? maxSort + 1,
      derivedFromKey: body.derivedFromKey ?? null,
      derivedOp: body.derivedOp ?? null,
      derivedFactor: body.derivedFactor ?? null,
      escalator: body.escalator ?? null,
      derivedRule: buildDerivedRule(
        body.itemKey,
        body.derivedFromKey,
        body.derivedOp,
        body.derivedFactor,
      ),
    })
    .returning();
  if (!body.derivedFromKey) {
    const vals = (body.values ?? []).filter((v) => v.rate != null);
    if (vals.length) {
      await db.insert(rateScheduleValuesTable).values(
        vals.map((v) => ({ scheduleItemId: newItem.id, year: v.year, rate: v.rate })),
      );
    }
  }
  await recomputeDerivedForSchedule(schedule.id);
  await writeAudit(req, {
    action: "INSERT",
    tableName: "rate_schedule_items",
    recordId: newItem.id,
    newValue: { scheduleId: schedule.id, itemKey: newItem.itemKey, label: newItem.label },
  });
  const detail = await loadScheduleDetail(schedule.id);
  res.status(201).json(detail);
});

router.post("/rate-schedules/:id/items/reorder", requireAdmin, async (req, res) => {
  const params = ReorderRateScheduleItemsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(ReorderRateScheduleItemsBody, req.body, res);
  if (!body) return;
  const items = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, params.data.id));
  if (!items.length) {
    res.status(404).json({ error: "Rate schedule not found or has no items" });
    return;
  }
  const owned = new Set(items.map((i) => i.id));
  let order = 1;
  for (const id of body.itemIds) {
    if (!owned.has(id)) continue;
    await db
      .update(rateScheduleItemsTable)
      .set({ sortOrder: order++ })
      .where(eq(rateScheduleItemsTable.id, id));
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "rate_schedule_items",
    recordId: params.data.id,
    newValue: { reordered: body.itemIds },
  });
  const detail = await loadScheduleDetail(params.data.id);
  res.json(detail);
});

router.patch("/rate-schedule-items/:id", requireAdmin, async (req, res) => {
  const params = UpdateRateScheduleItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateScheduleItemBody, req.body, res);
  if (!body) return;
  const [item] = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.id, params.data.id))
    .limit(1);
  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const siblings = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, item.scheduleId));
  const update: Record<string, unknown> = {};
  for (const k of ["label", "section", "unit", "minNote", "sortOrder", "escalator"] as const) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  // Derivation can be (re)set or cleared. Cleared = passing null for the base.
  const nextFromKey =
    body.derivedFromKey !== undefined ? body.derivedFromKey : item.derivedFromKey;
  const nextOp = body.derivedOp !== undefined ? body.derivedOp : item.derivedOp;
  const nextFactor =
    body.derivedFactor !== undefined ? body.derivedFactor : item.derivedFactor;
  if (
    body.derivedFromKey !== undefined ||
    body.derivedOp !== undefined ||
    body.derivedFactor !== undefined
  ) {
    if (nextFromKey) {
      if (nextFromKey === item.itemKey) {
        res.status(400).json({ error: "An item cannot derive from itself." });
        return;
      }
      if (!siblings.some((s) => s.itemKey === nextFromKey)) {
        res.status(400).json({ error: `Derived item references unknown base "${nextFromKey}".` });
        return;
      }
      if (nextFactor == null || !Number.isFinite(nextFactor) || nextFactor === 0) {
        res.status(400).json({ error: "A derived item needs a non-zero factor." });
        return;
      }
    }
    update.derivedFromKey = nextFromKey ?? null;
    update.derivedOp = nextFromKey ? nextOp ?? "multiply" : null;
    update.derivedFactor = nextFromKey ? nextFactor : null;
    update.derivedRule = buildDerivedRule(
      item.itemKey,
      nextFromKey,
      nextFromKey ? nextOp ?? "multiply" : null,
      nextFromKey ? nextFactor : null,
    );
  }
  const [row] = await db
    .update(rateScheduleItemsTable)
    .set(update)
    .where(eq(rateScheduleItemsTable.id, item.id))
    .returning();
  await recomputeDerivedForSchedule(item.scheduleId);
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "rate_schedule_items",
    recordId: row.id,
    newValue: { itemKey: row.itemKey, label: row.label, derivedRule: row.derivedRule },
  });
  const detail = await loadScheduleDetail(item.scheduleId);
  res.json(detail);
});

router.delete("/rate-schedule-items/:id", requireAdmin, async (req, res) => {
  const params = DeleteRateScheduleItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [item] = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.id, params.data.id))
    .limit(1);
  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const siblings = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.scheduleId, item.scheduleId));
  const dependents = siblings.filter((s) => s.derivedFromKey === item.itemKey);
  if (dependents.length > 0) {
    res.status(409).json({
      error: `Can't remove "${item.label}" because ${dependents
        .map((d) => `"${d.label}"`)
        .join(", ")} derive${dependents.length === 1 ? "s" : ""} from it. Remove those first.`,
    });
    return;
  }
  await db
    .delete(rateScheduleValuesTable)
    .where(eq(rateScheduleValuesTable.scheduleItemId, item.id));
  await db.delete(rateScheduleItemsTable).where(eq(rateScheduleItemsTable.id, item.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "rate_schedule_items",
    recordId: item.id,
    previousValue: { scheduleId: item.scheduleId, itemKey: item.itemKey, label: item.label },
  });
  const detail = await loadScheduleDetail(item.scheduleId);
  res.json(detail);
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

router.post("/rate-schedules/:id/extend-year", requireAdmin, async (req, res) => {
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
router.patch("/rate-schedule-values/:id", requireAdmin, async (req, res) => {
  const params = UpdateRateScheduleValueParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateRateScheduleValueBody, req.body, res);
  if (!body) return;
  // A derived cell is computed from its base — editing it directly is rejected.
  const [targetValue] = await db
    .select()
    .from(rateScheduleValuesTable)
    .where(eq(rateScheduleValuesTable.id, params.data.id))
    .limit(1);
  if (!targetValue) {
    res.status(404).json({ error: "Value not found" });
    return;
  }
  const [owningItem] = await db
    .select()
    .from(rateScheduleItemsTable)
    .where(eq(rateScheduleItemsTable.id, targetValue.scheduleItemId))
    .limit(1);
  if (owningItem?.derivedFromKey) {
    res.status(400).json({
      error: "This row is calculated automatically and can't be edited directly.",
    });
    return;
  }
  const [row] = await db
    .update(rateScheduleValuesTable)
    .set({ rate: body.rate })
    .where(eq(rateScheduleValuesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Value not found" });
    return;
  }
  // Recompute every derived row that depends on this item, generically, from
  // the item's derivation metadata (no hardcoded item keys).
  if (owningItem) await recomputeDerivedForSchedule(owningItem.scheduleId);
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
  if (body.costBasisAsOf !== undefined) update.costBasisAsOf = body.costBasisAsOf;
  if (body.basisNote !== undefined) update.basisNote = body.basisNote;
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

router.delete("/margin-tiers/:id", requireAdmin, async (req, res) => {
  const params = DeleteMarginTierParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [tier] = await db
    .select()
    .from(marginTiersTable)
    .where(eq(marginTiersTable.id, params.data.id))
    .limit(1);
  if (!tier) {
    res.status(404).json({ error: "Margin tier not found" });
    return;
  }
  if (tier.isDefault) {
    res.status(409).json({
      error: "Can't delete the default margin tier. Set another tier as the default first.",
    });
    return;
  }
  const [usage] = await db
    .select({ value: count() })
    .from(quotesTable)
    .where(eq(quotesTable.marginTierId, tier.id));
  const quoteCount = usage?.value ?? 0;
  if (quoteCount > 0) {
    res.status(409).json({
      error: `Can't delete this margin tier because ${quoteCount} quote${quoteCount === 1 ? "" : "s"} reference it.`,
    });
    return;
  }
  await db.delete(marginTiersTable).where(eq(marginTiersTable.id, tier.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "margin_tiers",
    recordId: tier.id,
    previousValue: mapMarginTier(tier),
  });
  res.json({ ok: true });
});

export default router;
