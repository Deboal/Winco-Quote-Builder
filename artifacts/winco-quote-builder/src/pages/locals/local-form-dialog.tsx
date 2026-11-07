import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  useCreateLocal,
  useUpdateLocal,
  type Local,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  RateYearsSection,
  draftToRateYearInput,
  type DraftYear,
} from "./rate-years-section";

const otConfigSchema = z.object({
  mode: z.enum(["daily", "weekly40"]),
  dailyReg: z.coerce.number().min(0),
  otMult: z.coerce.number().min(0),
  dailyDT: z.coerce.number().min(0),
  dtMult: z.coerce.number().min(0),
  satMult: z.coerce.number().min(0),
  sunMult: z.coerce.number().min(0),
  holMult: z.coerce.number().min(0),
});

const localSchema = z.object({
  localNumber: z.string().min(1, "Local number is required"),
  name: z.string().min(1, "Name is required"),
  region: z.string(),
  agreement: z.string(),
  hourlyWage: z.coerce.number().min(0, "Must be 0 or greater"),
  amfType: z.enum(["flat", "pct"]),
  amfAmount: z.coerce.number().min(0),
  uhealthType: z.enum(["flat", "pct"]),
  uhealthAmount: z.coerce.number().min(0),
  neapType: z.enum(["flat", "pct"]),
  neapAmount: z.coerce.number().min(0),
  uosheType: z.enum(["flat", "pct"]),
  uosheAmount: z.coerce.number().min(0),
  hra: z.coerce.number().min(0),
  lineco: z.coerce.number().min(0),
  ullmcc: z.coerce.number().min(0),
  nlmcc: z.coerce.number().min(0),
  uind: z.coerce.number().min(0),
  jatc: z.coerce.number().min(0),
  nebf: z.coerce.number().min(0),
  otConfig: otConfigSchema,
  verified: z.boolean(),
  effectiveDate: z.string(),
  source: z.string(),
  notes: z.string(),
});

type LocalFormValues = z.infer<typeof localSchema>;

const DEFAULT_OT_CONFIG: LocalFormValues["otConfig"] = {
  mode: "daily",
  dailyReg: 8,
  otMult: 1.5,
  dailyDT: 16,
  dtMult: 2,
  satMult: 1.5,
  sunMult: 2,
  holMult: 2,
};

const EMPTY_VALUES: LocalFormValues = {
  localNumber: "",
  name: "",
  region: "",
  agreement: "",
  hourlyWage: 0,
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
  otConfig: DEFAULT_OT_CONFIG,
  verified: false,
  effectiveDate: "",
  source: "",
  notes: "",
};

function toFormValues(local: Local): LocalFormValues {
  return {
    localNumber: local.localNumber ?? "",
    name: local.name ?? "",
    region: local.region ?? "",
    agreement: local.agreement ?? "",
    hourlyWage: local.hourlyWage ?? 0,
    amfType: local.amfType ?? "flat",
    amfAmount: local.amfAmount ?? 0,
    uhealthType: local.uhealthType ?? "flat",
    uhealthAmount: local.uhealthAmount ?? 0,
    neapType: local.neapType ?? "pct",
    neapAmount: local.neapAmount ?? 0,
    uosheType: local.uosheType ?? "flat",
    uosheAmount: local.uosheAmount ?? 0,
    hra: local.hra ?? 0,
    lineco: local.lineco ?? 0,
    ullmcc: local.ullmcc ?? 0,
    nlmcc: local.nlmcc ?? 0,
    uind: local.uind ?? 0,
    jatc: local.jatc ?? 0,
    nebf: local.nebf ?? 3,
    otConfig: { ...DEFAULT_OT_CONFIG, ...(local.otConfig ?? {}) },
    verified: local.verified ?? false,
    effectiveDate: (local.effectiveDate ?? "").slice(0, 10),
    source: local.source ?? "",
    notes: local.notes ?? "",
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

interface LocalFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  local: Local | null;
}

const NUMBER_FIELDS: { name: keyof LocalFormValues; label: string; step?: string }[] = [
  { name: "hourlyWage", label: "Base Wage ($/hr)", step: "0.01" },
  { name: "hra", label: "HRA ($/hr)", step: "0.01" },
  { name: "lineco", label: "LINECO / Health & Welfare ($/hr)", step: "0.01" },
  { name: "ullmcc", label: "ULLMCC ($/hr)", step: "0.01" },
  { name: "nlmcc", label: "NLMCC ($/hr)", step: "0.01" },
  { name: "uind", label: "UIND (%)", step: "0.0001" },
  { name: "jatc", label: "JATC (%)", step: "0.0001" },
  { name: "nebf", label: "NEBF (%)", step: "0.0001" },
];

// Toggle fringes accept either $/hr or % of gross wages.
const TOGGLE_FRINGES: {
  typeKey: "amfType" | "uhealthType" | "neapType" | "uosheType";
  amountKey: "amfAmount" | "uhealthAmount" | "neapAmount" | "uosheAmount";
  label: string;
}[] = [
  { typeKey: "amfType", amountKey: "amfAmount", label: "AMF" },
  { typeKey: "uhealthType", amountKey: "uhealthAmount", label: "UHEALTH" },
  { typeKey: "neapType", amountKey: "neapAmount", label: "NEAP" },
  { typeKey: "uosheType", amountKey: "uosheAmount", label: "UOSHE" },
];

const OT_NUMBER_FIELDS: { name: keyof LocalFormValues["otConfig"]; label: string; step?: string }[] = [
  { name: "dailyReg", label: "Daily Regular (hrs)", step: "0.5" },
  { name: "otMult", label: "OT Multiplier", step: "0.1" },
  { name: "dailyDT", label: "Daily DT Threshold (hrs)", step: "0.5" },
  { name: "dtMult", label: "DT Multiplier", step: "0.1" },
  { name: "satMult", label: "Saturday Multiplier", step: "0.1" },
  { name: "sunMult", label: "Sunday Multiplier", step: "0.1" },
  { name: "holMult", label: "Holiday Multiplier", step: "0.1" },
];

export function LocalFormDialog({ open, onOpenChange, local }: LocalFormDialogProps) {
  const queryClient = useQueryClient();
  const isEdit = !!local;

  const form = useForm<LocalFormValues>({
    resolver: zodResolver(localSchema),
    defaultValues: EMPTY_VALUES,
  });

  const [rateYearDrafts, setRateYearDrafts] = useState<DraftYear[]>([]);

  useEffect(() => {
    if (open) {
      form.reset(local ? toFormValues(local) : EMPTY_VALUES);
      setRateYearDrafts([]);
    }
  }, [open, local, form]);

  const createMutation = useCreateLocal();
  const updateMutation = useUpdateLocal();
  const isSaving = createMutation.isPending || updateMutation.isPending;

  async function onSubmit(values: LocalFormValues) {
    const payload = {
      ...values,
      region: values.region.trim() || undefined,
      agreement: values.agreement.trim() || undefined,
      effectiveDate: values.effectiveDate.trim() || undefined,
      source: values.source.trim() || undefined,
      notes: values.notes.trim() || undefined,
    };
    try {
      if (isEdit && local) {
        await updateMutation.mutateAsync({ id: local.id, data: payload });
        toast({ title: "Local updated", description: `Local ${values.localNumber} saved.` });
      } else {
        const undated = rateYearDrafts.filter((d) => !d.effectiveDate);
        if (undated.length > 0) {
          toast({
            title: "Effective From date required",
            description: `Set an Effective From date on ${undated.length} wage schedule${undated.length === 1 ? "" : "s"} before creating this local.`,
            variant: "destructive",
          });
          return;
        }
        await createMutation.mutateAsync({
          data: {
            ...payload,
            rateYears: rateYearDrafts.map(draftToRateYearInput),
          },
        });
        const yearCount = rateYearDrafts.length;
        toast({
          title: "Local created",
          description:
            yearCount > 0
              ? `Local ${values.localNumber} added with ${yearCount} rate year${yearCount === 1 ? "" : "s"}.`
              : `Local ${values.localNumber} added.`,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/locals"] });
      onOpenChange(false);
    } catch (err) {
      toast({
        title: isEdit ? "Failed to update local" : "Failed to create local",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit Local ${local?.localNumber}` : "Add Union Local"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update the wage agreement, fringe benefits, and overtime rules for this local."
              : "Create a new local union rate agreement with wages and fringe benefits."}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="localNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Local Number *</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. 125" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name *</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. IBEW Local 125" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="region"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Region</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. Pacific Northwest" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="agreement"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Agreement</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. Outside Line Agreement" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-gray-900">Wages & Fringe Benefits</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {NUMBER_FIELDS.map((f) => (
                  <FormField
                    key={f.name}
                    control={form.control}
                    name={f.name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{f.label}</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step={f.step}
                            {...field}
                            value={field.value as number}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {TOGGLE_FRINGES.map((f) => {
                  const type = form.watch(f.typeKey);
                  return (
                    <div key={f.typeKey} className="grid grid-cols-3 gap-2">
                      <FormField
                        control={form.control}
                        name={f.typeKey}
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{f.label} Type</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="flat">$/hr</SelectItem>
                                <SelectItem value="pct">%</SelectItem>
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name={f.amountKey}
                        render={({ field }) => (
                          <FormItem className="col-span-2">
                            <FormLabel>
                              {f.label} {type === "pct" ? "(%)" : "($/hr)"}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                step="0.0001"
                                {...field}
                                value={field.value as number}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-gray-900">Overtime Configuration</h3>
              <FormField
                control={form.control}
                name="otConfig.mode"
                render={({ field }) => (
                  <FormItem className="md:w-1/3">
                    <FormLabel>OT Mode</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="daily">Daily</SelectItem>
                        <SelectItem value="weekly40">Weekly (40 hrs)</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {OT_NUMBER_FIELDS.map((f) => (
                  <FormField
                    key={f.name}
                    control={form.control}
                    name={`otConfig.${f.name}` as const}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{f.label}</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step={f.step}
                            {...field}
                            value={field.value as number}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-gray-900">Metadata</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="effectiveDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Effective Date</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="source"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Source</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. 2025 wage sheet" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes</FormLabel>
                    <FormControl>
                      <Textarea rows={3} placeholder="Optional notes about this local…" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="verified"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                    <div className="space-y-0.5">
                      <FormLabel>Verified</FormLabel>
                      <FormDescription>Mark this local's rates as verified.</FormDescription>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>

            {isEdit && local ? (
              <div className="border-t pt-4">
                <RateYearsSection localId={local.id} />
              </div>
            ) : (
              <div className="border-t pt-4">
                <RateYearsSection
                  draftMode
                  drafts={rateYearDrafts}
                  onDraftsChange={setRateYearDrafts}
                />
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEdit ? "Save Changes" : "Create Local"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
