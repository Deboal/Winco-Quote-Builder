import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useListLocalRateYears,
  useCreateLocalRateYear,
  useUpdateLocalRateYear,
  useDeleteLocalRateYear,
  useListClassifications,
  type LocalRateYear,
  type OtConfig,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Trash2, ChevronDown, ChevronRight, AlertTriangle } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { rateYearAfterEffectiveChange } from "./schedule-year";

const DEFAULT_OT_CONFIG: OtConfig = {
  mode: "daily",
  dailyReg: 8,
  otMult: 1.5,
  dailyDT: 16,
  dtMult: 2,
  satMult: 1.5,
  sunMult: 2,
  holMult: 2,
};

export interface DraftYear {
  key: string;
  id?: number;
  year: number;
  amfType: "flat" | "pct";
  amfAmount: number;
  uhealthType: "flat" | "pct";
  uhealthAmount: number;
  neapType: "flat" | "pct";
  neapAmount: number;
  uosheType: "flat" | "pct";
  uosheAmount: number;
  hra: number;
  lineco: number;
  ullmcc: number;
  nlmcc: number;
  uind: number;
  jatc: number;
  nebf: number;
  otConfig: OtConfig;
  roleWages: Record<number, number>;
  /** YYYY-MM-DD, or "" for a legacy schedule saved without a date. */
  effectiveDate: string;
  source: string;
  notes: string;
  verified: boolean;
  expanded: boolean;
}

/** Chronological order: dated schedules by effective date, undated (legacy) by year after. */
export function compareDrafts(a: DraftYear, b: DraftYear): number {
  if (a.effectiveDate && b.effectiveDate) {
    return a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : a.year - b.year;
  }
  if (a.effectiveDate) return -1;
  if (b.effectiveDate) return 1;
  return a.year - b.year;
}

export function scheduleLabel(d: { year: number; effectiveDate: string }): string {
  return d.effectiveDate
    ? `Effective ${d.effectiveDate} (rate year ${d.year})`
    : `Rate year ${d.year} (no effective date)`;
}

// Toggle fringes can be entered as either $/hr or % of gross wages.
const TOGGLE_FRINGES: {
  typeKey: keyof DraftYear;
  amountKey: keyof DraftYear;
  label: string;
}[] = [
  { typeKey: "amfType", amountKey: "amfAmount", label: "AMF" },
  { typeKey: "uhealthType", amountKey: "uhealthAmount", label: "UHEALTH" },
  { typeKey: "neapType", amountKey: "neapAmount", label: "NEAP" },
  { typeKey: "uosheType", amountKey: "uosheAmount", label: "UOSHE" },
];

// Always entered as $/hr worked.
const FIXED_DOLLAR_FRINGES: { name: keyof DraftYear; label: string }[] = [
  { name: "hra", label: "HRA ($/hr)" },
  { name: "lineco", label: "LINECO / Health & Welfare ($/hr)" },
  { name: "ullmcc", label: "ULLMCC ($/hr)" },
  { name: "nlmcc", label: "NLMCC ($/hr)" },
];

// Always entered as % of gross wages.
const FIXED_PCT_FRINGES: { name: keyof DraftYear; label: string }[] = [
  { name: "uind", label: "UIND (%)" },
  { name: "jatc", label: "JATC (%)" },
  { name: "nebf", label: "NEBF (%)" },
];

const OT_FIELDS: { name: keyof OtConfig; label: string; step?: string }[] = [
  { name: "dailyReg", label: "Daily Regular (hrs)", step: "0.5" },
  { name: "otMult", label: "OT Multiplier", step: "0.1" },
  { name: "dailyDT", label: "Daily DT Threshold (hrs)", step: "0.5" },
  { name: "dtMult", label: "DT Multiplier", step: "0.1" },
  { name: "satMult", label: "Saturday Multiplier", step: "0.1" },
  { name: "sunMult", label: "Sunday Multiplier", step: "0.1" },
  { name: "holMult", label: "Holiday Multiplier", step: "0.1" },
];

function toDraft(ry: LocalRateYear): DraftYear {
  const roleWages: Record<number, number> = {};
  for (const w of ry.roleWages) roleWages[w.classificationId] = w.hourlyWage;
  return {
    key: `ry-${ry.id}`,
    id: ry.id,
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
    otConfig: { ...DEFAULT_OT_CONFIG, ...(ry.otConfig ?? {}) },
    roleWages,
    effectiveDate: (ry.effectiveDate ?? "").slice(0, 10),
    source: ry.source ?? "",
    notes: ry.notes ?? "",
    verified: ry.verified ?? false,
    expanded: false,
  };
}

export function draftToRateYearInput(draft: DraftYear) {
  return {
    year: draft.year,
    amfType: draft.amfType,
    amfAmount: draft.amfAmount,
    uhealthType: draft.uhealthType,
    uhealthAmount: draft.uhealthAmount,
    neapType: draft.neapType,
    neapAmount: draft.neapAmount,
    uosheType: draft.uosheType,
    uosheAmount: draft.uosheAmount,
    hra: draft.hra,
    lineco: draft.lineco,
    ullmcc: draft.ullmcc,
    nlmcc: draft.nlmcc,
    uind: draft.uind,
    jatc: draft.jatc,
    nebf: draft.nebf,
    otConfig: draft.otConfig,
    verified: draft.verified,
    effectiveDate: draft.effectiveDate,
    source: draft.source,
    notes: draft.notes,
    roleWages: Object.entries(draft.roleWages).map(([cid, wage]) => ({
      classificationId: Number(cid),
      hourlyWage: wage,
    })),
  };
}

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

const num = (v: string) => (v === "" ? 0 : Number(v));

interface RateYearsSectionProps {
  /** Existing local id. Omit (with draftMode) when creating a new local. */
  localId?: number;
  /** When true, rate years are edited as drafts and saved by the parent on create. */
  draftMode?: boolean;
  /** Controlled drafts (draft mode only). */
  drafts?: DraftYear[];
  /** Called with the next drafts (draft mode only). */
  onDraftsChange?: (drafts: DraftYear[]) => void;
}

export function RateYearsSection({
  localId,
  draftMode = false,
  drafts: controlledDrafts,
  onDraftsChange,
}: RateYearsSectionProps) {
  const queryClient = useQueryClient();
  const ratesQueryKey = ["/api/locals", localId, "rate-years"];

  const { data: rateYears, isLoading } = useListLocalRateYears(localId ?? 0, {
    query: { queryKey: ratesQueryKey, enabled: !draftMode && !!localId },
  });
  const { data: classifications } = useListClassifications({
    query: { queryKey: ["/api/classifications"] },
  });

  const roles = useMemo(
    () =>
      (classifications ?? [])
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [classifications],
  );

  const [internalDrafts, setInternalDrafts] = useState<DraftYear[]>([]);
  const drafts = draftMode ? controlledDrafts ?? [] : internalDrafts;

  const setDrafts = useCallback(
    (updater: DraftYear[] | ((prev: DraftYear[]) => DraftYear[])) => {
      if (draftMode) {
        const next =
          typeof updater === "function"
            ? (updater as (prev: DraftYear[]) => DraftYear[])(controlledDrafts ?? [])
            : updater;
        onDraftsChange?.(next);
      } else {
        setInternalDrafts(updater);
      }
    },
    [draftMode, controlledDrafts, onDraftsChange],
  );

  useEffect(() => {
    if (!draftMode && rateYears) {
      setInternalDrafts(rateYears.map(toDraft));
    }
  }, [draftMode, rateYears]);

  const createMutation = useCreateLocalRateYear();
  const updateMutation = useUpdateLocalRateYear();
  const deleteMutation = useDeleteLocalRateYear();
  const [savingKey, setSavingKey] = useState<string | null>(null);

  function patchDraft(key: string, patch: Partial<DraftYear>) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }

  function patchOt(key: string, patch: Partial<OtConfig>) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === key ? { ...d, otConfig: { ...d.otConfig, ...patch } } : d,
      ),
    );
  }

  function patchRoleWage(key: string, classificationId: number, value: number) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === key
          ? { ...d, roleWages: { ...d.roleWages, [classificationId]: value } }
          : d,
      ),
    );
  }

  function addYear() {
    // Multiple schedules in the same year are allowed (mid-year transitions).
    const maxYear = drafts.reduce((m, d) => Math.max(m, d.year), 0);
    const nextYear = maxYear > 0 ? maxYear + 1 : new Date().getFullYear();
    const roleWages: Record<number, number> = {};
    for (const r of roles) roleWages[r.id] = 0;
    setDrafts((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}`,
        year: nextYear,
        amfType: "flat",
        amfAmount: 0,
        uhealthType: "flat",
        uhealthAmount: 0,
        neapType: "pct",
        neapAmount: 0,
        uosheType: "flat",
        uosheAmount: 0,
        hra: 0,
        lineco: 0,
        ullmcc: 0,
        nlmcc: 0,
        uind: 0,
        jatc: 0,
        nebf: 3,
        otConfig: { ...DEFAULT_OT_CONFIG },
        roleWages,
        effectiveDate: "",
        source: "",
        notes: "",
        verified: false,
        expanded: true,
      },
    ]);
  }

  async function saveYear(draft: DraftYear) {
    if (localId == null) return;
    if (!draft.effectiveDate) {
      toast({
        title: "Effective From date required",
        description: "Pick the date this wage schedule takes effect before saving.",
        variant: "destructive",
      });
      return;
    }
    const payload = {
      ...draftToRateYearInput(draft),
      roleWages: roles.map((r) => ({
        classificationId: r.id,
        hourlyWage: draft.roleWages[r.id] ?? 0,
      })),
    };
    setSavingKey(draft.key);
    try {
      if (draft.id) {
        await updateMutation.mutateAsync({ id: draft.id, data: payload });
      } else {
        await createMutation.mutateAsync({ id: localId, data: payload });
      }
      await queryClient.invalidateQueries({ queryKey: ratesQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["/api/locals"] });
      toast({ title: "Rate year saved", description: `${scheduleLabel(draft)} saved.` });
    } catch (err) {
      toast({
        title: "Failed to save rate year",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    } finally {
      setSavingKey(null);
    }
  }

  async function removeYear(draft: DraftYear) {
    if (!draft.id) {
      setDrafts((prev) => prev.filter((d) => d.key !== draft.key));
      return;
    }
    setSavingKey(draft.key);
    try {
      await deleteMutation.mutateAsync({ id: draft.id });
      await queryClient.invalidateQueries({ queryKey: ratesQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["/api/locals"] });
      toast({ title: "Rate year removed", description: `${scheduleLabel(draft)} deleted.` });
    } catch (err) {
      toast({
        title: "Failed to remove rate year",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Rate Schedules</h3>
          <p className="text-xs text-muted-foreground">
            Each wage schedule applies from its Effective From date until the next
            one. A year may hold several schedules (e.g. a mid-year raise).
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addYear}>
          <Plus className="mr-1 h-4 w-4" />
          Add Schedule
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
        </div>
      ) : drafts.length === 0 ? (
        <p className="text-sm text-muted-foreground rounded-md border border-dashed p-4 text-center">
          No rate years yet. Add a year to set per-role wages and fringes.
        </p>
      ) : (
        <div className="space-y-3">
          {drafts
            .slice()
            .sort(compareDrafts)
            .map((draft) => (
              <div key={draft.key} className="rounded-lg border bg-white">
                <div className="flex items-center justify-between gap-2 p-3">
                  <button
                    type="button"
                    className="flex items-center gap-2 text-left"
                    onClick={() => patchDraft(draft.key, { expanded: !draft.expanded })}
                  >
                    {draft.expanded ? (
                      <ChevronDown className="h-4 w-4 text-gray-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-gray-400" />
                    )}
                    <span className="font-semibold text-gray-900" data-testid={`text-schedule-label-${draft.key}`}>
                      {draft.effectiveDate ? `Effective ${draft.effectiveDate}` : `Year ${draft.year}`}
                    </span>
                    {draft.effectiveDate && (
                      <span className="text-xs text-muted-foreground">rate year {draft.year}</span>
                    )}
                    {!draft.effectiveDate && (
                      <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                        {draft.id ? "Legacy: no effective date" : "Effective date required"}
                      </span>
                    )}
                    {draft.verified && (
                      <span className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                        Verified
                      </span>
                    )}
                    {!draftMode && !draft.id && (
                      <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                        Unsaved
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    {!draftMode && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => saveYear(draft)}
                        disabled={savingKey === draft.key}
                      >
                        {savingKey === draft.key && (
                          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                        )}
                        Save
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeYear(draft)}
                      disabled={savingKey === draft.key}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </div>
                </div>

                {draft.expanded && (
                  <div className="space-y-4 border-t p-4">
                    {!draft.effectiveDate && (
                      <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {draft.id
                            ? "This legacy schedule has no Effective From date, so crew pricing cannot select it. Set the date the rates took effect and save."
                            : "Set the Effective From date before saving."}
                        </span>
                      </p>
                    )}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div>
                        <Label className="text-xs">Effective From</Label>
                        <Input
                          type="date"
                          data-testid={`input-effective-date-${draft.key}`}
                          value={draft.effectiveDate}
                          onChange={(e) => {
                            const v = e.target.value;
                            patchDraft(draft.key, {
                              effectiveDate: v,
                              year: rateYearAfterEffectiveChange(draft.year, draft.effectiveDate, v),
                            });
                          }}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Rate Year</Label>
                        <Input
                          type="number"
                          data-testid={`input-rate-year-${draft.key}`}
                          value={draft.year}
                          onChange={(e) =>
                            patchDraft(draft.key, { year: num(e.target.value) })
                          }
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Follows Effective From until you type a different year.
                        </p>
                      </div>
                      <div className="flex items-end gap-2 pb-2">
                        <Switch
                          id={`verified-${draft.key}`}
                          checked={draft.verified}
                          onCheckedChange={(v) => patchDraft(draft.key, { verified: v })}
                        />
                        <Label htmlFor={`verified-${draft.key}`} className="text-xs">
                          Verified against CBA
                        </Label>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs">Source</Label>
                        <Input
                          value={draft.source}
                          placeholder="e.g. Inside Wireman CBA, Article IV"
                          onChange={(e) => patchDraft(draft.key, { source: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Verification / Benefit Notes</Label>
                        <Textarea
                          rows={2}
                          value={draft.notes}
                          onChange={(e) => patchDraft(draft.key, { notes: e.target.value })}
                        />
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-gray-700 mb-2">
                        Role Wages ($/hr)
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {roles.map((r) => (
                          <div key={r.id}>
                            <Label className="text-xs">{r.label}</Label>
                            <Input
                              type="number"
                              step="0.01"
                              value={draft.roleWages[r.id] ?? 0}
                              onChange={(e) =>
                                patchRoleWage(draft.key, r.id, num(e.target.value))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-gray-700 mb-2">
                        Fringe Benefits
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {TOGGLE_FRINGES.map((f) => {
                          const type = draft[f.typeKey] as "flat" | "pct";
                          return (
                            <div key={f.typeKey} className="space-y-1">
                              <Label className="text-xs">
                                {f.label} {type === "pct" ? "(%)" : "($/hr)"}
                              </Label>
                              <div className="flex gap-1">
                                <Select
                                  value={type}
                                  onValueChange={(v) =>
                                    patchDraft(draft.key, {
                                      [f.typeKey]: v as "flat" | "pct",
                                    } as Partial<DraftYear>)
                                  }
                                >
                                  <SelectTrigger className="w-20 shrink-0">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="flat">$/hr</SelectItem>
                                    <SelectItem value="pct">%</SelectItem>
                                  </SelectContent>
                                </Select>
                                <Input
                                  type="number"
                                  step="0.0001"
                                  value={draft[f.amountKey] as number}
                                  onChange={(e) =>
                                    patchDraft(draft.key, {
                                      [f.amountKey]: num(e.target.value),
                                    } as Partial<DraftYear>)
                                  }
                                />
                              </div>
                            </div>
                          );
                        })}
                        {FIXED_DOLLAR_FRINGES.map((f) => (
                          <div key={f.name}>
                            <Label className="text-xs">{f.label}</Label>
                            <Input
                              type="number"
                              step="0.01"
                              value={draft[f.name] as number}
                              onChange={(e) =>
                                patchDraft(draft.key, {
                                  [f.name]: num(e.target.value),
                                } as Partial<DraftYear>)
                              }
                            />
                          </div>
                        ))}
                        {FIXED_PCT_FRINGES.map((f) => (
                          <div key={f.name}>
                            <Label className="text-xs">{f.label}</Label>
                            <Input
                              type="number"
                              step="0.0001"
                              value={draft[f.name] as number}
                              onChange={(e) =>
                                patchDraft(draft.key, {
                                  [f.name]: num(e.target.value),
                                } as Partial<DraftYear>)
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-gray-700 mb-2">
                        Overtime Configuration
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div>
                          <Label className="text-xs">OT Mode</Label>
                          <Select
                            value={draft.otConfig.mode}
                            onValueChange={(v) =>
                              patchOt(draft.key, { mode: v as OtConfig["mode"] })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="daily">Daily</SelectItem>
                              <SelectItem value="weekly40">Weekly (40 hrs)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {OT_FIELDS.map((f) => (
                          <div key={f.name}>
                            <Label className="text-xs">{f.label}</Label>
                            <Input
                              type="number"
                              step={f.step}
                              value={draft.otConfig[f.name] as number}
                              onChange={(e) =>
                                patchOt(draft.key, {
                                  [f.name]: num(e.target.value),
                                } as Partial<OtConfig>)
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
