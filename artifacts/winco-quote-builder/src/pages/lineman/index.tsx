import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  useListLocals,
  useListClassifications,
  useGetBurdenConfig,
  useComputeLinemanRate,
  useListQuotes,
  useCreateQuote,
  useAddQuoteLineman,
  QuoteInputPricingPath,
  type Local,
  type Classification,
  type BurdenConfig,
  type LinemanComputeResult,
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, FileDown, Printer, AlertTriangle, ClipboardList } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import {
  type PriceMode,
  type Schedule,
  type OtConfigResolved,
  OT_PRESETS,
  DEFAULT_OT,
  DEFAULT_SCHEDULE,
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

export default function LinemanRates() {
  const { data: locals, isLoading: loadingLocals } = useListLocals({
    query: { queryKey: ["/api/locals"] },
  });
  const { data: classes, isLoading: loadingClasses } = useListClassifications({
    query: { queryKey: ["/api/classifications"] },
  });
  const { data: burden, isLoading: loadingBurden } = useGetBurdenConfig({
    query: { queryKey: ["/api/config/burden"] },
  });
  const { mutateAsync: compute } = useComputeLinemanRate();
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { data: quotes } = useListQuotes({ query: { queryKey: ["/api/quotes"] } });
  const createQuote = useCreateQuote();
  const addLineman = useAddQuoteLineman();

  const activeClasses = useMemo(
    () =>
      (classes ?? [])
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [classes],
  );

  const [localId, setLocalId] = useState<number | null>(null);
  const [crewQty, setCrewQty] = useState<Record<number, number>>({});
  const [schedule, setSchedule] = useState<Schedule>(DEFAULT_SCHEDULE);
  const [otOverrideEnabled, setOtOverrideEnabled] = useState(false);
  const [otOverride, setOtOverride] = useState<OtResolved>(
    otFromPreset(DEFAULT_OT),
  );
  const [priceMode, setPriceMode] = useState<PriceMode>("margin");
  const [defaultPriceVal, setDefaultPriceVal] = useState(20);
  const [classPrice, setClassPrice] = useState<Record<number, number>>({});
  const [perDiemAmount, setPerDiemAmount] = useState(0);
  const [perDiemDays, setPerDiemDays] = useState(5);
  const [perDiemMarkup, setPerDiemMarkup] = useState(false);
  const [customer, setCustomer] = useState("");
  const [estimator, setEstimator] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [rawResult, setRawResult] = useState<LinemanComputeResult | null>(null);
  const [computing, setComputing] = useState(false);
  const [computeError, setComputeError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  // Save-to-quote dialog state.
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveMode, setSaveMode] = useState<"existing" | "new">("existing");
  const [targetQuoteId, setTargetQuoteId] = useState<number | null>(null);
  const [newCustomer, setNewCustomer] = useState("");
  const [newProject, setNewProject] = useState("");
  const [newStartDate, setNewStartDate] = useState("");
  const [newEndDate, setNewEndDate] = useState("");
  const [saving, setSaving] = useState(false);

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

  // Seed crew quantities once classifications load (foreman + journeyman = 1).
  useEffect(() => {
    if (activeClasses.length === 0) return;
    setCrewQty((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<number, number> = {};
      for (const c of activeClasses) next[c.id] = c.wageFactor >= 1 ? 1 : 0;
      return next;
    });
  }, [activeClasses]);

  const activeOt: OtResolved = otOverrideEnabled
    ? otOverride
    : resolveOt(selectedLocal?.otConfig);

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

  // Recompute against the backend whenever an engine-consuming input changes.
  const computeKey = JSON.stringify({
    localId,
    crew: crewForCompute,
    ot: activeOt,
  });
  useEffect(() => {
    if (localId == null || crewForCompute.length === 0 || totalHoursPerPerson <= 0) {
      setRawResult(null);
      setComputeError(null);
      return;
    }
    const id = ++reqIdRef.current;
    setComputing(true);
    setComputeError(null);
    compute({
      data: {
        localId,
        targetMargin: Math.max(0.0001, marginFraction(defaultPriceVal, priceMode)),
        toolingPerHour: 0,
        otConfigOverride: activeOt,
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
      const cls = classMap.get(line.classificationId);
      const wageFactor = cls?.wageFactor ?? 1;
      const baseWage = (selectedLocal.hourlyWage ?? 0) * wageFactor;
      const bd = costBreakdown(selectedLocal, burden, baseWage, buckets);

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
    burden,
    classMap,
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
    const weeks = schedule.weeks > 0 ? schedule.weeks : 1;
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
  }, [rows, perDiemAmount, perDiemDays, schedule.weeks]);

  const totalWorkers = useMemo(
    () => activeClasses.reduce((s, c) => s + (crewQty[c.id] ?? 0), 0),
    [activeClasses, crewQty],
  );

  const scheduleSummary = `${schedule.wdHrs}h × ${schedule.wdDays}d${
    schedule.satHrs ? ` + Sat ${schedule.satHrs}h` : ""
  }${schedule.sunHrs ? ` + Sun ${schedule.sunHrs}h` : ""}${
    schedule.holHrs ? ` + Hol ${schedule.holHrs}h` : ""
  } · ${totalHoursPerPerson.toFixed(1)} hrs/wk · ${schedule.weeks} wk`;

  const exportMeta = {
    localLabel: selectedLocal
      ? `IBEW Local ${selectedLocal.localNumber} — ${selectedLocal.name}`
      : "—",
    customer,
    estimator,
    date,
    otSummary: otSummary(activeOt),
    scheduleSummary,
    weeks: schedule.weeks > 0 ? schedule.weeks : 1,
  };

  const canExport = rows.length > 0;
  const canSaveToQuote = canExport && user?.role !== "Viewer";
  const isLoading = loadingLocals || loadingClasses || loadingBurden;

  const openSaveDialog = () => {
    const hasQuotes = (quotes?.length ?? 0) > 0;
    setSaveMode(hasQuotes ? "existing" : "new");
    setTargetQuoteId(hasQuotes ? (quotes?.[0]?.id ?? null) : null);
    setNewCustomer(customer.trim());
    setNewProject("");
    const start = date || new Date().toISOString().slice(0, 10);
    const weeks = schedule.weeks > 0 ? schedule.weeks : 1;
    const end = new Date(`${start}T00:00:00`);
    end.setDate(end.getDate() + weeks * 7 - 1);
    setNewStartDate(start);
    setNewEndDate(end.toISOString().slice(0, 10));
    setSaveOpen(true);
  };

  const handleSaveToQuote = async () => {
    if (localId == null || crewForCompute.length === 0) {
      toast({ title: "Configure a crew before saving", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      let quoteId: number;
      let year: number;
      if (saveMode === "new") {
        if (!newCustomer.trim() || !newProject.trim()) {
          toast({
            title: "Customer and project are required",
            variant: "destructive",
          });
          setSaving(false);
          return;
        }
        const created = await createQuote.mutateAsync({
          data: {
            customer: newCustomer.trim(),
            project: newProject.trim(),
            pricingPath: QuoteInputPricingPath.standard,
            ...(newStartDate ? { startDate: newStartDate } : {}),
            ...(newEndDate ? { endDate: newEndDate } : {}),
          },
        });
        quoteId = created.quote.id;
        year = created.quote.startYear;
      } else {
        if (targetQuoteId == null) {
          toast({ title: "Select a quote", variant: "destructive" });
          setSaving(false);
          return;
        }
        quoteId = targetQuoteId;
        year =
          quotes?.find((q) => q.id === targetQuoteId)?.startYear ??
          new Date().getFullYear();
      }
      await addLineman.mutateAsync({
        id: quoteId,
        data: {
          localId,
          year,
          targetMargin: Math.max(
            0.0001,
            marginFraction(defaultPriceVal, priceMode),
          ),
          toolingPerHour: 0,
          otConfigOverride: activeOt,
          crew: crewForCompute,
        },
      });
      toast({
        title: "Crew added to quote",
        description: `${totalWorkers} worker${
          totalWorkers === 1 ? "" : "s"
        } added as lineman line items.`,
      });
      setSaveOpen(false);
      setLocation(`/quotes/${quoteId}`);
    } catch (e) {
      toast({
        title: "Failed to save to quote",
        description: e instanceof Error ? e.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-[1500px] mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">
            Lineman Rate Builder
          </h1>
          <p className="text-muted-foreground mt-1">
            Build a crew, set the schedule and overtime rules, and compute fully
            burdened cost and sell rates for an IBEW local.
          </p>
        </div>
        <div className="flex gap-2">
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
          {user?.role !== "Viewer" && (
            <Button disabled={!canSaveToQuote} onClick={openSaveDialog}>
              <ClipboardList className="mr-2 h-4 w-4" /> Save to Quote
            </Button>
          )}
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
                  <SelectContent>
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
                      const baseWage =
                        (selectedLocal?.hourlyWage ?? 0) * c.wageFactor;
                      return (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium">
                            {c.label}
                            <span className="block text-xs text-muted-foreground">
                              ×{c.wageFactor.toFixed(2)} scale
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(baseWage)}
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
                {totalWorkers} worker{totalWorkers === 1 ? "" : "s"} on crew. Base
                wage = local scale × classification factor (managed in Union
                Locals &amp; Classifications).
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
                    value={schedule.weeks}
                    min="1"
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
            </CardHeader>
            <CardContent>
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

              <Card className="border-primary/40 bg-primary/5">
                <CardHeader>
                  <CardTitle>
                    Project Total ({schedule.weeks} wk
                    {schedule.weeks === 1 ? "" : "s"})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <ReadonlyStat
                    label="Cost"
                    value={formatCurrency(summary.projectCost)}
                  />
                  <ReadonlyStat
                    label="Revenue"
                    value={formatCurrency(summary.projectRevenue)}
                  />
                  <div className="flex items-center justify-between gap-2 rounded-md bg-background px-3 py-2 text-sm border">
                    <span className="font-semibold">Margin</span>
                    <span className="font-bold tabular-nums text-lg">
                      {formatCurrency(summary.projectMargin)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Cost figures (wages, fringes, burden) come from the server pricing
            engine using the selected local and global burden config. OT rules,
            pricing, and per diem are applied here for estimating. Estimate only —
            verify against the governing CBA and project terms before bidding.
          </p>
        </div>
      </div>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save crew to a quote</DialogTitle>
            <DialogDescription>
              Add the {totalWorkers} worker{totalWorkers === 1 ? "" : "s"} on
              this crew to a quote as lineman line items. Internal cost and margin
              stay off the customer-facing quote.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <ToggleGroup
              type="single"
              value={saveMode}
              onValueChange={(v) => {
                if (v === "existing" || v === "new") setSaveMode(v);
              }}
              className="grid grid-cols-2"
            >
              <ToggleGroupItem value="existing" disabled={(quotes?.length ?? 0) === 0}>
                Existing quote
              </ToggleGroupItem>
              <ToggleGroupItem value="new">New quote</ToggleGroupItem>
            </ToggleGroup>

            {saveMode === "existing" ? (
              <div className="space-y-1.5">
                <Label>Quote</Label>
                <Select
                  value={targetQuoteId != null ? String(targetQuoteId) : ""}
                  onValueChange={(v) => setTargetQuoteId(Number(v))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a quote" />
                  </SelectTrigger>
                  <SelectContent>
                    {(quotes ?? []).map((q) => (
                      <SelectItem key={q.id} value={String(q.id)}>
                        {q.quoteNumber} — {q.customer} · {q.project}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Crew lines are added to year {
                    quotes?.find((q) => q.id === targetQuoteId)?.startYear ??
                    new Date().getFullYear()
                  } of this quote.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Customer / Utility</Label>
                  <Input
                    value={newCustomer}
                    onChange={(e) => setNewCustomer(e.target.value)}
                    placeholder="e.g. Pacific Gas & Electric"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Project Name</Label>
                  <Input
                    value={newProject}
                    onChange={(e) => setNewProject(e.target.value)}
                    placeholder="e.g. Central Valley Reconductoring"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Start Date</Label>
                    <Input
                      type="date"
                      value={newStartDate}
                      onChange={(e) => setNewStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>End Date</Label>
                    <Input
                      type="date"
                      value={newEndDate}
                      onChange={(e) => setNewEndDate(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              The added lines use the default{" "}
              {priceMode === "markup" ? "markup" : "margin"} ({defaultPriceVal}%).
              Per-classification overrides and per diem from this builder are not
              carried onto the quote; adjust them on the quote's line items.
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSaveOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button onClick={handleSaveToQuote} disabled={saving}>
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ClipboardList className="mr-2 h-4 w-4" />
              )}
              {saveMode === "new" ? "Create & Add Crew" : "Add Crew to Quote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
