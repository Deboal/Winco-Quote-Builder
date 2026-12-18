import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  useListLocals,
  useListClassifications,
  useListLocalRateYears,
  useGetBurdenConfig,
  useGetPricingConfig,
  useComputeLinemanRate,
  type Local,
  type Classification,
  type LinemanComputeResult,
  type LinemanCrewLine,
  type LinemanRatePeriod,
  type QuoteLinemanDetail,
} from "@workspace/api-client-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group";
import { Loader2, FileDown, Printer, AlertTriangle } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import {
  type PriceMode,
  type Schedule,
  type OtConfigResolved,
  OT_PRESETS,
  DEFAULT_OT,
  DEFAULT_SCHEDULE,
  scheduleFromQuoteSettings,
  isDegenerateSchedule,
  resolveOt,
  otFromPreset,
  matchPreset,
  otSummary,
  computeBuckets,
  bucketTotalHours,
  bucketsToCrewHours,
  multLabel,
  marginFraction,
  priceBasisTag,
  costBreakdown,
} from "./calc";
import {
  exportXlsx,
  exportPdf,
  type ExportRow,
  type ExportSummary,
} from "./export";

type OtResolved = OtConfigResolved;

interface ResultRow extends ExportRow {
  classificationId: number;
}

/**
 * Fuse-able crew configuration surfaced to an embedding container (e.g. the
 * quote workspace Crew tab) so it can persist the configured crew onto a quote
 * via the add-lineman endpoint. The standalone Lineman Rates page ignores this.
 */
export interface FuseCrewConfig {
  localId: number | null;
  localLabel: string;
  crew: LinemanCrewLine[];
  targetMargin: number;
  otConfigOverride?: OtResolved;
  canFuse: boolean;
  customer: string;
  date: string;
  weeks: number;
  totalWorkers: number;
  priceMode: PriceMode;
  defaultPriceVal: number;
  schedule: Schedule;
  /** Workweek anchor (YYYY-MM-DD) the dated wage periods start from. */
  workweekStart: string;
  /** YoY lineman sell escalation in percent. 8 is 8%. 0 keeps later-year sell flat. */
  escalationPct: number;
  /** True only when the live compute for the current inputs succeeded. */
  computeReady: boolean;
  computeError: string | null;
  periods: LinemanRatePeriod[];
  totalSell: number | null;
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function periodPricingNote(p: LinemanRatePeriod): string | null {
  if (!p.carriedForward) return null;
  const pct = p.escalationPct ?? 0;
  const years = p.escalationYears ?? 0;
  const factor = p.escalationFactor ?? 1;
  const cost = `No published CBA for ${p.year}. Cost carries forward rate year ${p.scheduleYear ?? "—"} (effective ${p.effectiveDate.slice(0, 10)}).`;
  const sell =
    factor === 1
      ? `Sell escalation ${pct}% — flat versus that schedule.`
      : `Sell escalated ${pct}% YoY for ${years} year${years === 1 ? "" : "s"} (×${factor}). Unescalated weekly sell ${formatCurrency(p.unescalatedWeeklySell ?? p.crewWeeklySell)}.`;
  return `${cost} ${sell}`;
}

function PeriodTable({
  periods,
  testId,
}: {
  periods: LinemanRatePeriod[];
  testId: string;
}) {
  const total = periods.reduce((s, p) => s + p.crewWeeklySell * p.weeks, 0);
  const totalCost = periods.reduce((s, p) => s + p.crewWeeklyCost * p.weeks, 0);
  return (
    <div className="rounded-md border overflow-x-auto" data-testid={testId}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead>Wage schedule</TableHead>
            <TableHead>Classification</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Weeks</TableHead>
            <TableHead className="text-right">Weekly / person</TableHead>
            <TableHead className="text-right">Extended</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {periods.map((p, pi) => {
            const note = periodPricingNote(p);
            return (
              <Fragment key={pi}>
                {p.lines.map((l, li) => {
                  const perPerson = l.qty > 0 ? l.weeklySell / l.qty : 0;
                  return (
                    <TableRow key={`${pi}-${l.classificationId}`}>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {li === 0 ? `${p.startDate.slice(0, 10)} to ${p.endDate.slice(0, 10)}` : ""}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {li === 0 ? `Eff. ${p.effectiveDate.slice(0, 10)} (${p.year})` : ""}
                      </TableCell>
                      <TableCell className="font-medium">{l.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.qty}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.weeks}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(perPerson)}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">
                        {formatCurrency(l.weeklySell * p.weeks)}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {note && (
                  <TableRow>
                    <TableCell colSpan={7} className="bg-amber-50 text-xs text-amber-800">
                      {note}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
          <TableRow className="bg-muted/50 font-semibold">
            <TableCell colSpan={6}>
              Total crew sell across periods
              <span className="block text-xs font-normal text-muted-foreground">
                Cost {formatCurrency(totalCost)} · sell is escalated only where noted
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatCurrency(total)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
}

function num(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

function NumberInput({
  value,
  onChange,
  step = "1",
  min = "0",
  disabled,
  className,
  id,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: string;
  min?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      disabled={disabled}
      className={className}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => onChange(num(e.target.value))}
    />
  );
}

function ReadonlyStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}

export function LinemanRateBuilder({
  showPageHeader = true,
  extraActions,
  onConfigChange,
  initialLineman,
  metaOverride,
  quoteScheduleDefaults,
  workweekDefault,
  projectWeeks,
  quoteSpan,
}: {
  showPageHeader?: boolean;
  extraActions?: React.ReactNode;
  onConfigChange?: (cfg: FuseCrewConfig) => void;
  initialLineman?: QuoteLinemanDetail[];
  /**
   * When embedded in a quote, seed the schedule from the quote's own
   * Days/Week and Hours/Day settings instead of the hardcoded default, so the
   * crew math agrees with the quote's stated schedule.
   */
  quoteScheduleDefaults?: {
    hoursPerDay?: number | null;
    daysPerWeek?: number | null;
  };
  /**
   * When embedded in a quote, the customer/project name and estimation date are
   * carried forward from the quote (read-only here) rather than re-entered.
   */
  metaOverride?: { customer: string; date: string };
  /**
   * Default workweek anchor (YYYY-MM-DD) for a new crew when embedded in a
   * quote (the quote start date). Standalone use leaves it blank (required).
   */
  workweekDefault?: string | null;
  /**
   * When embedded, the quote's weeksOnProject. The server prices saved crews
   * over this many weeks, so the live compute uses it too.
   */
  projectWeeks?: number | null;
  /**
   * Quote year span. Multi-year quotes without a start and end date split
   * lineman weeks the same way aircraft does, one anchor per quote year.
   */
  quoteSpan?: {
    startYear: number;
    numYears: number;
    startDate?: string | null;
    endDate?: string | null;
  } | null;
}) {
  const { data: locals, isLoading: loadingLocals } = useListLocals(undefined, {
    query: { queryKey: ["/api/locals"] },
  });
  const { data: classes, isLoading: loadingClasses } = useListClassifications({
    query: { queryKey: ["/api/classifications"] },
  });
  const { data: burden, isLoading: loadingBurden } = useGetBurdenConfig({
    query: { queryKey: ["/api/config/burden"] },
  });
  const { data: pricingConfig } = useGetPricingConfig({
    query: { queryKey: ["/api/config/pricing"] },
  });

  const [localId, setLocalId] = useState<number | null>(null);
  const [crewQty, setCrewQty] = useState<Record<number, number>>({});

  const { data: rateYears } = useListLocalRateYears(
    localId ?? 0,
    { query: { queryKey: ["/api/locals", localId, "rate-years"], enabled: localId != null } },
  );
  const { mutateAsync: compute } = useComputeLinemanRate();

  const activeClasses = useMemo(
    () =>
      (classes ?? [])
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [classes],
  );
  // When embedded in a quote, seed from the quote's Days/Week × Hours/Day
  // settings; standalone use keeps the standard default schedule.
  const baseSchedule = useMemo<Schedule>(
    () =>
      quoteScheduleDefaults
        ? scheduleFromQuoteSettings(
            quoteScheduleDefaults.hoursPerDay,
            quoteScheduleDefaults.daysPerWeek,
          )
        : DEFAULT_SCHEDULE,
    [quoteScheduleDefaults?.hoursPerDay, quoteScheduleDefaults?.daysPerWeek],
  );
  const [schedule, setSchedule] = useState<Schedule>(baseSchedule);
  const [otOverrideEnabled, setOtOverrideEnabled] = useState(false);
  const [otOverride, setOtOverride] = useState<OtResolved>(
    otFromPreset(DEFAULT_OT),
  );
  const [priceMode, setPriceMode] = useState<PriceMode>("markup");
  const [defaultPriceVal, setDefaultPriceVal] = useState(50);
  const [classPrice, setClassPrice] = useState<Record<number, number>>({});
  const [perDiemAmount, setPerDiemAmount] = useState(0);
  const [perDiemDays, setPerDiemDays] = useState(5);
  const [perDiemMarkup, setPerDiemMarkup] = useState(false);
  const [customer, setCustomer] = useState(metaOverride?.customer ?? "");
  const [estimator, setEstimator] = useState("");
  const [date, setDate] = useState(
    () => metaOverride?.date || new Date().toISOString().slice(0, 10),
  );

  // Prefill per-diem days from the admin-configured default the first time the
  // config loads (overridable per quote afterward). No hard-coded 7-day default.
  const perDiemPrefilledRef = useRef(false);
  useEffect(() => {
    if (perDiemPrefilledRef.current) return;
    if (!pricingConfig) return;
    perDiemPrefilledRef.current = true;
    if (typeof pricingConfig.weeklyPerDiemDays === "number") {
      setPerDiemDays(pricingConfig.weeklyPerDiemDays);
    }
  }, [pricingConfig]);

  // Keep carried-forward customer/date in sync if the embedding quote changes.
  useEffect(() => {
    if (!metaOverride) return;
    setCustomer(metaOverride.customer);
    if (metaOverride.date) setDate(metaOverride.date);
  }, [metaOverride?.customer, metaOverride?.date]);

  const [workweekStart, setWorkweekStart] = useState<string>(
    () => (workweekDefault ?? "").slice(0, 10),
  );
  const [escalationPct, setEscalationPct] = useState(8);
  const [savedPeriods, setSavedPeriods] = useState<LinemanRatePeriod[] | null>(null);
  const [savedAnchor, setSavedAnchor] = useState<string | null>(null);
  const [rawResult, setRawResult] = useState<LinemanComputeResult | null>(null);
  const [computing, setComputing] = useState(false);
  const [computeError, setComputeError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  const selectedLocal = useMemo<Local | undefined>(
    () => (locals ?? []).find((l) => l.id === localId),
    [locals, localId],
  );

  // Default the local to the first available.
  useEffect(() => {
    if (localId == null && locals && locals.length > 0) {
      setLocalId(locals[0].id);
    }
  }, [locals, localId]);

  // Wage display: the latest dated schedule whose effective date is on or
  // before the workweek anchor. No year fallback, never a future schedule.
  const undatedSchedules = useMemo(
    () => (rateYears ?? []).filter((r) => !r.effectiveDate),
    [rateYears],
  );
  const displayRateYear = useMemo(() => {
    if (!rateYears || !workweekStart) return undefined;
    const eligible = rateYears
      .filter((r) => r.effectiveDate && r.effectiveDate.slice(0, 10) <= workweekStart)
      .sort((a, b) =>
        (a.effectiveDate ?? "").slice(0, 10).localeCompare((b.effectiveDate ?? "").slice(0, 10)),
      );
    return eligible[eligible.length - 1];
  }, [rateYears, workweekStart]);
  const localWageMap = useMemo(() => {
    const m = new Map<number, number>();
    for (const w of displayRateYear?.roleWages ?? []) {
      m.set(w.classificationId, w.hourlyWage);
    }
    return m;
  }, [displayRateYear]);

  // Seed crew quantities once classifications load (first two by sort order default to 1).
  useEffect(() => {
    if (activeClasses.length === 0) return;
    setCrewQty((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<number, number> = {};
      for (const c of activeClasses) next[c.id] = c.sortOrder <= 2 ? 1 : 0;
      return next;
    });
  }, [activeClasses]);

  // Rehydrate from saved lineman data when the builder is embedded in a quote.
  // Only runs once — when initialLineman transitions from empty to populated.
  const rehydratedRef = useRef(false);
  useEffect(() => {
    if (rehydratedRef.current) return;
    if (!initialLineman || initialLineman.length === 0) return;
    rehydratedRef.current = true;

    setLocalId(initialLineman[0].localId);

    const qty: Record<number, number> = {};
    for (const row of initialLineman) {
      qty[row.classificationId] = row.qty;
    }
    setCrewQty(qty);

    const snap = initialLineman[0].scheduleSnapshot;
    // A degenerate snapshot (≤ 1 hr/person/week) is a bad save — don't let it
    // perpetuate itself on every edit; fall back to the quote's schedule.
    if (snap && !isDegenerateSchedule(snap)) {
      setSchedule({
        wdHrs: snap.wdHrs ?? baseSchedule.wdHrs,
        wdDays: snap.wdDays ?? baseSchedule.wdDays,
        satHrs: snap.satHrs ?? baseSchedule.satHrs,
        sunHrs: snap.sunHrs ?? baseSchedule.sunHrs,
        holHrs: snap.holHrs ?? baseSchedule.holHrs,
        weeks: snap.weeks ?? baseSchedule.weeks,
      });
    } else {
      setSchedule(baseSchedule);
    }
    if (snap?.workweekStart) {
      const a = snap.workweekStart.slice(0, 10);
      setWorkweekStart(a);
      setSavedAnchor(a);
    }
    if (typeof snap?.linemanEscalationPct === "number") {
      setEscalationPct(snap.linemanEscalationPct);
    }
    if (snap?.periods && snap.periods.length > 0) setSavedPeriods(snap.periods);
  }, [initialLineman, baseSchedule]);

  const activeOt: OtResolved = otOverrideEnabled
    ? otOverride
    : resolveOt(displayRateYear?.otConfig ?? selectedLocal?.otConfig);

  const buckets = useMemo(
    () => computeBuckets(schedule, activeOt),
    [schedule, activeOt],
  );
  const totalHoursPerPerson = bucketTotalHours(buckets);
  const bucketEntries = useMemo(
    () =>
      Object.entries(buckets)
        .map(([m, h]) => ({ m: Number(m), h }))
        .sort((a, b) => a.m - b.m),
    [buckets],
  );

  const crewForCompute = useMemo(() => {
    const ch = bucketsToCrewHours(buckets);
    return activeClasses
      .filter((c) => (crewQty[c.id] ?? 0) > 0)
      .map((c) => ({
        classificationId: c.id,
        qty: crewQty[c.id] ?? 0,
        hoursReg: ch.hoursReg,
        premiums: ch.premiums,
      }));
  }, [activeClasses, crewQty, buckets]);

  const weeksForCompute =
    projectWeeks != null && projectWeeks > 0
      ? projectWeeks
      : schedule.weeks > 0
        ? schedule.weeks
        : 1;
  const anchorValid = /^\d{4}-\d{2}-\d{2}$/.test(workweekStart);

  // Recompute against the backend whenever an engine-consuming input changes.
  const computeKey = JSON.stringify({
    localId,
    crew: crewForCompute,
    ot: activeOt,
    otOverrideEnabled,
    schedule,
    defaultPriceVal,
    priceMode,
    anchor: workweekStart,
    weeks: weeksForCompute,
    escalationPct: quoteSpan ? escalationPct : null,
    quoteSpan: quoteSpan ?? null,
  });
  useEffect(() => {
    // Any input change invalidates the previous result immediately.
    setRawResult(null);
    if (localId == null || crewForCompute.length === 0 || totalHoursPerPerson <= 0 || !anchorValid) {
      reqIdRef.current++;
      setComputing(false);
      setComputeError(null);
      return;
    }
    const id = ++reqIdRef.current;
    setComputing(true);
    setComputeError(null);
    compute({
      data: {
        localId,
        workweekStart,
        weeks: weeksForCompute,
        schedule,
        targetMargin: Math.max(0.0001, marginFraction(defaultPriceVal, priceMode)),
        toolingPerHour: 0,
        ...(quoteSpan
          ? {
              escalationPct,
              quoteStartYear: quoteSpan.startYear,
              quoteNumYears: quoteSpan.numYears,
              quoteStartDate: quoteSpan.startDate ?? null,
              quoteEndDate: quoteSpan.endDate ?? null,
            }
          : {}),
        ...(otOverrideEnabled ? { otConfigOverride: activeOt } : {}),
        crew: crewForCompute,
      },
    })
      .then((res) => {
        if (id !== reqIdRef.current) return;
        setRawResult(res);
        setComputing(false);
      })
      .catch((err) => {
        if (id !== reqIdRef.current) return;
        setComputeError(
          err instanceof Error ? err.message : "Failed to compute rates.",
        );
        setRawResult(null);
        setComputing(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computeKey]);

  const classMap = useMemo(() => {
    const m = new Map<number, Classification>();
    for (const c of activeClasses) m.set(c.id, c);
    return m;
  }, [activeClasses]);

  const rows = useMemo<ResultRow[]>(() => {
    if (!rawResult || !selectedLocal || !burden) return [];
    return rawResult.lines.map((line) => {
      const baseWage = line.wage ?? 0;
      const bd = costBreakdown({ ...selectedLocal, ...displayRateYear }, burden, baseWage, buckets);

      const priceVal = classPrice[line.classificationId] ?? defaultPriceVal;
      const m = marginFraction(priceVal, priceMode);
      const sellPerHr = line.costPerHr / (1 - m);
      const laborRevenue = line.weeklyCost / (1 - m);

      const pdPerWorker = perDiemAmount * perDiemDays;
      const pdCost = pdPerWorker * line.qty;
      const pdRev = (perDiemMarkup ? pdPerWorker / (1 - m) : pdPerWorker) * line.qty;

      const crewCost = line.weeklyCost + pdCost;
      const crewRevenue = laborRevenue + pdRev;
      const marginDollars = crewRevenue - crewCost;
      const marginPct = crewRevenue > 0 ? (marginDollars / crewRevenue) * 100 : 0;
      const hrsPerPerson = line.weeklyHours ?? totalHoursPerPerson;

      return {
        classificationId: line.classificationId,
        label: line.label,
        workers: line.qty,
        baseWage,
        blendedPerHr: bd.blendedPerHr,
        fringesPerHr: bd.fringesPerHr,
        burdenPerHr: bd.burdenPerHr,
        costPerHr: line.costPerHr,
        priceBasis: priceBasisTag(priceVal, priceMode),
        sellPerHr,
        hrsPerPerson,
        totalHrs: hrsPerPerson * line.qty,
        crewCost,
        crewRevenue,
        marginDollars,
        marginPct,
      };
    });
  }, [
    rawResult,
    selectedLocal,
    displayRateYear,
    burden,
    buckets,
    classPrice,
    defaultPriceVal,
    priceMode,
    perDiemAmount,
    perDiemDays,
    perDiemMarkup,
    totalHoursPerPerson,
  ]);

  const summary = useMemo<ExportSummary>(() => {
    const weeklyCost = rows.reduce((s, r) => s + r.crewCost, 0);
    const weeklyRevenue = rows.reduce((s, r) => s + r.crewRevenue, 0);
    const weeklyMargin = weeklyRevenue - weeklyCost;
    const perDiemWeekly = rows.reduce(
      (s, r) => s + perDiemAmount * perDiemDays * r.workers,
      0,
    );
    const weeks = weeksForCompute;
    return {
      perDiemWeekly,
      weeklyCost,
      weeklyRevenue,
      weeklyMargin,
      weeklyMarginPct: weeklyRevenue > 0 ? (weeklyMargin / weeklyRevenue) * 100 : 0,
      projectCost: weeklyCost * weeks,
      projectRevenue: weeklyRevenue * weeks,
      projectMargin: weeklyMargin * weeks,
    };
  }, [rows, perDiemAmount, perDiemDays, weeksForCompute]);

  const totalWorkers = useMemo(
    () => activeClasses.reduce((s, c) => s + (crewQty[c.id] ?? 0), 0),
    [activeClasses, crewQty],
  );

  const scheduleSummary = `${schedule.wdHrs}h × ${schedule.wdDays}d${
    schedule.satHrs ? ` + Sat ${schedule.satHrs}h` : ""
  }${schedule.sunHrs ? ` + Sun ${schedule.sunHrs}h` : ""}${
    schedule.holHrs ? ` + Hol ${schedule.holHrs}h` : ""
  } · ${totalHoursPerPerson.toFixed(1)} hrs/wk · ${weeksForCompute} wk`;

  const localLabel = selectedLocal
    ? `IBEW Local ${selectedLocal.localNumber} — ${selectedLocal.name}`
    : "—";

  const exportMeta = {
    localLabel,
    customer,
    estimator,
    date,
    otSummary: otSummary(activeOt),
    scheduleSummary,
    weeks: weeksForCompute,
  };

  const periods = useMemo(() => rawResult?.periods ?? [], [rawResult]);
  const laborByYear = useMemo(() => {
    const map = new Map<number, { weeks: number; cost: number; sell: number; note: string | null }>();
    for (const p of periods) {
      const cur = map.get(p.year) ?? { weeks: 0, cost: 0, sell: 0, note: null };
      cur.weeks += p.weeks;
      cur.cost += p.crewWeeklyCost * p.weeks;
      cur.sell += p.crewWeeklySell * p.weeks;
      const note = periodPricingNote(p);
      if (note) cur.note = note;
      map.set(p.year, cur);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [periods]);
  const multiYearLabor = laborByYear.length > 1;
  const projectLaborCost = laborByYear.reduce((sum, [, row]) => sum + row.cost, 0);
  const projectLaborSell = rawResult?.totalSell ?? laborByYear.reduce((sum, [, row]) => sum + row.sell, 0);
  const shownProjectCost = multiYearLabor ? projectLaborCost : summary.projectCost;
  const shownProjectRevenue = multiYearLabor ? projectLaborSell : summary.projectRevenue;
  const shownProjectMargin = shownProjectRevenue - shownProjectCost;
  const rateWarnings: string[] = [];
  if (selectedLocal && rateYears) {
    if (undatedSchedules.length > 0) {
      rateWarnings.push(
        `${undatedSchedules.length} wage schedule${undatedSchedules.length === 1 ? "" : "s"} (${undatedSchedules
          .map((r) => r.year)
          .join(", ")}) for this local ${undatedSchedules.length === 1 ? "has" : "have"} no Effective From date and cannot be used. Set the date under Union Locals.`,
      );
    }
    if (anchorValid && !displayRateYear) {
      rateWarnings.push(
        `No dated wage schedule is effective on or before ${workweekStart}. Add one under Union Locals or move the workweek anchor; future rates are never applied.`,
      );
    }
  }
  const projectEnd = anchorValid ? addDaysIso(workweekStart, weeksForCompute * 7 - 1) : null;

  const canExport = rows.length > 0;
  const isLoading = loadingLocals || loadingClasses || loadingBurden;

  // Surface the current fuse-able crew configuration to an embedding container.
  const targetMargin = Math.max(
    0.0001,
    marginFraction(defaultPriceVal, priceMode),
  );
  const computeReady =
    rawResult != null && !computing && computeError == null && periods.length > 0;
  const canFuse =
    localId != null &&
    crewForCompute.length > 0 &&
    totalHoursPerPerson > 0 &&
    anchorValid &&
    computeReady;
  const otConfigOverride = otOverrideEnabled ? activeOt : undefined;
  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;
  const fuseKey = JSON.stringify({
    localId,
    localLabel,
    crew: crewForCompute,
    targetMargin,
    ot: otConfigOverride ?? null,
    canFuse,
    customer,
    date,
    weeks: schedule.weeks,
    totalWorkers,
    priceMode,
    defaultPriceVal,
    schedule,
    workweekStart,
    escalationPct,
    computeReady,
    computeError,
    periods,
    totalSell: rawResult?.totalSell ?? null,
  });
  useEffect(() => {
    onConfigChangeRef.current?.({
      localId,
      localLabel,
      crew: crewForCompute,
      targetMargin,
      otConfigOverride,
      canFuse,
      customer,
      date,
      weeks: schedule.weeks,
      totalWorkers,
      priceMode,
      defaultPriceVal,
      schedule,
      workweekStart,
      escalationPct,
      computeReady,
      computeError,
      periods,
      totalSell: rawResult?.totalSell ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuseKey]);

  if (isLoading) {
    return (
      <div className="p-8 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className={showPageHeader ? "p-6 max-w-[1500px] mx-auto space-y-6" : "space-y-6"}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        {showPageHeader ? (
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">
              Lineman Rate Builder
            </h1>
            <p className="text-muted-foreground mt-1">
              Build a crew, set the schedule and overtime rules, and compute fully
              burdened cost and sell rates for an IBEW local.
            </p>
          </div>
        ) : (
          <div />
        )}
        <div className="flex flex-wrap gap-2">
          {extraActions}
          <Button
            variant="outline"
            disabled={!canExport}
            onClick={() => void exportXlsx(exportMeta, rows, summary)}
          >
            <FileDown className="mr-2 h-4 w-4" /> Export Excel
          </Button>
          <Button
            variant="outline"
            disabled={!canExport}
            onClick={() => exportPdf(exportMeta, rows, summary)}
          >
            <Printer className="mr-2 h-4 w-4" /> Print / PDF
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* LEFT: inputs */}
        <div className="xl:col-span-1 space-y-6">
          {/* Crew & Wages */}
          <Card>
            <CardHeader>
              <CardTitle>Crew &amp; Wages</CardTitle>
              <CardDescription>
                Pick the IBEW local and set worker counts per classification.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Union Local</Label>
                <Select
                  value={localId != null ? String(localId) : ""}
                  onValueChange={(v) => setLocalId(Number(v))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a local" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72 overflow-y-auto">
                    {(locals ?? []).map((l) => (
                      <SelectItem key={l.id} value={String(l.id)}>
                        Local {l.localNumber} — {l.name}
                        {l.verified ? "" : " (unverified)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedLocal && (
                  <p className="text-xs text-muted-foreground">
                    Journeyman scale {formatCurrency(selectedLocal.hourlyWage)}/hr
                    {selectedLocal.region ? ` · ${selectedLocal.region}` : ""}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="workweek-start">Workweek anchor (first work week)</Label>
                <Input
                  id="workweek-start"
                  type="date"
                  required
                  data-testid="input-workweek-start"
                  value={workweekStart}
                  onChange={(e) => setWorkweekStart(e.target.value)}
                />
                {!anchorValid ? (
                  <p className="text-xs text-amber-600">
                    Required. Wage periods are dated from this workweek.
                  </p>
                ) : rawResult?.splitMode === "quote-years" && (rawResult.yearAnchors?.length ?? 0) > 0 ? (
                  <ul className="space-y-0.5 text-xs text-muted-foreground" data-testid="text-year-anchors">
                    {rawResult.yearAnchors!.map((a, index) => (
                      <li key={a.year}>
                        {a.year}: {a.weeks.toFixed(2)} wk from {a.workweekStart}
                        {index === 0
                          ? " (first workweek)"
                          : " (same calendar date in this quote year)"}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground" data-testid="text-anchor-range">
                    {weeksForCompute} wk{weeksForCompute === 1 ? "" : "s"}: {workweekStart} to {projectEnd}
                    {projectWeeks != null && projectWeeks > 0 ? " (quote weeks on project)" : ""}
                  </p>
                )}
                {quoteSpan && quoteSpan.numYears > 1 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="lineman-escalation">YoY lineman sell escalation (%)</Label>
                    <NumberInput
                      id="lineman-escalation"
                      value={escalationPct}
                      step="0.1"
                      min="0"
                      onChange={(v) => setEscalationPct(Math.min(100, Math.max(0, v)))}
                    />
                    <p className="text-xs text-muted-foreground" data-testid="text-escalation-help">
                      Default 8%. Cost always uses the published CBA schedule effective on or before each year's workweek. When a later year has no published schedule, sell compounds by this rate for each year past the first quote year or that schedule, whichever is later. 0% keeps sell flat.
                    </p>
                  </div>
                )}
                {selectedLocal && anchorValid && displayRateYear && (
                  <p className="text-xs text-muted-foreground" data-testid="text-display-schedule">
                    Wages shown: schedule effective {displayRateYear.effectiveDate?.slice(0, 10)} (rate year {displayRateYear.year}){displayRateYear.verified ? ", verified" : ", unverified"}.
                    {displayRateYear.source ? ` Source: ${displayRateYear.source}.` : ""}
                  </p>
                )}
                {rateWarnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5 text-xs text-amber-600">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
                {(rawResult?.warnings ?? []).map((w) => (
                  <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700" data-testid="text-carry-forward">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>

              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Classification</TableHead>
                      <TableHead className="text-right">Base Wage</TableHead>
                      <TableHead className="w-24 text-right">Workers</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {activeClasses.map((c) => {
                      const assignedWage = localWageMap.get(c.id);
                      const hasWage = assignedWage != null && assignedWage > 0;
                      return (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium">
                            {c.label}
                            {!hasWage && (
                              <span className="block text-xs text-amber-600">
                                No wage set for this local
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {hasWage ? formatCurrency(assignedWage) : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberInput
                              value={crewQty[c.id] ?? 0}
                              onChange={(v) =>
                                setCrewQty((p) => ({
                                  ...p,
                                  [c.id]: Math.max(0, Math.round(v)),
                                }))
                              }
                              className="h-8 text-right"
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                {totalWorkers} worker{totalWorkers === 1 ? "" : "s"} on crew.
                Wages are assigned independently per local in the Role Wages
                grid (Union Locals &amp; Classifications).
              </p>
            </CardContent>
          </Card>

          {/* Schedule */}
          <Card>
            <CardHeader>
              <CardTitle>Schedule</CardTitle>
              <CardDescription>
                Hours drive the live overtime breakdown below.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Weekday hrs/day</Label>
                  <NumberInput
                    value={schedule.wdHrs}
                    step="0.5"
                    onChange={(v) => setSchedule((s) => ({ ...s, wdHrs: v }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Weekdays/week</Label>
                  <NumberInput
                    value={schedule.wdDays}
                    onChange={(v) => setSchedule((s) => ({ ...s, wdDays: v }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Saturday hrs</Label>
                  <NumberInput
                    value={schedule.satHrs}
                    step="0.5"
                    onChange={(v) => setSchedule((s) => ({ ...s, satHrs: v }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Sunday hrs</Label>
                  <NumberInput
                    value={schedule.sunHrs}
                    step="0.5"
                    onChange={(v) => setSchedule((s) => ({ ...s, sunHrs: v }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Holiday hrs</Label>
                  <NumberInput
                    value={schedule.holHrs}
                    step="0.5"
                    onChange={(v) => setSchedule((s) => ({ ...s, holHrs: v }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Project weeks</Label>
                  <NumberInput
                    value={projectWeeks != null && projectWeeks > 0 ? projectWeeks : schedule.weeks}
                    min="1"
                    disabled={projectWeeks != null && projectWeeks > 0}
                    onChange={(v) =>
                      setSchedule((s) => ({ ...s, weeks: Math.max(1, v) }))
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                    Hours breakdown / person / week
                  </Label>
                  <span className="text-sm font-semibold tabular-nums">
                    {totalHoursPerPerson.toFixed(1)} hrs
                  </span>
                </div>
                {bucketEntries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No hours set.</p>
                ) : (
                  <div className="space-y-1">
                    {bucketEntries.map(({ m, h }) => (
                      <ReadonlyStat
                        key={m}
                        label={multLabel(m)}
                        value={`${h.toFixed(1)} hrs`}
                      />
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Overtime Rules */}
          <Card>
            <CardHeader>
              <CardTitle>Overtime Rules</CardTitle>
              <CardDescription>
                Defaults come from the selected local. Override to model a
                different CBA.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Override local OT rules</p>
                  <p className="text-xs text-muted-foreground">
                    {otSummary(activeOt)}
                  </p>
                </div>
                <Switch
                  checked={otOverrideEnabled}
                  onCheckedChange={(checked) => {
                    if (checked)
                      setOtOverride(resolveOt(selectedLocal?.otConfig));
                    setOtOverrideEnabled(checked);
                  }}
                />
              </div>

              {otOverrideEnabled && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>Preset</Label>
                    <Select
                      value={matchPreset(otOverride)}
                      onValueChange={(key) => {
                        const p = OT_PRESETS.find((x) => x.key === key);
                        if (p) setOtOverride(otFromPreset(p));
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Custom" />
                      </SelectTrigger>
                      <SelectContent>
                        {OT_PRESETS.map((p) => (
                          <SelectItem key={p.key} value={p.key}>
                            {p.label}
                          </SelectItem>
                        ))}
                        <SelectItem value="custom" disabled>
                          Custom (edit fields below)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>OT after (hrs/day)</Label>
                      <NumberInput
                        value={otOverride.dailyReg}
                        step="0.5"
                        disabled={otOverride.mode === "weekly40"}
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, dailyReg: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>OT multiplier</Label>
                      <NumberInput
                        value={otOverride.otMult}
                        step="0.1"
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, otMult: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>DT after (hrs/day)</Label>
                      <NumberInput
                        value={otOverride.dailyDT}
                        step="0.5"
                        disabled={otOverride.mode === "weekly40"}
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, dailyDT: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>DT multiplier</Label>
                      <NumberInput
                        value={otOverride.dtMult}
                        step="0.1"
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, dtMult: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Saturday ×</Label>
                      <NumberInput
                        value={otOverride.satMult}
                        step="0.1"
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, satMult: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Sunday ×</Label>
                      <NumberInput
                        value={otOverride.sunMult}
                        step="0.1"
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, sunMult: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Holiday ×</Label>
                      <NumberInput
                        value={otOverride.holMult}
                        step="0.1"
                        onChange={(v) =>
                          setOtOverride((o) => ({ ...o, holMult: v }))
                        }
                      />
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Pricing */}
          <Card>
            <CardHeader>
              <CardTitle>Pricing</CardTitle>
              <CardDescription>
                Set a default target, then override per classification if needed.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-end gap-3">
                <div className="space-y-1.5">
                  <Label>Basis</Label>
                  <ToggleGroup
                    type="single"
                    value={priceMode}
                    onValueChange={(v) => v && setPriceMode(v as PriceMode)}
                    variant="outline"
                  >
                    <ToggleGroupItem value="margin">Margin</ToggleGroupItem>
                    <ToggleGroupItem value="markup">Markup</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <div className="space-y-1.5 flex-1">
                  <Label>Default {priceMode} %</Label>
                  <NumberInput
                    value={defaultPriceVal}
                    step="0.5"
                    onChange={setDefaultPriceVal}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                  Per-classification override (blank = default)
                </Label>
                {activeClasses
                  .filter((c) => (crewQty[c.id] ?? 0) > 0)
                  .map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3"
                    >
                      <span className="text-sm">{c.label}</span>
                      <div className="w-28">
                        <Input
                          type="number"
                          step="0.5"
                          placeholder={`${defaultPriceVal}`}
                          className="h-8 text-right"
                          value={
                            classPrice[c.id] != null ? classPrice[c.id] : ""
                          }
                          onChange={(e) =>
                            setClassPrice((p) => {
                              const next = { ...p };
                              if (e.target.value === "") delete next[c.id];
                              else next[c.id] = num(e.target.value);
                              return next;
                            })
                          }
                        />
                      </div>
                    </div>
                  ))}
                {activeClasses.filter((c) => (crewQty[c.id] ?? 0) > 0).length ===
                  0 && (
                  <p className="text-sm text-muted-foreground">
                    Add workers to set per-classification pricing.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Per Diem */}
          <Card>
            <CardHeader>
              <CardTitle>Per Diem / Subsistence</CardTitle>
              <CardDescription>Optional. Added on top of labor.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>$ / day / worker</Label>
                  <NumberInput
                    value={perDiemAmount}
                    step="1"
                    onChange={setPerDiemAmount}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Days / week</Label>
                  <NumberInput
                    value={perDiemDays}
                    step="1"
                    onChange={setPerDiemDays}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Apply margin to per diem</p>
                  <p className="text-xs text-muted-foreground">
                    Off = billed through at cost.
                  </p>
                </div>
                <Switch
                  checked={perDiemMarkup}
                  onCheckedChange={setPerDiemMarkup}
                />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* RIGHT: results */}
        <div className="xl:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Quote Details</CardTitle>
              {metaOverride && (
                <CardDescription>
                  Customer and date are carried forward from the quote (edit them
                  on the Info tab).
                </CardDescription>
              )}
            </CardHeader>
            <CardContent>
              {metaOverride ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ReadonlyStat
                    label="Customer / project"
                    value={customer || "—"}
                  />
                  <ReadonlyStat label="Estimation date" value={date || "—"} />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>Customer</Label>
                    <Input
                      value={customer}
                      onChange={(e) => setCustomer(e.target.value)}
                      placeholder="Customer / project"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Estimator</Label>
                    <Input
                      value={estimator}
                      onChange={(e) => setEstimator(e.target.value)}
                      placeholder="Prepared by"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Date</Label>
                    <Input
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Results</CardTitle>
                <CardDescription>
                  Fully burdened weekly cost and sell by classification.
                </CardDescription>
              </div>
              {computing && (
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              )}
            </CardHeader>
            <CardContent>
              {computeError ? (
                <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertTriangle className="h-4 w-4" /> {computeError}
                </div>
              ) : rows.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Select a local and add at least one worker with scheduled hours
                  to see rates.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Classification</TableHead>
                        <TableHead className="text-right">Base</TableHead>
                        <TableHead className="text-right">Blended/hr</TableHead>
                        <TableHead className="text-right">Fringes/hr</TableHead>
                        <TableHead className="text-right">Burden/hr</TableHead>
                        <TableHead className="text-right">Cost/hr</TableHead>
                        <TableHead className="text-right">Basis</TableHead>
                        <TableHead className="text-right">Sell/hr</TableHead>
                        <TableHead className="text-right">Wkrs</TableHead>
                        <TableHead className="text-right">Hrs/Pers</TableHead>
                        <TableHead className="text-right">Crew Cost</TableHead>
                        <TableHead className="text-right">Crew Rev</TableHead>
                        <TableHead className="text-right">Margin</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow key={r.classificationId}>
                          <TableCell className="font-medium whitespace-nowrap">
                            {r.label}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.baseWage)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.blendedPerHr)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.fringesPerHr)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.burdenPerHr)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums font-medium">
                            {formatCurrency(r.costPerHr)}
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                            {r.priceBasis}
                          </TableCell>
                          <TableCell className="text-right tabular-nums font-semibold text-primary-foreground">
                            <span className="text-[#b7820f]">
                              {formatCurrency(r.sellPerHr)}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.workers}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.hrsPerPerson.toFixed(1)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.crewCost)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.crewRevenue)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(r.marginDollars)}
                            <span className="block text-xs text-muted-foreground">
                              {r.marginPct.toFixed(1)}%
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {rows.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Weekly Summary</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {summary.perDiemWeekly > 0 && (
                    <ReadonlyStat
                      label="Per diem (wk)"
                      value={formatCurrency(summary.perDiemWeekly)}
                    />
                  )}
                  <ReadonlyStat
                    label="Cost"
                    value={formatCurrency(summary.weeklyCost)}
                  />
                  <ReadonlyStat
                    label="Revenue"
                    value={formatCurrency(summary.weeklyRevenue)}
                  />
                  <ReadonlyStat
                    label={`Margin (${summary.weeklyMarginPct.toFixed(1)}%)`}
                    value={formatCurrency(summary.weeklyMargin)}
                  />
                </CardContent>
              </Card>

              <Card className="border-primary/40 bg-primary/5" data-testid="card-lineman-project-total">
                <CardHeader>
                  <CardTitle>
                    Project Total ({weeksForCompute} wk
                    {weeksForCompute === 1 ? "" : "s"})
                  </CardTitle>
                  {multiYearLabor && (
                    <CardDescription>
                      Labor across every quote year. Cost stays on the published schedule; sell includes the YoY escalation where a later year has no CBA. Per diem in the weekly summary is not included.
                    </CardDescription>
                  )}
                </CardHeader>
                <CardContent className="space-y-2">
                  {multiYearLabor && (
                    <div className="space-y-2" data-testid="lineman-year-breakdown">
                      {laborByYear.map(([year, row]) => (
                        <div key={year} className="rounded-md border bg-background px-3 py-2 text-xs">
                          <p className="font-medium">{year} · {row.weeks.toFixed(2)} wk</p>
                          <p className="tabular-nums text-muted-foreground">
                            Cost {formatCurrency(row.cost)} · Sell {formatCurrency(row.sell)}
                          </p>
                          {row.note && <p className="mt-1 text-amber-800">{row.note}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                  <ReadonlyStat
                    label="Cost"
                    value={formatCurrency(shownProjectCost)}
                  />
                  <ReadonlyStat
                    label="Revenue"
                    value={formatCurrency(shownProjectRevenue)}
                  />
                  <div className="flex items-center justify-between gap-2 rounded-md bg-background px-3 py-2 text-sm border">
                    <span className="font-semibold">Margin</span>
                    <span className="font-bold tabular-nums text-lg">
                      {formatCurrency(shownProjectMargin)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {savedPeriods && (
            <Card className="border-amber-300">
              <CardHeader>
                <CardTitle>Saved Crew Pricing</CardTitle>
                <CardDescription>
                  As saved on this quote{savedAnchor ? `, anchored at workweek ${savedAnchor}` : ""}.
                  {typeof initialLineman?.[0]?.scheduleSnapshot?.linemanEscalationPct === "number"
                    ? ` YoY sell escalation ${initialLineman[0].scheduleSnapshot.linemanEscalationPct}%.`
                    : quoteSpan && quoteSpan.numYears > 1
                      ? " No YoY escalation was stored on this crew; re-adding applies the rate above (default 8%)."
                      : ""}
                  {" "}The live calculation is not saved until you explicitly re-add the crew.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <PeriodTable periods={savedPeriods} testId="table-saved-periods" />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Rate Periods</CardTitle>
              <CardDescription>
                Authoritative server pricing by dated wage schedule. Saving uses
                these periods. Per-classification pricing and per diem above are
                estimating aids and are not persisted to the quote.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {!anchorValid ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  Enter a workweek anchor to compute dated rate periods.
                </p>
              ) : computeError ? (
                <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive" data-testid="text-compute-error">
                  <AlertTriangle className="h-4 w-4 shrink-0" /> {computeError} Saving is blocked until this is resolved.
                </div>
              ) : computing || !rawResult ? (
                <div className="space-y-2">
                  <div className="h-8 rounded bg-muted animate-pulse" />
                  <div className="h-8 rounded bg-muted animate-pulse" />
                </div>
              ) : periods.length === 0 ? (
                <p className="text-sm text-amber-600">No dated rate periods returned for this anchor.</p>
              ) : (
                <>
                  <PeriodTable periods={periods} testId="table-live-periods" />
                  {periods.length > 1 && (
                    <p className="text-xs text-muted-foreground">
                      Wage schedule changes mid-project; the Results breakdown above
                      shows the first period only.
                    </p>
                  )}
                  {rawResult.totalSell != null && (
                    <ReadonlyStat label="Server total sell" value={formatCurrency(rawResult.totalSell)} />
                  )}
                </>
              )}
              {savedPeriods && (
                <p className="flex items-start gap-1.5 text-xs text-amber-600">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Current calculation is not saved until reapplied to the quote.</span>
                </p>
              )}
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground">
            Cost figures (wages, fringes, burden) come from the server pricing
            engine using the selected local and global burden config. OT rules,
            pricing, and per diem are applied here for estimating. Estimate only —
            verify against the governing CBA and project terms before bidding.
          </p>
        </div>
      </div>
    </div>
  );
}
