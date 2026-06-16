import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  useCreateRateSet,
  useUpdateRateSet,
  useDeleteRateSet,
  useCloneRateSet,
  usePreviewRateSet,
  type RateSet,
  type RateSchedule,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Loader2, Pencil, Plus, Star, Copy, Trash2, Eye } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { formatCurrency } from "@/lib/utils";

const RATE_SETS_QUERY_KEY = ["/api/rate-sets"];

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

const rateSetSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required"),
    description: z.string().trim().optional(),
    method: z.enum(["schedule", "escalator"]),
    pricingPath: z.enum(["standard", "large_project"]),
    scheduleId: z.coerce.number().int().optional(),
    baseYear: z.coerce.number().int().min(2000).max(2100).optional(),
    annualRate: z.coerce.number().min(0).max(1).optional(),
    appliesMargin: z.boolean(),
    active: z.boolean(),
    isDefault: z.boolean(),
    sortOrder: z.coerce.number().int(),
  })
  .superRefine((val, ctx) => {
    if (val.method === "schedule" && !val.scheduleId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scheduleId"],
        message: "Pick the rate schedule this set delegates to",
      });
    }
    if (val.method === "escalator") {
      if (val.baseYear == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["baseYear"],
          message: "Base year is required for escalator sets",
        });
      }
      if (val.annualRate == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["annualRate"],
          message: "Annual rate is required for escalator sets",
        });
      }
    }
  });
type RateSetFormValues = z.infer<typeof rateSetSchema>;

function RateSetForm({
  set,
  schedules,
  onDone,
  onCancel,
}: {
  set?: RateSet;
  schedules: RateSchedule[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const createMutation = useCreateRateSet();
  const updateMutation = useUpdateRateSet();
  const isPending = createMutation.isPending || updateMutation.isPending;

  const form = useForm<RateSetFormValues>({
    resolver: zodResolver(rateSetSchema),
    defaultValues: {
      name: set?.name ?? "",
      description: set?.description ?? "",
      method: (set?.method as "schedule" | "escalator") ?? "schedule",
      pricingPath: (set?.pricingPath as "standard" | "large_project") ?? "standard",
      scheduleId: set?.scheduleId ?? undefined,
      baseYear: set?.baseYear ?? undefined,
      annualRate: set?.annualRate ?? undefined,
      appliesMargin: set?.appliesMargin ?? false,
      active: set?.active ?? true,
      isDefault: set?.isDefault ?? false,
      sortOrder: set?.sortOrder ?? 0,
    },
  });

  const method = form.watch("method");

  async function onSubmit(values: RateSetFormValues) {
    const data = {
      name: values.name.trim(),
      description: values.description?.trim() || undefined,
      method: values.method,
      pricingPath: values.pricingPath,
      scheduleId: values.method === "schedule" ? values.scheduleId : null,
      baseYear: values.method === "escalator" ? values.baseYear : null,
      annualRate: values.method === "escalator" ? values.annualRate : null,
      appliesMargin: values.appliesMargin,
      active: values.active,
      isDefault: values.isDefault,
      sortOrder: values.sortOrder,
    };
    try {
      if (set) {
        await updateMutation.mutateAsync({ id: set.id, data });
      } else {
        await createMutation.mutateAsync({
          data: {
            name: data.name,
            description: data.description,
            method: data.method,
            pricingPath: data.pricingPath,
            scheduleId: data.scheduleId ?? undefined,
            baseYear: data.baseYear ?? undefined,
            annualRate: data.annualRate ?? undefined,
            appliesMargin: data.appliesMargin,
            active: data.active,
            isDefault: data.isDefault,
            sortOrder: data.sortOrder,
          },
        });
      }
      await queryClient.invalidateQueries({ queryKey: RATE_SETS_QUERY_KEY });
      toast({ title: set ? "Rate set saved" : "Rate set added" });
      onDone();
    } catch (err) {
      toast({ title: "Failed to save rate set", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 rounded-md border bg-gray-50 p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input placeholder="e.g. Standard Winco" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Description</FormLabel>
                <FormControl>
                  <Input placeholder="Optional" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="method"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Method</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="schedule">Schedule (looks up a rate schedule)</SelectItem>
                    <SelectItem value="escalator">Escalator (base × inflation)</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="pricingPath"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Pricing Path</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="large_project">Large Project</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          {method === "schedule" && (
            <FormField
              control={form.control}
              name="scheduleId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Rate Schedule</FormLabel>
                  <Select
                    value={field.value != null ? String(field.value) : undefined}
                    onValueChange={(v) => field.onChange(parseInt(v, 10))}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select schedule…" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {schedules.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>
                          {s.name}
                          {s.isDefault ? " (default)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          {method === "escalator" && (
            <>
              <FormField
                control={form.control}
                name="baseYear"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Base Year</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" {...field} value={field.value ?? ""} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="annualRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Annual Rate (fraction, e.g. 0.05)</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.001" {...field} value={field.value ?? ""} />
                    </FormControl>
                    <FormDescription>0.05 = 5% annual escalation from the base year.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </>
          )}
          <FormField
            control={form.control}
            name="sortOrder"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Sort Order</FormLabel>
                <FormControl>
                  <Input type="number" step="1" {...field} value={field.value as number} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <FormField
            control={form.control}
            name="appliesMargin"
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
                <FormLabel className="!mt-0">Applies per-quote margin</FormLabel>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="active"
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
                <FormLabel className="!mt-0">Active</FormLabel>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="isDefault"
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
                <FormLabel className="!mt-0">Set as default</FormLabel>
              </FormItem>
            )}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={isPending}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {set ? "Save Changes" : "Add Rate Set"}
          </Button>
        </div>
      </form>
    </Form>
  );
}

export function RateSetsTab({
  rateSets,
  schedules,
  canEdit,
}: {
  rateSets: RateSet[];
  schedules: RateSchedule[];
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const updateMutation = useUpdateRateSet();
  const deleteMutation = useDeleteRateSet();
  const cloneMutation = useCloneRateSet();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const sorted = [...rateSets].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const scheduleName = (id: number | null | undefined) =>
    id == null ? null : (schedules.find((s) => s.id === id)?.name ?? `#${id}`);

  async function setDefault(set: RateSet) {
    try {
      await updateMutation.mutateAsync({ id: set.id, data: { isDefault: true } });
      await queryClient.invalidateQueries({ queryKey: RATE_SETS_QUERY_KEY });
      toast({ title: `${set.name} set as default` });
    } catch (err) {
      toast({ title: "Failed to set default", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  async function clone(set: RateSet) {
    try {
      await cloneMutation.mutateAsync({ id: set.id, data: { name: `${set.name} (copy)` } });
      await queryClient.invalidateQueries({ queryKey: RATE_SETS_QUERY_KEY });
      toast({ title: `${set.name} cloned` });
    } catch (err) {
      toast({ title: "Failed to clone", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  async function remove(set: RateSet) {
    if (!window.confirm(`Delete rate set "${set.name}"? This can't be undone.`)) return;
    try {
      await deleteMutation.mutateAsync({ id: set.id });
      await queryClient.invalidateQueries({ queryKey: RATE_SETS_QUERY_KEY });
      toast({ title: `${set.name} deleted` });
    } catch (err) {
      toast({ title: "Failed to delete", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>Rate Sets</CardTitle>
          <CardDescription>
            The selectable pricing methods offered on each quote (Standard Winco, Large Project, Brink, …). A
            schedule set looks up a rate schedule; an escalator set grows a base cost by an annual rate.
          </CardDescription>
        </div>
        {canEdit && !adding && editingId === null && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-2 h-3.5 w-3.5" /> Add Rate Set
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {adding && (
          <RateSetForm
            schedules={schedules}
            onDone={() => setAdding(false)}
            onCancel={() => setAdding(false)}
          />
        )}
        {sorted.length === 0 && !adding ? (
          <p className="text-muted-foreground">No rate sets configured.</p>
        ) : (
          <ul className="divide-y border rounded-md">
            {sorted.map((set) =>
              editingId === set.id ? (
                <li key={set.id} className="p-4">
                  <RateSetForm
                    set={set}
                    schedules={schedules}
                    onDone={() => setEditingId(null)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              ) : (
                <li key={set.id} className="p-4">
                  <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{set.name}</span>
                      {set.isDefault && (
                        <span className="px-2 py-0.5 bg-primary/10 text-primary rounded text-xs font-bold">DEFAULT</span>
                      )}
                      {!set.active && (
                        <span className="px-2 py-0.5 bg-gray-200 text-gray-600 rounded text-xs font-bold">INACTIVE</span>
                      )}
                      <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded text-xs">
                        {set.method === "escalator" ? "Escalator" : "Schedule"}
                      </span>
                      <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded text-xs">
                        {set.pricingPath === "large_project" ? "Large Project" : "Standard"}
                      </span>
                    </div>
                    <div className="text-sm text-muted-foreground mt-0.5">
                      {set.method === "schedule"
                        ? `Schedule: ${scheduleName(set.scheduleId) ?? "—"}`
                        : `Base ${set.baseYear ?? "—"} × ${((set.annualRate ?? 0) * 100).toFixed(1)}%/yr`}
                      {set.appliesMargin ? " · applies margin" : ""}
                      {set.description ? ` · ${set.description}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPreviewId((cur) => (cur === set.id ? null : set.id))}
                    >
                      <Eye className="mr-1 h-3.5 w-3.5" />
                      {previewId === set.id ? "Hide" : "Preview"}
                    </Button>
                    {canEdit && (
                      <>
                        {!set.isDefault && (
                          <Button variant="ghost" size="sm" onClick={() => setDefault(set)} disabled={updateMutation.isPending}>
                            <Star className="mr-1 h-3.5 w-3.5" /> Default
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => clone(set)} disabled={cloneMutation.isPending}>
                          <Copy className="mr-1 h-3.5 w-3.5" /> Clone
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setEditingId(set.id)}>
                          <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                        </Button>
                        {!set.isDefault && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:text-red-700"
                            onClick={() => remove(set)}
                            disabled={deleteMutation.isPending}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  </div>
                  {previewId === set.id && <RateSetPreview rateSetId={set.id} />}
                </li>
              ),
            )}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RateSetPreview({ rateSetId }: { rateSetId: number }) {
  const { data, isLoading, isError, error } = usePreviewRateSet(rateSetId);

  if (isLoading) {
    return (
      <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Resolving rates…
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="mt-3 text-sm text-red-600">
        Failed to load preview{error ? `: ${getErrorMessage(error)}` : ""}.
      </div>
    );
  }

  const isEscalator = data.method === "escalator";

  return (
    <div className="mt-3 rounded-md border bg-muted/30 p-3">
      {data.note && <p className="mb-2 text-xs text-muted-foreground">{data.note}</p>}
      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rates to preview.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-1 pr-4 font-medium">Item</th>
                {data.years.map((year) => (
                  <th key={year} className="py-1 px-2 text-right font-medium">
                    {year}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.itemKey} className="border-b last:border-0">
                  <td className="py-1 pr-4">{row.label}</td>
                  {row.values.map((cell) => (
                    <td key={cell.year} className="py-1 px-2 text-right tabular-nums">
                      {cell.missing || cell.rate == null ? (
                        <span className="text-amber-600">—</span>
                      ) : isEscalator ? (
                        `${cell.rate.toFixed(4)}×`
                      ) : (
                        formatCurrency(cell.rate)
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
