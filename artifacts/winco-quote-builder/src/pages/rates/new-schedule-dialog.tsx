import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCreateRateSchedule,
  useListRateSchedules,
  getRateSchedule,
  type RateScheduleItemInput,
} from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Loader2, Plus, Trash2, Wand2 } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

type Section = "mobdemob" | "weekly";
type DerivedOp = "multiply" | "divide";

const UNIT_OPTIONS = [
  "per_hour",
  "per_week",
  "per_day",
  "per_mile",
  "per_day_per_crew",
  "per_week_per_lineman",
  "per_event",
  "lump_sum",
];

interface DraftItem {
  uid: string;
  itemKey: string;
  label: string;
  section: Section;
  unit: string;
  derivedFromKey: string; // "" = entered
  derivedOp: DerivedOp;
  derivedFactor: string;
  escalator: string; // percent, e.g. "3" = 3%/yr
  values: Record<number, string>; // year -> entered rate (entered items only)
}

let uidSeq = 0;
function newUid(): string {
  uidSeq += 1;
  return `item-${uidSeq}-${Date.now()}`;
}

function blankItem(): DraftItem {
  return {
    uid: newUid(),
    itemKey: "",
    label: "",
    section: "weekly",
    unit: "per_hour",
    derivedFromKey: "",
    derivedOp: "multiply",
    derivedFactor: "",
    escalator: "",
    values: {},
  };
}

interface NewScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewScheduleDialog({ open, onOpenChange }: NewScheduleDialogProps) {
  const queryClient = useQueryClient();
  const createMutation = useCreateRateSchedule();
  const { data: schedules = [] } = useListRateSchedules({
    query: { queryKey: ["/api/rate-schedules"], enabled: open },
  });

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [active, setActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);

  const [startingPoint, setStartingPoint] = useState<"blank" | "copy">("blank");
  const [copySourceId, setCopySourceId] = useState<string>("");
  const [copyLoading, setCopyLoading] = useState(false);

  const thisYear = new Date().getFullYear();
  const [startYear, setStartYear] = useState(String(thisYear));
  const [yearCount, setYearCount] = useState("1");
  const [globalEscalator, setGlobalEscalator] = useState("");

  const [items, setItems] = useState<DraftItem[]>([]);

  useEffect(() => {
    if (open) {
      setName("");
      setDescription("");
      setActive(true);
      setIsDefault(false);
      setStartingPoint("blank");
      setCopySourceId("");
      setStartYear(String(thisYear));
      setYearCount("1");
      setGlobalEscalator("");
      setItems([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const years = useMemo(() => {
    const sy = parseInt(startYear, 10);
    const count = parseInt(yearCount, 10);
    if (!Number.isFinite(sy) || !Number.isFinite(count) || count < 1) return [];
    return Array.from({ length: Math.min(count, 30) }, (_, i) => sy + i);
  }, [startYear, yearCount]);

  // Copy the item structure (no values) from an existing schedule.
  async function loadCopyStructure(sourceId: string) {
    const id = parseInt(sourceId, 10);
    if (!Number.isFinite(id)) return;
    setCopyLoading(true);
    try {
      const detail = await getRateSchedule(id);
      const copied: DraftItem[] = detail.items.map((it) => ({
        uid: newUid(),
        itemKey: it.itemKey,
        label: it.label,
        section: (it.section as Section) ?? "weekly",
        unit: it.unit,
        derivedFromKey: it.derivedFromKey ?? "",
        derivedOp: (it.derivedOp as DerivedOp) ?? "multiply",
        derivedFactor: it.derivedFactor != null ? String(it.derivedFactor) : "",
        escalator: it.escalator != null ? String(it.escalator * 100) : "",
        values: {},
      }));
      setItems(copied);
      toast({
        title: "Structure copied",
        description: `Loaded ${copied.length} items from "${detail.name}". Fill in the rates below.`,
      });
    } catch (err) {
      toast({ title: "Couldn't copy structure", description: getErrorMessage(err), variant: "destructive" });
    } finally {
      setCopyLoading(false);
    }
  }

  function updateItem(uid: string, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((it) => (it.uid === uid ? { ...it, ...patch } : it)));
  }

  function setCellValue(uid: string, year: number, raw: string) {
    setItems((prev) =>
      prev.map((it) =>
        it.uid === uid ? { ...it, values: { ...it.values, [year]: raw } } : it,
      ),
    );
  }

  function addItem() {
    setItems((prev) => [...prev, blankItem()]);
  }

  function removeItem(uid: string) {
    setItems((prev) => prev.filter((it) => it.uid !== uid));
  }

  // Fill subsequent years from the first year's value using the per-item escalator %.
  function autoFillRow(it: DraftItem) {
    if (years.length === 0) return;
    const firstYear = years[0];
    const base = Number(it.values[firstYear]);
    const pct = Number(it.escalator);
    if (!Number.isFinite(base)) {
      toast({ title: "Enter the first-year rate first", variant: "destructive" });
      return;
    }
    const factor = 1 + (Number.isFinite(pct) ? pct : 0) / 100;
    const next: Record<number, string> = { [firstYear]: it.values[firstYear] };
    let running = base;
    for (let i = 1; i < years.length; i++) {
      running = running * factor;
      next[years[i]] = String(Math.round(running * 100) / 100);
    }
    updateItem(it.uid, { values: next });
  }

  // Seed mode: fill EVERY entered row's later years from its first-year value.
  // Each row uses its own escalator if set, otherwise the global escalator %.
  // Rows without a first-year value are skipped.
  function autoFillAll() {
    if (years.length < 2) {
      toast({ title: "Add a second year to apply an escalator.", variant: "destructive" });
      return;
    }
    const firstYear = years[0];
    const gPct = Number(globalEscalator);
    let filled = 0;
    setItems((prev) =>
      prev.map((it) => {
        if (it.derivedFromKey) return it;
        const base = Number(it.values[firstYear]);
        if (!Number.isFinite(base) || it.values[firstYear] == null || it.values[firstYear] === "")
          return it;
        const rowPct = Number(it.escalator);
        const pct = it.escalator.trim() && Number.isFinite(rowPct) ? rowPct : gPct;
        const factor = 1 + (Number.isFinite(pct) ? pct : 0) / 100;
        const next: Record<number, string> = { [firstYear]: it.values[firstYear] };
        let running = base;
        for (let i = 1; i < years.length; i++) {
          running = running * factor;
          next[years[i]] = String(Math.round(running * 100) / 100);
        }
        filled += 1;
        return { ...it, values: next };
      }),
    );
    toast({
      title: filled > 0 ? `Seeded ${filled} row${filled === 1 ? "" : "s"}` : "Nothing to seed",
      description:
        filled > 0
          ? "Later years filled from each row's first-year rate. Edit any cell to override."
          : "Enter a first-year rate on at least one entered row first.",
      variant: filled > 0 ? undefined : "destructive",
    });
  }

  // Live derived preview for a derived row's year value.
  function derivedPreview(it: DraftItem, year: number): number | null {
    if (!it.derivedFromKey) return null;
    const base = items.find((b) => b.itemKey === it.derivedFromKey);
    if (!base) return null;
    const baseVal = Number(base.values[year]);
    const factor = Number(it.derivedFactor);
    if (!Number.isFinite(baseVal) || !Number.isFinite(factor) || factor === 0) return null;
    return it.derivedOp === "divide" ? baseVal / factor : baseVal * factor;
  }

  const enteredKeys = useMemo(
    () => new Set(items.filter((i) => !i.derivedFromKey && i.itemKey.trim()).map((i) => i.itemKey.trim())),
    [items],
  );

  function validate(): string | null {
    if (!name.trim()) return "Enter a schedule name.";
    if (years.length === 0) return "Set a valid start year and at least one year of coverage.";
    if (items.length === 0) return "Add at least one item.";
    const keys = items.map((i) => i.itemKey.trim());
    if (keys.some((k) => !k)) return "Every item needs a key.";
    if (new Set(keys).size !== keys.length) return "Item keys must be unique.";
    if (items.some((i) => !i.label.trim())) return "Every item needs a label.";
    const entered = items.filter((i) => !i.derivedFromKey);
    if (entered.length === 0) return "Add at least one entered (non-derived) item.";
    for (const it of items) {
      if (it.derivedFromKey) {
        if (it.derivedFromKey === it.itemKey.trim())
          return `"${it.label || it.itemKey}" can't derive from itself.`;
        if (!enteredKeys.has(it.derivedFromKey) && !keys.includes(it.derivedFromKey))
          return `"${it.label || it.itemKey}" derives from an unknown item.`;
        if (!Number.isFinite(Number(it.derivedFactor)) || Number(it.derivedFactor) === 0)
          return `"${it.label || it.itemKey}" needs a non-zero factor.`;
      }
    }
    const anyValue = entered.some((it) =>
      years.some((y) => it.values[y] != null && it.values[y] !== "" && Number.isFinite(Number(it.values[y]))),
    );
    if (!anyValue) return "Enter at least one rate value.";
    return null;
  }

  async function handleCreate() {
    const err = validate();
    if (err) {
      toast({ title: "Can't create schedule yet", description: err, variant: "destructive" });
      return;
    }
    const payloadItems: RateScheduleItemInput[] = items.map((it, idx) => {
      const isDerived = !!it.derivedFromKey;
      const base: RateScheduleItemInput = {
        itemKey: it.itemKey.trim(),
        label: it.label.trim(),
        section: it.section,
        unit: it.unit.trim(),
        sortOrder: idx + 1,
        escalator: it.escalator.trim() ? Number(it.escalator) / 100 : null,
      };
      if (isDerived) {
        base.derivedFromKey = it.derivedFromKey;
        base.derivedOp = it.derivedOp;
        base.derivedFactor = Number(it.derivedFactor);
      } else {
        base.values = years
          .filter((y) => it.values[y] != null && it.values[y] !== "" && Number.isFinite(Number(it.values[y])))
          .map((y) => ({ year: y, rate: Number(it.values[y]) }));
      }
      return base;
    });

    try {
      await createMutation.mutateAsync({
        data: {
          name: name.trim(),
          description: description.trim() || undefined,
          active,
          isDefault,
          items: payloadItems,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-schedules"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-sets"] });
      toast({ title: "Schedule created", description: `"${name.trim()}" is ready to use.` });
      onOpenChange(false);
    } catch (e) {
      toast({ title: "Failed to create schedule", description: getErrorMessage(e), variant: "destructive" });
    }
  }

  const derivableBases = items.filter((i) => !i.derivedFromKey && i.itemKey.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] xl:max-w-[1200px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Rate Schedule</DialogTitle>
          <DialogDescription>
            Build a schedule from scratch or copy the item structure of an existing one, then enter
            rates per year. Derived rows are computed automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          {/* Settings */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="new-name">Name</Label>
              <Input
                id="new-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Winco Standard 2026-2030"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-desc">Description</Label>
              <Textarea
                id="new-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional"
                rows={1}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <div className="flex items-center justify-between gap-3 rounded-md border p-3 flex-1 min-w-[220px]">
              <div>
                <Label className="font-medium">Active</Label>
                <p className="text-xs text-muted-foreground">Available on new quotes.</p>
              </div>
              <Switch checked={active} onCheckedChange={setActive} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border p-3 flex-1 min-w-[220px]">
              <div>
                <Label className="font-medium">Default schedule</Label>
                <p className="text-xs text-muted-foreground">Clears the current default.</p>
              </div>
              <Switch checked={isDefault} onCheckedChange={setIsDefault} />
            </div>
          </div>

          {/* Starting point + year coverage */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Starting point</Label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant={startingPoint === "blank" ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setStartingPoint("blank");
                    setItems([]);
                  }}
                >
                  Blank
                </Button>
                <Button
                  type="button"
                  variant={startingPoint === "copy" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setStartingPoint("copy")}
                >
                  Copy structure
                </Button>
              </div>
              {startingPoint === "copy" && (
                <div className="flex items-center gap-2 pt-1">
                  <Select
                    value={copySourceId}
                    onValueChange={(v) => {
                      setCopySourceId(v);
                      loadCopyStructure(v);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Choose a schedule to copy items from" />
                    </SelectTrigger>
                    <SelectContent>
                      {schedules.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {copyLoading && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="new-start-year">Start year</Label>
                <Input
                  id="new-start-year"
                  type="number"
                  value={startYear}
                  onChange={(e) => setStartYear(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-year-count">Number of years</Label>
                <Input
                  id="new-year-count"
                  type="number"
                  min={1}
                  value={yearCount}
                  onChange={(e) => setYearCount(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Item editor */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Label className="text-base font-semibold">Items</Label>
              <div className="flex flex-wrap items-end gap-2">
                {years.length > 1 && (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="global-escalator" className="text-xs">
                        Escalator %/yr (all rows)
                      </Label>
                      <Input
                        id="global-escalator"
                        type="number"
                        step="0.1"
                        value={globalEscalator}
                        onChange={(e) => setGlobalEscalator(e.target.value)}
                        placeholder="3"
                        className="h-8 w-[120px]"
                      />
                    </div>
                    <Button type="button" variant="outline" size="sm" className="h-8" onClick={autoFillAll}>
                      <Wand2 className="mr-2 h-3.5 w-3.5" />
                      Seed all rows
                    </Button>
                  </>
                )}
                <Button type="button" variant="outline" size="sm" className="h-8" onClick={addItem}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add item
                </Button>
              </div>
            </div>
            {years.length > 1 && (
              <p className="text-xs text-muted-foreground">
                Enter each row's first-year rate, then "Seed all rows" fills later years from the
                escalator (a row's own escalator wins over the global rate). Edit any cell to override.
              </p>
            )}

            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground border rounded-md p-4">
                No items yet. Click "Add item" or copy a structure above.
              </p>
            ) : (
              <div className="space-y-4">
                {items.map((it) => {
                  const isDerived = !!it.derivedFromKey;
                  return (
                    <div key={it.uid} className="rounded-md border p-3 space-y-3">
                      <div className="grid gap-2 md:grid-cols-12 items-end">
                        <div className="md:col-span-3 space-y-1">
                          <Label className="text-xs">Label</Label>
                          <Input
                            value={it.label}
                            onChange={(e) => updateItem(it.uid, { label: e.target.value })}
                            placeholder="Lineman ST"
                          />
                        </div>
                        <div className="md:col-span-2 space-y-1">
                          <Label className="text-xs">Key</Label>
                          <Input
                            value={it.itemKey}
                            onChange={(e) =>
                              updateItem(it.uid, {
                                itemKey: e.target.value.replace(/\s+/g, "_").toLowerCase(),
                              })
                            }
                            placeholder="lineman_st"
                          />
                        </div>
                        <div className="md:col-span-2 space-y-1">
                          <Label className="text-xs">Section</Label>
                          <Select
                            value={it.section}
                            onValueChange={(v) => updateItem(it.uid, { section: v as Section })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="mobdemob">Mob/Demob</SelectItem>
                              <SelectItem value="weekly">Weekly</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="md:col-span-2 space-y-1">
                          <Label className="text-xs">Unit</Label>
                          <Select
                            value={it.unit}
                            onValueChange={(v) => updateItem(it.uid, { unit: v })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {UNIT_OPTIONS.map((u) => (
                                <SelectItem key={u} value={u}>
                                  {u.replace(/_/g, " ")}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="md:col-span-2 space-y-1">
                          <Label className="text-xs">Escalator %/yr</Label>
                          <Input
                            type="number"
                            step="0.1"
                            value={it.escalator}
                            onChange={(e) => updateItem(it.uid, { escalator: e.target.value })}
                            placeholder="3"
                          />
                        </div>
                        <div className="md:col-span-1 flex justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeItem(it.uid)}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>

                      {/* Derivation controls */}
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Label className="text-xs text-muted-foreground">Derived from</Label>
                        <Select
                          value={it.derivedFromKey || "none"}
                          onValueChange={(v) =>
                            updateItem(it.uid, { derivedFromKey: v === "none" ? "" : v })
                          }
                        >
                          <SelectTrigger className="h-8 w-[180px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">— Entered (not derived) —</SelectItem>
                            {derivableBases
                              .filter((b) => b.itemKey !== it.itemKey)
                              .map((b) => (
                                <SelectItem key={b.uid} value={b.itemKey}>
                                  {b.label || b.itemKey}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        {isDerived && (
                          <>
                            <Select
                              value={it.derivedOp}
                              onValueChange={(v) => updateItem(it.uid, { derivedOp: v as DerivedOp })}
                            >
                              <SelectTrigger className="h-8 w-[110px]">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="multiply">× multiply</SelectItem>
                                <SelectItem value="divide">÷ divide</SelectItem>
                              </SelectContent>
                            </Select>
                            <Input
                              type="number"
                              step="0.01"
                              value={it.derivedFactor}
                              onChange={(e) => updateItem(it.uid, { derivedFactor: e.target.value })}
                              placeholder="factor"
                              className="h-8 w-[100px]"
                            />
                          </>
                        )}
                        {!isDerived && years.length > 1 && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 ml-auto"
                            onClick={() => autoFillRow(it)}
                          >
                            <Wand2 className="mr-2 h-3.5 w-3.5" />
                            Auto-fill years
                          </Button>
                        )}
                      </div>

                      {/* Per-year value grid */}
                      {years.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-sm">
                            <thead>
                              <tr className="border-b">
                                {years.map((y) => (
                                  <th key={y} className="px-2 py-1 text-right font-medium whitespace-nowrap">
                                    {y}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                {years.map((y) => {
                                  if (isDerived) {
                                    const preview = derivedPreview(it, y);
                                    return (
                                      <td
                                        key={y}
                                        className="px-2 py-1 text-right font-mono text-gray-400 italic"
                                      >
                                        {preview != null ? formatCurrency(preview) : "—"}
                                      </td>
                                    );
                                  }
                                  return (
                                    <td key={y} className="px-1 py-1">
                                      <Input
                                        type="number"
                                        step="0.01"
                                        value={it.values[y] ?? ""}
                                        onChange={(e) => setCellValue(it.uid, y, e.target.value)}
                                        className="h-8 text-right font-mono"
                                      />
                                    </td>
                                  );
                                })}
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createMutation.isPending}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={createMutation.isPending}>
            {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create Schedule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
