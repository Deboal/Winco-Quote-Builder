import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  useUpdatePricingConfig,
  useUpdateBurdenConfig,
  useListConfigHistory,
  BurdenConfigUpdateWcBasis,
  type PricingConfig,
  type BurdenConfig,
  type AuditLog,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Pencil, History } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

const PRICING_QUERY_KEY = ["/api/config/pricing"];
const BURDEN_QUERY_KEY = ["/api/config/burden"];
const CONFIG_HISTORY_QUERY_KEY = ["/api/config/history"];

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

// Percentages are stored as decimal fractions (e.g. 0.062 = 6.2%) but shown
// and entered as percentages. Round to avoid float artifacts (6.200000001).
function toPct(value: number | null | undefined): number {
  return Math.round((value ?? 0) * 1e8) / 1e6;
}
function fromPct(value: number): number {
  return Math.round((value / 100) * 1e8) / 1e8;
}
function formatPct(value: number | null | undefined): string {
  return `${toPct(value).toFixed(2)}%`;
}

const WC_BASIS_LABELS: Record<string, string> = {
  straight_time: "Straight Time",
  gross: "Gross Wages",
};

// ---------------- Pricing Rules ----------------

const pricingSchema = z.object({
  annualInflation: z.coerce.number().min(0, "Must be 0 or greater").max(100, "Must be 100 or less"),
  perDiemDirectbillThreshold: z.coerce.number().min(0, "Must be 0 or greater"),
  weeklyPerDiemEnabled: z.boolean(),
  weeklyPerDiemDays: z.coerce.number().min(0, "Must be 0 or greater").max(7, "Must be 7 or less"),
});
type PricingFormValues = z.infer<typeof pricingSchema>;

function PricingRulesCard({ config, canEdit }: { config?: PricingConfig; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const updateMutation = useUpdatePricingConfig();

  const form = useForm<PricingFormValues>({
    resolver: zodResolver(pricingSchema),
    defaultValues: {
      annualInflation: toPct(config?.annualInflation),
      perDiemDirectbillThreshold: config?.perDiemDirectbillThreshold ?? 0,
      weeklyPerDiemEnabled: config?.weeklyPerDiemEnabled ?? true,
      weeklyPerDiemDays: config?.weeklyPerDiemDays ?? 7,
    },
  });

  useEffect(() => {
    if (editing) {
      form.reset({
        annualInflation: toPct(config?.annualInflation),
        perDiemDirectbillThreshold: config?.perDiemDirectbillThreshold ?? 0,
        weeklyPerDiemEnabled: config?.weeklyPerDiemEnabled ?? true,
        weeklyPerDiemDays: config?.weeklyPerDiemDays ?? 7,
      });
    }
  }, [editing, config, form]);

  async function onSubmit(values: PricingFormValues) {
    try {
      await updateMutation.mutateAsync({
        data: {
          annualInflation: fromPct(values.annualInflation),
          perDiemDirectbillThreshold: values.perDiemDirectbillThreshold,
          weeklyPerDiemEnabled: values.weeklyPerDiemEnabled,
          weeklyPerDiemDays: values.weeklyPerDiemDays,
        },
      });
      await queryClient.invalidateQueries({ queryKey: PRICING_QUERY_KEY });
      await queryClient.invalidateQueries({ queryKey: CONFIG_HISTORY_QUERY_KEY });
      toast({ title: "Pricing rules saved" });
      setEditing(false);
    } catch (err) {
      toast({ title: "Failed to save pricing rules", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>Pricing Rules</CardTitle>
        {canEdit && !editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="annualInflation"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Annual Inflation (%)</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" {...field} value={field.value as number} />
                    </FormControl>
                    <FormDescription>Yearly escalation applied to large-project cost basis.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="perDiemDirectbillThreshold"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Per Diem Direct-Bill Threshold ($)</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" {...field} value={field.value as number} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="weeklyPerDiemEnabled"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center gap-2 space-y-0">
                    <FormControl>
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-gray-300"
                        checked={field.value}
                        onChange={(e) => field.onChange(e.target.checked)}
                      />
                    </FormControl>
                    <FormLabel className="!mt-0">Include weekly per diem on auto-generated quotes</FormLabel>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="weeklyPerDiemDays"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Weekly Per Diem Days</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" min={0} max={7} {...field} value={field.value as number} />
                    </FormControl>
                    <FormDescription>Days of per diem billed per crew member each week (default 7).</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={updateMutation.isPending}>
                  Cancel
                </Button>
                <Button type="submit" disabled={updateMutation.isPending}>
                  {updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save Changes
                </Button>
              </div>
            </form>
          </Form>
        ) : (
          <div className="space-y-4">
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Annual Inflation</span>
              <span className="font-mono font-medium">{formatPct(config?.annualInflation)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Per Diem Direct-Bill Threshold</span>
              <span className="font-mono font-medium">{formatCurrency(config?.perDiemDirectbillThreshold)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Weekly Per Diem</span>
              <span className="font-mono font-medium">
                {(config?.weeklyPerDiemEnabled ?? true)
                  ? `On · ${config?.weeklyPerDiemDays ?? 7} days/wk`
                  : "Off"}
              </span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------- Burden Profile ----------------

const burdenSchema = z.object({
  ficaSs: z.coerce.number().min(0).max(100),
  ficaSsWageBase: z.coerce.number().min(0),
  ficaMed: z.coerce.number().min(0).max(100),
  futaEffective: z.coerce.number().min(0).max(100),
  sutaEffective: z.coerce.number().min(0).max(100),
  wcRate: z.coerce.number().min(0).max(100),
  wcBasis: z.enum(["straight_time", "gross"]),
  glPct: z.coerce.number().min(0).max(100),
  otherPct: z.coerce.number().min(0).max(100),
});
type BurdenFormValues = z.infer<typeof burdenSchema>;

const BURDEN_PCT_FIELDS: { name: keyof BurdenFormValues; label: string }[] = [
  { name: "ficaSs", label: "FICA Social Security (%)" },
  { name: "ficaMed", label: "FICA Medicare (%)" },
  { name: "futaEffective", label: "FUTA Effective (%)" },
  { name: "sutaEffective", label: "SUTA Effective (%)" },
  { name: "wcRate", label: "Workers Comp Rate (%)" },
  { name: "glPct", label: "General Liability (%)" },
  { name: "otherPct", label: "Other (%)" },
];

function toBurdenForm(config?: BurdenConfig): BurdenFormValues {
  return {
    ficaSs: toPct(config?.ficaSs),
    ficaSsWageBase: config?.ficaSsWageBase ?? 0,
    ficaMed: toPct(config?.ficaMed),
    futaEffective: toPct(config?.futaEffective),
    sutaEffective: toPct(config?.sutaEffective),
    wcRate: toPct(config?.wcRate),
    wcBasis: (config?.wcBasis ?? "straight_time") as BurdenFormValues["wcBasis"],
    glPct: toPct(config?.glPct),
    otherPct: toPct(config?.otherPct),
  };
}

function BurdenProfileCard({ config, canEdit }: { config?: BurdenConfig; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const updateMutation = useUpdateBurdenConfig();

  const form = useForm<BurdenFormValues>({
    resolver: zodResolver(burdenSchema),
    defaultValues: toBurdenForm(config),
  });

  useEffect(() => {
    if (editing) form.reset(toBurdenForm(config));
  }, [editing, config, form]);

  async function onSubmit(values: BurdenFormValues) {
    try {
      await updateMutation.mutateAsync({
        data: {
          ficaSs: fromPct(values.ficaSs),
          ficaSsWageBase: values.ficaSsWageBase,
          ficaMed: fromPct(values.ficaMed),
          futaEffective: fromPct(values.futaEffective),
          sutaEffective: fromPct(values.sutaEffective),
          wcRate: fromPct(values.wcRate),
          wcBasis: values.wcBasis as BurdenConfigUpdateWcBasis,
          glPct: fromPct(values.glPct),
          otherPct: fromPct(values.otherPct),
        },
      });
      await queryClient.invalidateQueries({ queryKey: BURDEN_QUERY_KEY });
      await queryClient.invalidateQueries({ queryKey: CONFIG_HISTORY_QUERY_KEY });
      toast({ title: "Burden profile saved" });
      setEditing(false);
    } catch (err) {
      toast({ title: "Failed to save burden profile", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>Burden Profile</CardTitle>
        {canEdit && !editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="ficaSs"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>FICA Social Security (%)</FormLabel>
                      <FormControl>
                        <Input type="number" step="0.0001" {...field} value={field.value as number} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="ficaSsWageBase"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>FICA SS Wage Base ($)</FormLabel>
                      <FormControl>
                        <Input type="number" step="0.01" {...field} value={field.value as number} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {BURDEN_PCT_FIELDS.filter((f) => f.name !== "ficaSs").map((f) => (
                  <FormField
                    key={f.name}
                    control={form.control}
                    name={f.name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{f.label}</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.0001" {...field} value={field.value as number} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
                <FormField
                  control={form.control}
                  name="wcBasis"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Workers Comp Basis</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="straight_time">Straight Time</SelectItem>
                          <SelectItem value="gross">Gross Wages</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={updateMutation.isPending}>
                  Cancel
                </Button>
                <Button type="submit" disabled={updateMutation.isPending}>
                  {updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save Changes
                </Button>
              </div>
            </form>
          </Form>
        ) : (
          <div className="space-y-2">
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">FICA Social Security</span>
              <span className="font-mono font-medium">{formatPct(config?.ficaSs)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">FICA SS Wage Base</span>
              <span className="font-mono font-medium">{formatCurrency(config?.ficaSsWageBase)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">FICA Medicare</span>
              <span className="font-mono font-medium">{formatPct(config?.ficaMed)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">FUTA Effective</span>
              <span className="font-mono font-medium">{formatPct(config?.futaEffective)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">SUTA Effective</span>
              <span className="font-mono font-medium">{formatPct(config?.sutaEffective)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Workers Comp Rate</span>
              <span className="font-mono font-medium">{formatPct(config?.wcRate)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Workers Comp Basis</span>
              <span className="font-mono font-medium">{WC_BASIS_LABELS[config?.wcBasis ?? "straight_time"]}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">General Liability</span>
              <span className="font-mono font-medium">{formatPct(config?.glPct)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Other</span>
              <span className="font-mono font-medium">{formatPct(config?.otherPct)}</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------- Change History ----------------

const CONFIG_LABELS: Record<string, string> = {
  pricing_config: "Pricing Rules",
  burden_config: "Burden Profile",
};

// Field formatting for the new-value snapshot stored in the audit log.
// Percentage fields are stored as decimal fractions; show them as percentages.
const PCT_KEYS = new Set([
  "annualInflation",
  "ficaSs",
  "ficaMed",
  "futaEffective",
  "sutaEffective",
  "wcRate",
  "glPct",
  "otherPct",
]);
const CURRENCY_KEYS = new Set(["perDiemDirectbillThreshold", "ficaSsWageBase"]);
const FIELD_LABELS: Record<string, string> = {
  annualInflation: "Annual Inflation",
  perDiemDirectbillThreshold: "Per Diem Direct-Bill Threshold",
  ficaSs: "FICA Social Security",
  ficaSsWageBase: "FICA SS Wage Base",
  ficaMed: "FICA Medicare",
  futaEffective: "FUTA Effective",
  sutaEffective: "SUTA Effective",
  wcRate: "Workers Comp Rate",
  wcBasis: "Workers Comp Basis",
  glPct: "General Liability",
  otherPct: "Other",
};
const HIDDEN_KEYS = new Set(["id", "effectiveDate"]);

function formatHistoryValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (key === "wcBasis") return WC_BASIS_LABELS[String(value)] ?? String(value);
  if (typeof value === "number") {
    if (PCT_KEYS.has(key)) return formatPct(value);
    if (CURRENCY_KEYS.has(key)) return formatCurrency(value);
    return String(value);
  }
  return String(value);
}

function parseNewValues(raw: string | null | undefined): [string, unknown][] {
  if (!raw) return [];
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return [];
    return Object.entries(obj).filter(([k]) => !HIDDEN_KEYS.has(k) && k in FIELD_LABELS);
  } catch {
    return [];
  }
}

function ChangeHistoryEntry({ entry }: { entry: AuditLog }) {
  const values = parseNewValues(entry.newValue);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-medium text-gray-900">
          {CONFIG_LABELS[entry.tableName] ?? entry.tableName}
        </span>
        <span className="text-xs text-gray-500 whitespace-nowrap">
          {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : ""}
        </span>
      </div>
      <div className="text-xs text-gray-500 mt-0.5">
        by {entry.userName || "System"}
      </div>
      {values.length > 0 && (
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
          {values.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3 text-sm">
              <span className="text-gray-600">{FIELD_LABELS[key]}</span>
              <span className="font-mono font-medium text-gray-900">
                {formatHistoryValue(key, value)}
              </span>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

function ChangeHistoryCard() {
  const { data: history, isLoading } = useListConfigHistory(
    {},
    { query: { queryKey: CONFIG_HISTORY_QUERY_KEY } },
  );

  return (
    <Card className="md:col-span-2">
      <CardHeader className="flex flex-row items-center gap-2 space-y-0">
        <History className="h-4 w-4 text-gray-500" />
        <CardTitle>Change History</CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : !history || history.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No changes recorded yet. Edits to pricing rules and the burden profile will appear here.
          </p>
        ) : (
          <ul className="divide-y">
            {history.map((entry) => (
              <ChangeHistoryEntry key={entry.id} entry={entry} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function ConfigTab({
  pricingConfig,
  burdenConfig,
  canEdit,
}: {
  pricingConfig?: PricingConfig;
  burdenConfig?: BurdenConfig;
  canEdit: boolean;
}) {
  return (
    <div className="grid md:grid-cols-2 gap-6 items-start">
      <PricingRulesCard config={pricingConfig} canEdit={canEdit} />
      <BurdenProfileCard config={burdenConfig} canEdit={canEdit} />
      <ChangeHistoryCard />
    </div>
  );
}
