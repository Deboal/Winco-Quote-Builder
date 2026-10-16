import { Router, type IRouter } from "express";
import { generateDailyLines } from "../lib/dailyPricing";
import { generateLargeProjectExtras, validateLargeProjectExtras } from "../lib/largeProjectExtras";
import { eq, and, desc, sql } from "drizzle-orm";
import {
  db,
  quotesTable,
  quoteLineItemsTable,
  quoteAircraftTable,
  quoteLinemanDetailTable,
  quoteDocumentsTable,
  rateSchedulesTable,
  rateSetsTable,
  aircraftTable,
  marginTiersTable,
  localsTable,
  pricingConfigTable,
} from "@workspace/db";
import {
  CreateQuoteBody,
  GetQuoteParams,
  UpdateQuoteBody,
  UpdateQuoteParams,
  DeleteQuoteParams,
  GenerateQuoteLineItemsParams,
  AddQuoteLineItemBody,
  AddQuoteLineItemParams,
  UpdateQuoteLineItemBody,
  UpdateQuoteLineItemParams,
  ArrangeQuoteLineItemsParams,
  ArrangeQuoteLineItemsBody,
  DeleteQuoteLineItemParams,
  AddQuoteLinemanBody,
  AddQuoteLinemanParams,
  DeleteQuoteLinemanParams,
  AddQuoteAircraftBody,
  AddQuoteAircraftParams,
  UpdateQuoteAircraftBody,
  UpdateQuoteAircraftParams,
  DeleteQuoteAircraftParams,
  GetQuotePreviewParams,
  ProduceQuoteDocumentsParams,
  DuplicateQuoteParams,
} from "@workspace/api-zod";
import { requireAuth, requireEditor } from "../lib/auth";
import { parseBody } from "../lib/validate";
import { writeAudit } from "../lib/audit";
import { mapQuote, mapLineItem } from "../lib/serializers";
import { buildQuoteEnvelope } from "../lib/quoteEnvelope";
import { buildQuotePreview } from "../lib/quotePreview";
import {
  generateStandardLines,
  generateLargeProjectLines,
  generateExclusiveUseLines,
  RateResolutionError,
  computeLineman,
  deriveSchedule,
  splitWeeksByYear,
  findYearsMissingRates,
  resolveAircraftSpecs,
  buildDefaultAircraftSpec,
  DEFAULT_AVG_HOURS,
} from "../lib/pricing";
import { coerceOt } from "./lineman";
import { round2 } from "../lib/money";
import { generatePdf, generateExcel } from "../lib/documents";
import { ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

// ---- List / create ----
router.get("/quotes", requireAuth, async (_req, res) => {
  const rows = await db.select().from(quotesTable).orderBy(desc(quotesTable.updatedAt));
  res.json(rows.map(mapQuote));
});

async function dailyValidation(q: { dailyQuote?: boolean; pricingPath?: string; useDailyRate?: boolean; rateSetId?: number | null; linemanCount?: number; crewSize?: number; truckCount?: number; startDate?: string | null; endDate?: string | null; numYears?: number; mobTruckMiles?: number | null; mobPerDiemDays?: number | null; mobLinemanHours?: number | null }, quoteId?: number): Promise<string | null> {
  if (!q.dailyQuote) return null;
  if ([q.linemanCount, q.crewSize, q.truckCount, q.mobTruckMiles, q.mobPerDiemDays, q.mobLinemanHours].some(n => n != null && n < 0)) return "Daily quote quantities cannot be negative.";
  if (q.numYears != null && q.numYears < 1) return "Daily quotes require at least one year.";
  if (q.startDate && q.endDate && (!(Date.parse(q.endDate) >= Date.parse(q.startDate)))) return "Daily quote end date must be on or after the start date.";
  if ((q.pricingPath ?? "standard") !== "standard" || q.useDailyRate) return "Daily quotes require standard schedule pricing and cannot use legacy daily aircraft pricing.";
  if (q.rateSetId != null) {
    const [set] = await db.select().from(rateSetsTable).where(eq(rateSetsTable.id, q.rateSetId));
    if (!set || set.method !== "schedule" || set.pricingPath !== "standard") return "Daily quotes require a standard schedule-backed rate set.";
  }
  if (quoteId) {
    const crew = await db.select().from(quoteLinemanDetailTable).where(eq(quoteLinemanDetailTable.quoteId, quoteId)).limit(1);
    if (crew.length) return "Remove the saved union crew before enabling daily pricing.";
  }
  return null;
}

router.post("/quotes", requireEditor, async (req, res) => {
  const body = parseBody(CreateQuoteBody, req.body, res);
  if (!body) return;
  const extrasError = validateLargeProjectExtras(body.largeProjectExtras);
  if (extrasError) { res.status(400).json({ error: extrasError }); return; }
  const dailyError = await dailyValidation(body);
  if (dailyError) { res.status(400).json({ error: dailyError }); return; }
  // Prefer dates: derive startYear / numYears / weeks from them, falling back to
  // any explicitly provided legacy fields.
  const derived = deriveSchedule(body.startDate, body.endDate);
  const startYear =
    derived.startYear ?? body.startYear ?? new Date().getFullYear();
  const numYears = derived.numYears ?? body.numYears ?? 1;
  const weeksOnProject = derived.weeks ?? body.weeksOnProject ?? null;
  const workProcedureText = body.workProcedure?.trim() || "the project";
  const defaultEstimateDetails = [
    "Customer is responsible for selecting and seeking necessary approval for all landing zones for use by the helicopter and required aviation crew.",
    "Customer is also responsible for ensuring that the landing zone is free of dirt and debris that could cause damage to aviation equipment.",
    `Winco to provide one helicopter, pilot, mechanic, linemen if requested, and necessary support vehicles to support ${workProcedureText}.`,
  ];
  const [inserted] = await db
    .insert(quotesTable)
    .values({
      quoteNumber: "PENDING",
      customer: body.customer,
      contactName: body.contactName ?? null,
      contactEmail: body.contactEmail ?? null,
      contactPhone: body.contactPhone ?? null,
      project: body.project,
      owner: body.owner ?? null,
      aircraftRequested: body.aircraftRequested ?? null,
      dateRange: body.dateRange ?? null,
      duration: body.duration ?? null,
      startDate: body.startDate ?? null,
      endDate: body.endDate ?? null,
      workProcedure: body.workProcedure ?? null,
      issuedBy: body.issuedBy ?? req.currentUser?.name ?? null,
      wincoContactEmail: body.wincoContactEmail ?? null,
      wincoContactPhone: body.wincoContactPhone ?? "503.678.6060",
      dateIssued: body.dateIssued ?? null,
      startYear,
      numYears,
      pricingPath: body.pricingPath,
      euWeeklyRate: body.euWeeklyRate ?? null,
      euHourlyRate: body.euHourlyRate ?? null,
      quoteType: body.quoteType ?? "project_total",
      // Exclusive-use quotes are rate-only and never use rate sets — a
      // lingering set would silently re-route generation to another engine.
      rateSetId:
        body.pricingPath === "exclusive_use" ? null : (body.rateSetId ?? null),
      rateScheduleId: body.rateScheduleId ?? null,
      marginTierId: body.marginTierId ?? null,
      weeksOnProject,
      crewSize: body.crewSize ?? 6,
      linemanCount: body.linemanCount ?? 4,
      truckCount: body.truckCount ?? 3,
      mobTruckMiles: body.mobTruckMiles ?? null,
      mobPerDiemDays: body.mobPerDiemDays ?? null,
      mobLinemanHours: body.mobLinemanHours ?? null,
      daysPerWeek: body.daysPerWeek ?? 6,
      useDailyRate: body.useDailyRate ?? false,
      dailyQuote: body.dailyQuote ?? false,
      billableDays: body.billableDays ?? 1,
      trailerCount: body.trailerCount ?? 1,
      largeProjectExtras: body.largeProjectExtras ?? null,
      pageBreaks: body.pageBreaks ?? [],
      hoursPerDay: body.hoursPerDay ?? null,
      // Project-total quotes carry a subtotal/grand total; weekly-indicative
      // quotes show only the per-week section totals. Exclusive-use quotes are
      // rate-only and never show a project total.
      showProjectTotal:
        body.pricingPath !== "exclusive_use" &&
        (body.quoteType ?? "project_total") === "project_total",
      // Lineman-only quotes keep ground support + lineman but carry no aircraft.
      excludeAircraft: body.excludeAircraft ?? false,
      status: "draft",
      estimateDetails: defaultEstimateDetails,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();
  const quoteNumber = `WQ-${inserted.startYear}-${String(inserted.id).padStart(4, "0")}`;
  const [row] = await db
    .update(quotesTable)
    .set({ quoteNumber })
    .where(eq(quotesTable.id, inserted.id))
    .returning();
  // Seed one default aircraft so the quote is immediately priceable — unless
  // this is a lineman-only quote, which intentionally carries no aircraft.
  if (!row.excludeAircraft) {
    const defaultSpec = await buildDefaultAircraftSpec(row);
    await db.insert(quoteAircraftTable).values({
      quoteId: row.id,
      aircraftId: defaultSpec.aircraftId,
      aircraftName: defaultSpec.aircraftName,
      weeksOnProject: defaultSpec.weeksOnProject,
      avgHoursPerWeek: defaultSpec.avgHoursPerWeek,
      sortOrder: 0,
    });
  }
  await writeAudit(req, {
    action: "INSERT",
    tableName: "quotes",
    recordId: row.id,
    newValue: mapQuote(row),
  });
  const envelope = await buildQuoteEnvelope(row.id);
  res.status(201).json(envelope);
});

// ---- Distinct customers from past quotes (must be before /quotes/:id) ----
router.get("/quotes/customers", requireAuth, async (_req, res) => {
  const rows = await db
    .select({
      customer: quotesTable.customer,
      contactName: quotesTable.contactName,
      contactEmail: quotesTable.contactEmail,
      contactPhone: quotesTable.contactPhone,
      updatedAt: quotesTable.updatedAt,
    })
    .from(quotesTable)
    .orderBy(desc(quotesTable.updatedAt));
  // De-duplicate distinct (customer, contactName, contactEmail, contactPhone) tuples
  // while preserving most-recent-first ordering across the full set.
  const seen = new Set<string>();
  const distinct: Array<{
    customer: string;
    contactName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
  }> = [];
  for (const row of rows) {
    const key = JSON.stringify([row.customer, row.contactName, row.contactEmail, row.contactPhone]);
    if (!seen.has(key)) {
      seen.add(key);
      distinct.push({
        customer: row.customer,
        contactName: row.contactName,
        contactEmail: row.contactEmail,
        contactPhone: row.contactPhone,
      });
    }
  }
  res.json(distinct);
});

// ---- Get / update / delete ----
router.get("/quotes/:id", requireAuth, async (req, res) => {
  const params = GetQuoteParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const envelope = await buildQuoteEnvelope(params.data.id);
  if (!envelope) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  res.json(envelope);
});

router.patch("/quotes/:id", requireEditor, async (req, res) => {
  const params = UpdateQuoteParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateQuoteBody, req.body, res);
  if (!body) return;
  const extrasError = validateLargeProjectExtras(body.largeProjectExtras);
  if (extrasError) { res.status(400).json({ error: extrasError }); return; }
  const [prev] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  const update: Record<string, unknown> = { updatedAt: new Date() };
  const dailyError = await dailyValidation({ ...prev, ...body }, prev.id);
  if (dailyError) { res.status(400).json({ error: dailyError }); return; }
  for (const k of [
    "customer",
    "contactName",
    "contactEmail",
    "contactPhone",
    "project",
    "owner",
    "aircraftRequested",
    "dateRange",
    "duration",
    "startDate",
    "endDate",
    "workProcedure",
    "issuedBy",
    "wincoContactEmail",
    "wincoContactPhone",
    "dateIssued",
    "startYear",
    "numYears",
    "pricingPath",
    "euWeeklyRate",
    "euHourlyRate",
    "quoteType",
    "rateSetId",
    "rateScheduleId",
    "marginTierId",
    "weeksOnProject",
    "crewSize",
    "linemanCount",
    "truckCount",
    "mobTruckMiles",
    "mobPerDiemDays",
    "mobLinemanHours",
    "daysPerWeek",
    "useDailyRate",
    "dailyQuote",
    "billableDays",
    "trailerCount",
    "largeProjectExtras",
    "pageBreaks",
    "hoursPerDay",
    "excludeAircraft",
    "status",
    "rateVersionNote",
    "customerLogoPath",
    "estimateDetails",
    "termsThreshold",
    "termsOverride",
    "signatoryName",
    "signatoryTitle",
    "signatoryEntity",
    "signatoryLabel",
    "signatory2Name",
    "signatory2Title",
    "signatory2Entity",
    "signatory2Label",
  ] as const) {
    if (body[k] !== undefined) update[k] = body[k];
  }
  // When either date changes, re-derive startYear / numYears / weeks from the
  // resulting date pair (overriding any directly-supplied legacy values). An
  // explicit null means the field is being CLEARED (switching to weeks+years
  // mode), so it must not fall back to the previous date — otherwise deriving
  // from the stale dates would clobber the startYear / numYears the caller just
  // supplied. When the resulting pair is incomplete (no derivable schedule), we
  // leave any explicitly-provided startYear / numYears / weeksOnProject in place.
  if (body.startDate !== undefined || body.endDate !== undefined) {
    const newStart =
      body.startDate !== undefined ? body.startDate : prev.startDate;
    const newEnd = body.endDate !== undefined ? body.endDate : prev.endDate;
    const d = deriveSchedule(newStart, newEnd);
    if (d.startYear !== undefined) update.startYear = d.startYear;
    if (d.numYears !== undefined) update.numYears = d.numYears;
    if (d.weeks !== undefined) update.weeksOnProject = d.weeks;
  }
  // Quote type is the SOLE source of truth for whether a project total / grand
  // total is shown: project_total carries it, weekly_indicative shows only
  // per-week totals. showProjectTotal is always derived, never set directly, and
  // is recomputed on every patch so schedule edits can't flip it back.
  const effectiveQuoteType = body.quoteType ?? prev.quoteType;
  // Exclusive-use quotes are rate-only: no subtotal or project total ever.
  // They also never use rate sets — clear any lingering set so generation
  // can't be silently re-routed to another pricing engine while totals stay
  // hidden (and vice versa keep showProjectTotal aligned with what actually
  // generates).
  const effectivePricingPath = body.pricingPath ?? prev.pricingPath;
  if (effectivePricingPath === "exclusive_use") {
    update.rateSetId = null;
  }
  update.showProjectTotal =
    effectivePricingPath !== "exclusive_use" &&
    effectiveQuoteType === "project_total";
  // Bump the pricing-inputs marker only when a field that affects generated
  // line items changes, so the preview-staleness indicator ignores cosmetic
  // edits (customer, contact, signatory, terms, etc.).
  const PRICING_INPUT_FIELDS = [
    "startDate",
    "endDate",
    "startYear",
    "numYears",
    "pricingPath",
    "euWeeklyRate",
    "euHourlyRate",
    "rateSetId",
    "rateScheduleId",
    "marginTierId",
    "weeksOnProject",
    "crewSize",
    "linemanCount",
    "truckCount",
    "mobTruckMiles",
    "mobPerDiemDays",
    "mobLinemanHours",
    "daysPerWeek",
    "useDailyRate",
    "dailyQuote",
    "billableDays",
    "trailerCount",
    "largeProjectExtras",
    "excludeAircraft",
  ] as const;
  if (PRICING_INPUT_FIELDS.some((k) => body[k] !== undefined)) {
    update.pricingInputsUpdatedAt = new Date();
  }
  await db.update(quotesTable).set(update).where(eq(quotesTable.id, params.data.id));
  // Keep the quote_aircraft rows consistent with the lineman-only toggle: when
  // it is turned on, drop all aircraft (lineman-only carries none); when turned
  // off and the quote has no aircraft, re-seed one default so it can price again.
  if (body.excludeAircraft !== undefined && body.excludeAircraft !== prev.excludeAircraft) {
    if (body.excludeAircraft) {
      await db
        .delete(quoteAircraftTable)
        .where(eq(quoteAircraftTable.quoteId, params.data.id));
    } else {
      const existingAircraft = await db
        .select()
        .from(quoteAircraftTable)
        .where(eq(quoteAircraftTable.quoteId, params.data.id))
        .limit(1);
      if (existingAircraft.length === 0) {
        const [current] = await db
          .select()
          .from(quotesTable)
          .where(eq(quotesTable.id, params.data.id))
          .limit(1);
        const defaultSpec = await buildDefaultAircraftSpec(current);
        await db.insert(quoteAircraftTable).values({
          quoteId: params.data.id,
          aircraftId: defaultSpec.aircraftId,
          aircraftName: defaultSpec.aircraftName,
          weeksOnProject: defaultSpec.weeksOnProject,
          avgHoursPerWeek: defaultSpec.avgHoursPerWeek,
          sortOrder: 0,
        });
      }
    }
  }
  const [updated] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quotes",
    recordId: params.data.id,
    previousValue: mapQuote(prev),
    newValue: updated ? mapQuote(updated) : undefined,
  });
  const envelope = await buildQuoteEnvelope(params.data.id);
  res.json(envelope);
});

router.delete("/quotes/:id", requireEditor, async (req, res) => {
  const params = DeleteQuoteParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  await db
    .delete(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quoteId, params.data.id));
  await db
    .delete(quoteLinemanDetailTable)
    .where(eq(quoteLinemanDetailTable.quoteId, params.data.id));
  await db
    .delete(quoteDocumentsTable)
    .where(eq(quoteDocumentsTable.quoteId, params.data.id));
  await db.delete(quotesTable).where(eq(quotesTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "quotes",
    recordId: params.data.id,
  });
  res.json({ ok: true });
});

// ---- Generate line items ----
router.post("/quotes/:id/generate-line-items", requireEditor, async (req, res) => {
  const params = GenerateQuoteLineItemsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [quote] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  if (!quote) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }

  const dailyError = await dailyValidation(quote, quote.id);
  if (dailyError) { res.status(400).json({ error: dailyError }); return; }
  // Remove previously auto-generated mob/weekly/exclusive-use lines (keep
  // custom + lineman).
  const existing = await db
    .select()
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quoteId, quote.id));

  // Load this quote's aircraft (synthesizing a default for legacy quotes).
  const specs = await resolveAircraftSpecs(quote);

  // Split the project weeks across each calendar year so multi-year quotes carry
  // only that year's weeks on each line instead of the full project duration.
  const totalWeeks =
    quote.weeksOnProject && quote.weeksOnProject > 0 ? quote.weeksOnProject : 1;
  const yearWeeks = splitWeeksByYear(
    quote.startDate,
    quote.endDate,
    quote.startYear,
    quote.numYears,
    totalWeeks,
  );

  // A selected rate set is the new unifying pricing source and overrides the
  // legacy pricingPath/scheduleId fields: a "schedule" set drives the standard
  // generator against its linked rate schedule; an "escalator" set drives the
  // Large Project generator. Quotes without a rate set fall back to the legacy
  // pricingPath/rateScheduleId/marginTier so existing quotes price identically.
  let pricingPath = quote.pricingPath;
  let derivedScheduleId = quote.rateScheduleId;
  // When an explicit schedule-backed rate set is selected, rate lookups must be
  // exact: a missing year/item rate is a configuration error to surface, not a
  // silent $0. The legacy default path keeps the soft behavior (golden suite).
  let strictSchedule = false;
  // When an explicit escalator rate set is selected it becomes the authoritative
  // source of the Large Project escalation parameters (its base year + annual
  // rate), so admin edits to the set actually change generated pricing.
  let escalatorOverride:
    | { name: string; baseYear: number; annualRate: number }
    | undefined;
  // Exclusive use never resolves through rate sets (defensive: legacy rows
  // could still carry one); its engine is selected purely by pricingPath.
  if (quote.rateSetId != null && quote.pricingPath !== "exclusive_use") {
    const [set] = await db
      .select()
      .from(rateSetsTable)
      .where(eq(rateSetsTable.id, quote.rateSetId))
      .limit(1);
    if (!set) {
      res.status(400).json({ error: "Selected rate set no longer exists" });
      return;
    }
    if (!set.active) {
      res.status(400).json({ error: `Rate set "${set.name}" is inactive` });
      return;
    }
    pricingPath = set.pricingPath;
    if (set.method === "schedule") {
      derivedScheduleId = set.scheduleId ?? derivedScheduleId;
      strictSchedule = true;
    } else if (set.method === "escalator") {
      if (set.baseYear == null || set.annualRate == null) {
        res.status(400).json({
          error: `Escalator rate set "${set.name}" needs a base year and annual rate before it can price a quote.`,
        });
        return;
      }
      escalatorOverride = {
        name: set.name,
        baseYear: set.baseYear,
        annualRate: set.annualRate,
      };
    }
  }

  let lines = [] as Awaited<ReturnType<typeof generateStandardLines>>;
  const warnings: string[] = [];
  if (pricingPath === "standard") {
    let scheduleId = derivedScheduleId;
    if (!scheduleId) {
      const [def] = await db
        .select()
        .from(rateSchedulesTable)
        .where(eq(rateSchedulesTable.isDefault, true))
        .limit(1);
      scheduleId = def?.id ?? null;
    }
    if (!scheduleId) {
      res.status(400).json({ error: "No rate schedule available" });
      return;
    }
    try {
      lines = quote.dailyQuote ? await generateDailyLines(scheduleId, quote, specs) : await generateStandardLines(
        scheduleId,
        quote.startYear,
        quote.numYears,
        specs,
        yearWeeks,
        totalWeeks,
        quote.crewSize,
        quote.linemanCount,
        quote.truckCount,
        {
          truckMiles: quote.mobTruckMiles ?? undefined,
          perDiemDays: quote.mobPerDiemDays ?? undefined,
          linemanHours: quote.mobLinemanHours ?? undefined,
        },
        strictSchedule,
        quote.daysPerWeek,
        quote.useDailyRate,
      );
    } catch (err) {
      if (err instanceof RateResolutionError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
    // Warn (don't silently zero) when a covered year has no rates in the
    // schedule. The strict path already throws above, so this only fires on the
    // soft/legacy path; if generation succeeded there, the start year plus any
    // year carrying weeks should resolve — a missing one means a $0-priced year.
    const coveredYears: number[] = [];
    for (let y = 0; y < Math.max(1, quote.numYears); y++) {
      const yr = quote.startYear + y;
      const w = Math.max(0, yearWeeks.get(yr) ?? 0);
      if (yr === quote.startYear || w > 0) coveredYears.push(yr);
    }
    const missingYears = await findYearsMissingRates(scheduleId, coveredYears);
    if (missingYears.length) {
      const label = missingYears.join(", ");
      warnings.push(
        `The selected rate schedule has no rates entered for ${label}. ${
          missingYears.length === 1 ? "That year is" : "Those years are"
        } priced at $0 — add ${
          missingYears.length === 1 ? "that year's" : "those years'"
        } rates in the Rates console, then auto-generate again.`,
      );
    }
  } else if (pricingPath === "exclusive_use") {
    // Rate-only pricing: two aircraft rate lines defaulted from the Large
    // Project pricing basis (aircraft + margin tier), each overridable on the
    // quote. Rate sets and schedules are ignored on this path.
    let marginTierId = quote.marginTierId;
    if (marginTierId == null) {
      const [def] = await db
        .select()
        .from(marginTiersTable)
        .where(eq(marginTiersTable.isDefault, true))
        .limit(1);
      marginTierId = def?.id ?? null;
    }
    const result = await generateExclusiveUseLines(
      specs,
      marginTierId,
      quote.startYear,
      { weeklyRate: quote.euWeeklyRate, hourlyRate: quote.euHourlyRate },
    );
    lines = result.lines;
    warnings.push(...result.warnings);
  } else {
    let marginTierId = quote.marginTierId;
    if (marginTierId == null) {
      const [def] = await db
        .select()
        .from(marginTiersTable)
        .where(eq(marginTiersTable.isDefault, true))
        .limit(1);
      marginTierId = def?.id ?? null;
    }
    const result = await generateLargeProjectLines(
      specs,
      marginTierId,
      quote.startYear,
      quote.numYears,
      yearWeeks,
      totalWeeks,
      escalatorOverride,
    );
    lines = result.lines;
    warnings.push(...result.warnings);
    try {
      lines.push(...await generateLargeProjectExtras(quote.largeProjectExtras, yearWeeks));
    } catch (err) {
      if (err instanceof RateResolutionError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  }

  if (lines.length === 0 && warnings.length === 0) {
    warnings.push(
      "Auto-generate produced no line items. Review this quote's pricing setup and aircraft.",
    );
  }

  // Resolve every rate successfully before replacing any saved lines.
  await db.transaction(async (tx) => {
  for (const li of existing) {
    if (!li.isCustom && ["mobdemob", "weekly", "eu_rate"].includes(li.section)) {
      await tx.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.id, li.id));
    }
  }
  if (lines.length) {
    await tx.insert(quoteLineItemsTable).values(
      lines.map((l) => ({
        quoteId: quote.id,
        year: l.year,
        section: l.section,
        label: l.label,
        timeDistance: l.timeDistance,
        units: l.units,
        rate: l.rate,
        extension: l.extension,
        sourceNote: l.sourceNote,
        sortOrder: l.sortOrder,
        weeksApplied: l.weeksApplied,
        weeks: l.weeks,
        isCustom: false,
        unit: l.unit ?? null,
        noun: l.noun ?? null,
      })),
    );
  }
  const generatedAt = new Date();
  await tx
    .update(quotesTable)
    .set({ updatedAt: generatedAt, lineItemsGeneratedAt: generatedAt })
    .where(eq(quotesTable.id, quote.id));
  });
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quote_line_items",
    recordId: quote.id,
    newValue: {
      generated: lines.length,
      path: pricingPath,
      rateSetId: quote.rateSetId ?? null,
    },
  });
  const envelope = await buildQuoteEnvelope(quote.id);
  res.json({ ...envelope, warnings });
});

// ---- Custom line items ----
router.post("/quotes/:id/line-items", requireEditor, async (req, res) => {
  const params = AddQuoteLineItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(AddQuoteLineItemBody, req.body, res);
  if (!body) return;
  const td = body.timeDistance ?? 1;
  const extension = round2(td * body.units * body.rate);
  const [maxRow] = await db
    .select({ sortOrder: quoteLineItemsTable.sortOrder })
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, params.data.id),
        eq(quoteLineItemsTable.year, body.year),
        eq(quoteLineItemsTable.section, body.section),
      ),
    )
    .orderBy(desc(quoteLineItemsTable.sortOrder))
    .limit(1);
  const [row] = await db
    .insert(quoteLineItemsTable)
    .values({
      quoteId: params.data.id,
      year: body.year,
      section: body.section,
      label: body.label,
      timeDistance: td,
      units: body.units,
      rate: body.rate,
      extension,
      sourceNote: body.sourceNote ?? "Custom line item",
      sortOrder: (maxRow?.sortOrder ?? 0) + 1,
      isCustom: true,
      unit: body.unit ?? null,
      noun: body.noun ?? null,
    })
    .returning();
  await writeAudit(req, {
    action: "INSERT",
    tableName: "quote_line_items",
    recordId: row.id,
    newValue: mapLineItem(row),
  });
  res.status(201).json(mapLineItem(row));
});

// Reorder line items within a single year (drag-and-drop). The body lists the
// line-item ids in their new display order; we rewrite sortOrder to match.
router.patch("/quotes/:id/line-items/reorder", requireEditor, async (req, res) => {
  const params = ArrangeQuoteLineItemsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(ArrangeQuoteLineItemsBody, req.body, res);
  if (!body) return;
  const existing = await db
    .select({ id: quoteLineItemsTable.id })
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, params.data.id),
        eq(quoteLineItemsTable.year, body.year),
      ),
    );
  const validIds = new Set(existing.map((r) => r.id));
  const uniqueIds = new Set(body.orderedIds);
  const allValid = body.orderedIds.every((id) => validIds.has(id));
  if (
    !allValid ||
    uniqueIds.size !== body.orderedIds.length ||
    uniqueIds.size !== validIds.size
  ) {
    res.status(400).json({ error: "orderedIds must list every line item for the year exactly once" });
    return;
  }
  const ordered = body.orderedIds;
  await db.transaction(async (tx) => {
    for (let i = 0; i < ordered.length; i++) {
      await tx
        .update(quoteLineItemsTable)
        .set({ sortOrder: i })
        .where(eq(quoteLineItemsTable.id, ordered[i]));
    }
  });
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quote_line_items",
    recordId: params.data.id,
    newValue: { year: body.year, orderedIds: ordered },
  });
  const envelope = await buildQuoteEnvelope(params.data.id);
  res.json(envelope);
});

router.patch("/quote-line-items/:id", requireEditor, async (req, res) => {
  const params = UpdateQuoteLineItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateQuoteLineItemBody, req.body, res);
  if (!body) return;
  const [prev] = await db
    .select()
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Line item not found" });
    return;
  }
  const td = body.timeDistance ?? prev.timeDistance;
  const units = body.units ?? prev.units;
  const rate = body.rate ?? prev.rate;
  const update: Record<string, unknown> = {
    timeDistance: td,
    units,
    rate,
    extension: round2(td * units * rate),
  };
  if (body.label !== undefined) update.label = body.label;
  if (body.weeks !== undefined) update.weeks = body.weeks > 0 ? body.weeks : 1;
  if (body.sourceNote !== undefined) update.sourceNote = body.sourceNote;
  if (body.unit !== undefined) update.unit = body.unit;
  if (body.noun !== undefined) update.noun = body.noun;
  const [row] = await db
    .update(quoteLineItemsTable)
    .set(update)
    .where(eq(quoteLineItemsTable.id, params.data.id))
    .returning();
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quote_line_items",
    recordId: row.id,
    newValue: mapLineItem(row),
  });
  res.json(mapLineItem(row));
});

router.delete("/quote-line-items/:id", requireEditor, async (req, res) => {
  const params = DeleteQuoteLineItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "quote_line_items",
    recordId: params.data.id,
  });
  res.json({ ok: true });
});

// ---- Quote aircraft ----
router.post("/quotes/:id/aircraft", requireEditor, async (req, res) => {
  const params = AddQuoteAircraftParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(AddQuoteAircraftBody, req.body, res);
  if (!body) return;
  const [quote] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  if (!quote) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  if (quote.excludeAircraft) {
    res.status(400).json({
      error: "This is a lineman-only quote. Turn off the no-aircraft option before adding aircraft.",
    });
    return;
  }
  const [maxRow] = await db
    .select({ sortOrder: quoteAircraftTable.sortOrder })
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.quoteId, params.data.id))
    .orderBy(desc(quoteAircraftTable.sortOrder))
    .limit(1);
  const [row] = await db
    .insert(quoteAircraftTable)
    .values({
      quoteId: params.data.id,
      aircraftId: body.aircraftId ?? null,
      aircraftName: body.aircraftName,
      weeksOnProject: body.weeksOnProject,
      avgHoursPerWeek: body.avgHoursPerWeek ?? DEFAULT_AVG_HOURS,
      dailyFlightHours: body.dailyFlightHours ?? 0,
      dailyMobHours: body.dailyMobHours ?? 0,
      dailyDemobHours: body.dailyDemobHours ?? 0,
      sortOrder: (maxRow?.sortOrder ?? -1) + 1,
    })
    .returning();
  await db
    .update(quotesTable)
    .set({ pricingInputsUpdatedAt: new Date() })
    .where(eq(quotesTable.id, params.data.id));
  await writeAudit(req, {
    action: "INSERT",
    tableName: "quote_aircraft",
    recordId: row.id,
    newValue: { quoteId: params.data.id, aircraftName: row.aircraftName },
  });
  const envelope = await buildQuoteEnvelope(params.data.id);
  res.status(201).json(envelope);
});

router.patch("/quote-aircraft/:id", requireEditor, async (req, res) => {
  const params = UpdateQuoteAircraftParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(UpdateQuoteAircraftBody, req.body, res);
  if (!body) return;
  const [prev] = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Aircraft not found" });
    return;
  }
  const update: Record<string, unknown> = {};
  if (body.aircraftId !== undefined) update.aircraftId = body.aircraftId;
  if (body.aircraftName !== undefined) update.aircraftName = body.aircraftName;
  if (body.weeksOnProject !== undefined) update.weeksOnProject = body.weeksOnProject;
  if (body.avgHoursPerWeek !== undefined) update.avgHoursPerWeek = body.avgHoursPerWeek;
  if (body.dailyFlightHours !== undefined) update.dailyFlightHours = body.dailyFlightHours;
  if (body.dailyMobHours !== undefined) update.dailyMobHours = body.dailyMobHours;
  if (body.dailyDemobHours !== undefined) update.dailyDemobHours = body.dailyDemobHours;
  if (Object.keys(update).length) {
    await db
      .update(quoteAircraftTable)
      .set(update)
      .where(eq(quoteAircraftTable.id, params.data.id));
    await db
      .update(quotesTable)
      .set({ pricingInputsUpdatedAt: new Date() })
      .where(eq(quotesTable.id, prev.quoteId));
  }
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quote_aircraft",
    recordId: params.data.id,
    previousValue: { aircraftName: prev.aircraftName },
  });
  const envelope = await buildQuoteEnvelope(prev.quoteId);
  res.json(envelope);
});

router.delete("/quote-aircraft/:id", requireEditor, async (req, res) => {
  const params = DeleteQuoteAircraftParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [prev] = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.id, params.data.id))
    .limit(1);
  if (!prev) {
    res.status(404).json({ error: "Aircraft not found" });
    return;
  }
  await db.delete(quoteAircraftTable).where(eq(quoteAircraftTable.id, params.data.id));
  await db
    .update(quotesTable)
    .set({ pricingInputsUpdatedAt: new Date() })
    .where(eq(quotesTable.id, prev.quoteId));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "quote_aircraft",
    recordId: params.data.id,
  });
  const envelope = await buildQuoteEnvelope(prev.quoteId);
  res.json(envelope);
});

// ---- Lineman ----
router.post("/quotes/:id/lineman", requireEditor, async (req, res) => {
  const params = AddQuoteLinemanParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = parseBody(AddQuoteLinemanBody, req.body, res);
  if (!body) return;
  if (!body.crew || body.crew.length === 0) {
    res.status(400).json({ error: "At least one crew line is required" });
    return;
  }
  const margin = body.targetMargin ?? 0.25;
  const tooling = body.toolingPerHour ?? 0;
  const ot = coerceOt(body.otConfigOverride);

  const [local] = await db
    .select()
    .from(localsTable)
    .where(eq(localsTable.id, body.localId))
    .limit(1);
  const localName = local?.name ?? `Local ${body.localId}`;

  const [linemanQuote] = await db
    .select({
      dailyQuote: quotesTable.dailyQuote,
      startDate: quotesTable.startDate,
      endDate: quotesTable.endDate,
      startYear: quotesTable.startYear,
      numYears: quotesTable.numYears,
      weeksOnProject: quotesTable.weeksOnProject,
    })
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);

  if (linemanQuote?.dailyQuote) {
    res.status(400).json({ error: "Daily quotes use daily lineman wages; adding a weekly union crew is not supported." });
    return;
  }
  // Apply the crew to every project year, pulling each year's rates and weeks.
  const startYear = linemanQuote?.startYear ?? body.year;
  const numYears = Math.max(1, linemanQuote?.numYears ?? 1);
  const totalWeeks =
    linemanQuote?.weeksOnProject && linemanQuote.weeksOnProject > 0
      ? linemanQuote.weeksOnProject
      : 1;
  const yearWeeks = splitWeeksByYear(
    linemanQuote?.startDate,
    linemanQuote?.endDate,
    startYear,
    numYears,
    totalWeeks,
  );
  const projectYears: number[] = [];
  for (let i = 0; i < numYears; i++) projectYears.push(startYear + i);

  // Compute crew pricing once per project year so each year pulls that year's
  // union rates; flag any year without a populated rate year or with a
  // classification missing a wage for that year (instead of silently $0/wrong).
  const perYear = new Map<number, Awaited<ReturnType<typeof computeLineman>>>();
  const warnings: string[] = [];
  for (const yr of projectYears) {
    const c = await computeLineman(body.localId, body.crew, margin, tooling, ot, yr);
    perYear.set(yr, c);
    // Don't warn about rate coverage for trailing/empty calendar years (zero
    // weeks): they contribute no crew lines, so a warning would be noise.
    const yrWeeks = Math.max(0, yearWeeks.get(yr) ?? 0);
    if (yr !== startYear && yrWeeks <= 0) continue;
    if (!c.requestedYearMatched) {
      const used =
        c.rateYear != null
          ? `the ${c.rateYear} rate schedule`
          : "the local's legacy rates";
      warnings.push(
        `${localName} has no rate year populated for ${yr}; ${yr} crew pricing used ${used}.`,
      );
    }
    const zeroWage = c.lines.filter((l) => l.wage === 0).map((l) => l.label);
    if (zeroWage.length > 0) {
      warnings.push(
        `${localName} has no ${yr} wage for ${zeroWage.join(", ")}; those crew lines price at $0 for ${yr}.`,
      );
    }
  }
  // The first project year anchors the internal cost/margin detail rows; the
  // customer-facing line items below carry each year's own pricing + weeks.
  const anchor = perYear.get(startYear) ?? perYear.get(projectYears[0])!;

  const scheduleSnapshot = body.schedule
    ? {
        wdHrs: body.schedule.wdHrs ?? 10,
        wdDays: body.schedule.wdDays ?? 5,
        satHrs: body.schedule.satHrs ?? 0,
        sunHrs: body.schedule.sunHrs ?? 0,
        holHrs: body.schedule.holHrs ?? 0,
        weeks: body.schedule.weeks ?? 1,
      }
    : null;

  await db.transaction(async (tx) => {
    // Replace existing crew for this (quoteId, localId) — delete old detail rows
    // and any line items linked to them via sourceNote.
    const existingDetails = await tx
      .select({ id: quoteLinemanDetailTable.id })
      .from(quoteLinemanDetailTable)
      .where(
        and(
          eq(quoteLinemanDetailTable.quoteId, params.data.id),
          eq(quoteLinemanDetailTable.localId, body.localId),
        ),
      );
    for (const existing of existingDetails) {
      await tx
        .delete(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.sourceNote, `lineman-detail:${existing.id}`));
    }
    if (existingDetails.length > 0) {
      await tx
        .delete(quoteLinemanDetailTable)
        .where(
          and(
            eq(quoteLinemanDetailTable.quoteId, params.data.id),
            eq(quoteLinemanDetailTable.localId, body.localId),
          ),
        );
    }

    // One internal detail row per classification (first-year cost/margin),
    // capturing classification -> detail id so every year's line items link to it.
    const detailIdByClass = new Map<number, number>();
    for (const line of anchor.lines) {
      const [detail] = await tx
        .insert(quoteLinemanDetailTable)
        .values({
          quoteId: params.data.id,
          localId: body.localId,
          classificationId: line.classificationId,
          qty: line.qty,
          otConfigSnapshot: ot ?? local?.otConfig ?? null,
          scheduleSnapshot,
          costPerHr: line.costPerHr,
          sellPerHr: line.sellPerHr,
          weeklyCost: line.weeklyCost,
          weeklySell: line.weeklySell,
          realizedMargin: line.realizedMargin,
        })
        .returning();
      detailIdByClass.set(line.classificationId, detail.id);
    }

    // Customer-facing line items per project year at that year's rates + weeks.
    for (const yr of projectYears) {
      const c = perYear.get(yr)!;
      // Raw per-year weeks (NOT min-1): skip trailing/empty calendar years so
      // they don't add phantom $0 crew lines; always keep the start year.
      const w = Math.max(0, yearWeeks.get(yr) ?? 0);
      if (yr !== startYear && w <= 0) continue;
      for (const line of c.lines) {
        const detailId = detailIdByClass.get(line.classificationId);
        if (detailId == null) continue;
        await tx.insert(quoteLineItemsTable).values({
          quoteId: params.data.id,
          year: yr,
          section: "lineman",
          label: `${line.label} x${line.qty} (${localName})`,
          timeDistance: 1,
          units: line.qty,
          rate: line.qty > 0 ? round2(line.weeklySell / line.qty) : line.weeklySell,
          extension: line.weeklySell,
          sourceNote: `lineman-detail:${detailId}`,
          sortOrder: line.classificationId,
          weeks: w,
          isCustom: true,
        });
      }
    }
    await tx
      .update(quotesTable)
      .set({ updatedAt: new Date() })
      .where(eq(quotesTable.id, params.data.id));
  });
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quote_lineman_detail",
    recordId: params.data.id,
    newValue: { local: localName, crewWeeklySell: anchor.crewWeeklySell },
  });
  const envelope = await buildQuoteEnvelope(params.data.id);
  res.status(201).json({ ...envelope, warnings });
});

router.delete("/quote-lineman-detail/:id", requireEditor, async (req, res) => {
  const params = DeleteQuoteLinemanParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [detail] = await db
    .select()
    .from(quoteLinemanDetailTable)
    .where(eq(quoteLinemanDetailTable.id, params.data.id))
    .limit(1);
  if (detail) {
    await db
      .delete(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, detail.quoteId),
          eq(quoteLineItemsTable.sourceNote, `lineman-detail:${detail.id}`),
        ),
      );
  }
  await db
    .delete(quoteLinemanDetailTable)
    .where(eq(quoteLinemanDetailTable.id, params.data.id));
  await writeAudit(req, {
    action: "DELETE",
    tableName: "quote_lineman_detail",
    recordId: params.data.id,
  });
  res.json({ ok: true });
});

// ---- Preview ----
router.get("/quotes/:id/preview", requireAuth, async (req, res) => {
  const params = GetQuotePreviewParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const preview = await buildQuotePreview(params.data.id);
  if (!preview) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  res.json(preview);
});

// ---- Produce documents ----
router.post("/quotes/:id/produce", requireEditor, async (req, res) => {
  const params = ProduceQuoteDocumentsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [quote] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  if (!quote) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  const preview = await buildQuotePreview(quote.id);
  if (!preview) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  const [config] = await db.select().from(pricingConfigTable).limit(1);
  const threshold =
    quote.termsThreshold ?? config?.perDiemDirectbillThreshold ?? 284;
  const details = quote.estimateDetails ?? [];
  const termsOverride = quote.termsOverride ?? [];
  const aircraftRows = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.quoteId, quote.id));
  const aircraft = aircraftRows
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((a) => ({
      aircraftName: a.aircraftName,
      weeksOnProject: a.weeksOnProject,
      avgHoursPerWeek: a.avgHoursPerWeek,
      dailyFlightHours: a.dailyFlightHours,
      dailyMobHours: a.dailyMobHours,
      dailyDemobHours: a.dailyDemobHours,
    }));

  const pdfPath = await generatePdf(quote, preview, details, threshold, aircraft, termsOverride);
  const xlsxPath = await generateExcel(quote, preview, details, aircraft, threshold, termsOverride);

  // Replace existing documents for this quote.
  await db
    .delete(quoteDocumentsTable)
    .where(eq(quoteDocumentsTable.quoteId, quote.id));
  await db.insert(quoteDocumentsTable).values([
    {
      quoteId: quote.id,
      type: "pdf",
      filePath: pdfPath,
      generatedBy: req.currentUser?.id ?? null,
    },
    {
      quoteId: quote.id,
      type: "xlsx",
      filePath: xlsxPath,
      generatedBy: req.currentUser?.id ?? null,
    },
  ]);
  await db
    .update(quotesTable)
    .set({ status: "produced", updatedAt: new Date() })
    .where(eq(quotesTable.id, quote.id));
  await writeAudit(req, {
    action: "UPDATE",
    tableName: "quotes",
    recordId: quote.id,
    fieldName: "produce",
    newValue: { pdf: pdfPath, xlsx: xlsxPath },
  });
  const envelope = await buildQuoteEnvelope(quote.id);
  res.json(envelope);
});

// ---- Duplicate ----
router.post("/quotes/:id/duplicate", requireEditor, async (req, res) => {
  const params = DuplicateQuoteParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [source] = await db
    .select()
    .from(quotesTable)
    .where(eq(quotesTable.id, params.data.id))
    .limit(1);
  if (!source) {
    res.status(404).json({ error: "Quote not found" });
    return;
  }
  const [inserted] = await db
    .insert(quotesTable)
    .values({
      quoteNumber: "PENDING",
      customer: source.customer,
      contactName: source.contactName,
      contactEmail: source.contactEmail,
      contactPhone: source.contactPhone,
      project: source.project,
      owner: source.owner,
      aircraftRequested: source.aircraftRequested,
      dateRange: source.dateRange,
      duration: source.duration,
      startDate: source.startDate,
      endDate: source.endDate,
      workProcedure: source.workProcedure,
      issuedBy: source.issuedBy,
      wincoContactEmail: source.wincoContactEmail,
      wincoContactPhone: source.wincoContactPhone,
      dateIssued: null,
      startYear: source.startYear,
      numYears: source.numYears,
      pricingPath: source.pricingPath,
      euWeeklyRate: source.euWeeklyRate,
      euHourlyRate: source.euHourlyRate,
      rateSetId: source.rateSetId,
      rateScheduleId: source.rateScheduleId,
      marginTierId: source.marginTierId,
      weeksOnProject: source.weeksOnProject,
      crewSize: source.crewSize,
      linemanCount: source.linemanCount,
      truckCount: source.truckCount,
      mobTruckMiles: source.mobTruckMiles,
      mobPerDiemDays: source.mobPerDiemDays,
      mobLinemanHours: source.mobLinemanHours,
      daysPerWeek: source.daysPerWeek,
      useDailyRate: source.useDailyRate,
      dailyQuote: source.dailyQuote,
      billableDays: source.billableDays,
      trailerCount: source.trailerCount,
      largeProjectExtras: source.largeProjectExtras,
      pageBreaks: source.pageBreaks,
      hoursPerDay: source.hoursPerDay,
      excludeAircraft: source.excludeAircraft,
      quoteType: source.quoteType,
      showProjectTotal:
        source.pricingPath !== "exclusive_use" &&
        source.quoteType === "project_total",
      status: "draft",
      rateVersionNote: source.rateVersionNote,
      customerLogoPath: source.customerLogoPath,
      estimateDetails: source.estimateDetails,
      termsThreshold: source.termsThreshold,
      termsOverride: source.termsOverride,
      signatoryName: source.signatoryName,
      signatoryTitle: source.signatoryTitle,
      signatoryEntity: source.signatoryEntity,
      signatoryLabel: source.signatoryLabel,
      signatory2Name: source.signatory2Name,
      signatory2Title: source.signatory2Title,
      signatory2Entity: source.signatory2Entity,
      signatory2Label: source.signatory2Label,
      createdBy: req.currentUser?.id ?? null,
    })
    .returning();
  const quoteNumber = `WQ-${inserted.startYear}-${String(inserted.id).padStart(4, "0")}`;
  const [newQuote] = await db
    .update(quotesTable)
    .set({ quoteNumber })
    .where(eq(quotesTable.id, inserted.id))
    .returning();

  // Copy aircraft
  const sourceAircraft = await db
    .select()
    .from(quoteAircraftTable)
    .where(eq(quoteAircraftTable.quoteId, source.id));
  if (sourceAircraft.length > 0) {
    await db.insert(quoteAircraftTable).values(
      sourceAircraft.map((a) => ({
        quoteId: newQuote.id,
        aircraftId: a.aircraftId,
        aircraftName: a.aircraftName,
        weeksOnProject: a.weeksOnProject,
        avgHoursPerWeek: a.avgHoursPerWeek,
        dailyFlightHours: a.dailyFlightHours,
        dailyMobHours: a.dailyMobHours,
        dailyDemobHours: a.dailyDemobHours,
        sortOrder: a.sortOrder,
      })),
    );
  }

  // Copy line items; remap lineman-detail sourceNotes after copying details
  const sourceItems = await db
    .select()
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quoteId, source.id));
  const sourceDetails = await db
    .select()
    .from(quoteLinemanDetailTable)
    .where(eq(quoteLinemanDetailTable.quoteId, source.id));

  // Map old detail id → new detail id
  const detailIdMap = new Map<number, number>();
  for (const d of sourceDetails) {
    const [newDetail] = await db
      .insert(quoteLinemanDetailTable)
      .values({
        quoteId: newQuote.id,
        localId: d.localId,
        classificationId: d.classificationId,
        qty: d.qty,
        hoursByDaytype: d.hoursByDaytype,
        otConfigSnapshot: d.otConfigSnapshot,
        fringeSnapshot: d.fringeSnapshot,
        scheduleSnapshot: d.scheduleSnapshot,
        costPerHr: d.costPerHr,
        sellPerHr: d.sellPerHr,
        weeklyCost: d.weeklyCost,
        weeklySell: d.weeklySell,
        realizedMargin: d.realizedMargin,
      })
      .returning();
    detailIdMap.set(d.id, newDetail.id);
  }

  if (sourceItems.length > 0) {
    await db.insert(quoteLineItemsTable).values(
      sourceItems.map((li) => {
        let sourceNote = li.sourceNote;
        if (sourceNote?.startsWith("lineman-detail:")) {
          const oldId = parseInt(sourceNote.split(":")[1], 10);
          const newId = detailIdMap.get(oldId);
          if (newId !== undefined) sourceNote = `lineman-detail:${newId}`;
        }
        return {
          quoteId: newQuote.id,
          year: li.year,
          section: li.section,
          label: li.label,
          timeDistance: li.timeDistance,
          units: li.units,
          rate: li.rate,
          extension: li.extension,
          sourceNote,
          sortOrder: li.sortOrder,
          weeksApplied: li.weeksApplied,
          weeks: li.weeks,
          isCustom: li.isCustom,
          unit: li.unit,
          noun: li.noun,
        };
      }),
    );
  }

  await writeAudit(req, {
    action: "INSERT",
    tableName: "quotes",
    recordId: newQuote.id,
    newValue: { duplicatedFrom: source.id, quoteNumber },
  });
  const envelope = await buildQuoteEnvelope(newQuote.id);
  res.status(201).json(envelope);
});

export default router;
