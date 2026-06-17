import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  useUpdateLargeProjectCostBasis,
  useCreateMarginTier,
  useUpdateMarginTier,
  useDeleteMarginTier,
  type LargeProjectCostBasis,
  type MarginTier,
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
import { Loader2, Pencil, Plus, Star, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

const COST_BASIS_QUERY_KEY = ["/api/large-project/cost-basis"];
const MARGIN_TIERS_QUERY_KEY = ["/api/margin-tiers"];

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

// Margins are stored as decimal fractions (0.125 = 12.5%) but shown and entered
// as percentages. Round to avoid float artifacts (12.5000001).
function toPct(value: number | null | undefined): number {
  return Math.round((value ?? 0) * 1e8) / 1e6;
}
function fromPct(value: number): number {
  return Math.round((value / 100) * 1e8) / 1e8;
}
function formatPct(value: number | null | undefined): string {
  return `${toPct(value).toFixed(2)}%`;
}

// ---------------- Cost Basis ----------------

const costBasisSchema = z.object({
  hourlyCost: z.coerce.number().min(0, "Must be 0 or greater"),
  weeklyCost: z.coerce.number().min(0, "Must be 0 or greater"),
  baseYear: z.coerce.number().int().min(2000, "Enter a valid year").max(2100, "Enter a valid year"),
  costBasisAsOf: z.string().optional(),
  basisNote: z.string().optional(),
});
type CostBasisFormValues = z.infer<typeof costBasisSchema>;

function CostBasisCard({ basis, canEdit }: { basis: LargeProjectCostBasis; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const updateMutation = useUpdateLargeProjectCostBasis();

  const form = useForm<CostBasisFormValues>({
    resolver: zodResolver(costBasisSchema),
    defaultValues: {
      hourlyCost: basis.hourlyCost,
      weeklyCost: basis.weeklyCost,
      baseYear: basis.baseYear,
      costBasisAsOf: basis.costBasisAsOf ?? "",
      basisNote: basis.basisNote ?? "",
    },
  });

  useEffect(() => {
    if (editing) {
      form.reset({
        hourlyCost: basis.hourlyCost,
        weeklyCost: basis.weeklyCost,
        baseYear: basis.baseYear,
        costBasisAsOf: basis.costBasisAsOf ?? "",
        basisNote: basis.basisNote ?? "",
      });
    }
  }, [editing, basis, form]);

  async function onSubmit(values: CostBasisFormValues) {
    try {
      await updateMutation.mutateAsync({
        id: basis.id,
        data: {
          hourlyCost: values.hourlyCost,
          weeklyCost: values.weeklyCost,
          baseYear: values.baseYear,
          costBasisAsOf: values.costBasisAsOf?.trim() ? values.costBasisAsOf : null,
          basisNote: values.basisNote?.trim() ? values.basisNote.trim() : null,
        },
      });
      await queryClient.invalidateQueries({ queryKey: COST_BASIS_QUERY_KEY });
      toast({ title: `${basis.aircraftName} cost basis saved` });
      setEditing(false);
    } catch (err) {
      toast({ title: "Failed to save cost basis", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>{basis.aircraftName}</CardTitle>
          <CardDescription>Base Year {basis.baseYear}</CardDescription>
        </div>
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
                name="hourlyCost"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hourly Cost ($)</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" {...field} value={field.value as number} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="weeklyCost"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Weekly Cost ($)</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" {...field} value={field.value as number} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="baseYear"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Base Year</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" {...field} value={field.value as number} />
                    </FormControl>
                    <FormDescription>Year the cost basis applies to; inflation escalates from here.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="costBasisAsOf"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Cost basis as of</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} value={(field.value as string) ?? ""} />
                    </FormControl>
                    <FormDescription>Internal only — the date these costs were captured. Never shown to customers.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="basisNote"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Basis note</FormLabel>
                    <FormControl>
                      <Input {...field} value={(field.value as string) ?? ""} placeholder="e.g. Q1 2026 vendor quote" />
                    </FormControl>
                    <FormDescription>Internal only — context for where these costs came from. Never shown to customers.</FormDescription>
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
              <span className="text-gray-600">Hourly Cost</span>
              <span className="font-mono font-medium">{formatCurrency(basis.hourlyCost)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Weekly Cost</span>
              <span className="font-mono font-medium">{formatCurrency(basis.weeklyCost)}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Base Year</span>
              <span className="font-mono font-medium">{basis.baseYear}</span>
            </div>
            <div className="flex justify-between border-b pb-2">
              <span className="text-gray-600">Cost basis as of</span>
              <span className="font-mono font-medium">{basis.costBasisAsOf || "—"}</span>
            </div>
            {basis.basisNote && (
              <div className="flex justify-between border-b pb-2 gap-4">
                <span className="text-gray-600 shrink-0">Basis note</span>
                <span className="text-sm text-gray-700 text-right">{basis.basisNote}</span>
              </div>
            )}
            <p className="text-xs text-muted-foreground pt-1">
              Cost basis date and note are internal only and never appear on customer quotes.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function LargeProjectTab({
  costBasis,
  canEdit,
}: {
  costBasis: LargeProjectCostBasis[];
  canEdit: boolean;
}) {
  const sorted = [...costBasis].sort((a, b) => a.aircraftName.localeCompare(b.aircraftName));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Large Project Cost Basis</h2>
        <p className="text-sm text-muted-foreground">
          Internal hourly and weekly cost baselines per aircraft, escalated by annual inflation and marked up by the
          selected margin tier on each Large Project quote.
          {canEdit ? "" : " These figures are read-only for your role."}
        </p>
      </div>
      {sorted.length === 0 ? (
        <p className="text-muted-foreground">No cost basis configured.</p>
      ) : (
        <div className="grid md:grid-cols-2 gap-6 items-start">
          {sorted.map((basis) => (
            <CostBasisCard key={basis.id} basis={basis} canEdit={canEdit} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------- Margin Tiers ----------------

const marginTierSchema = z.object({
  label: z.string().trim().min(1, "Label is required"),
  margin: z.coerce.number().min(0, "Must be 0 or greater").max(100, "Must be 100 or less"),
  isDefault: z.boolean(),
});
type MarginTierFormValues = z.infer<typeof marginTierSchema>;

function MarginTierForm({
  tier,
  onDone,
  onCancel,
}: {
  tier?: MarginTier;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const createMutation = useCreateMarginTier();
  const updateMutation = useUpdateMarginTier();
  const isPending = createMutation.isPending || updateMutation.isPending;

  const form = useForm<MarginTierFormValues>({
    resolver: zodResolver(marginTierSchema),
    defaultValues: {
      label: tier?.label ?? "",
      margin: toPct(tier?.margin),
      isDefault: tier?.isDefault ?? false,
    },
  });

  async function onSubmit(values: MarginTierFormValues) {
    const data = {
      label: values.label.trim(),
      margin: fromPct(values.margin),
      isDefault: values.isDefault,
    };
    try {
      if (tier) {
        await updateMutation.mutateAsync({ id: tier.id, data });
      } else {
        await createMutation.mutateAsync({ data });
      }
      await queryClient.invalidateQueries({ queryKey: MARGIN_TIERS_QUERY_KEY });
      toast({ title: tier ? "Margin tier saved" : "Margin tier added" });
      onDone();
    } catch (err) {
      toast({ title: "Failed to save margin tier", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 rounded-md border bg-gray-50 p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="label"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Label</FormLabel>
                <FormControl>
                  <Input placeholder="e.g. 12.5%" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="margin"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Margin (%)</FormLabel>
                <FormControl>
                  <Input type="number" step="0.01" {...field} value={field.value as number} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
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
              <FormLabel className="!mt-0">Set as default tier</FormLabel>
            </FormItem>
          )}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={isPending}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {tier ? "Save Changes" : "Add Tier"}
          </Button>
        </div>
      </form>
    </Form>
  );
}

export function MarginTiersTab({
  tiers,
  canEdit,
}: {
  tiers: MarginTier[];
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const updateMutation = useUpdateMarginTier();
  const deleteMutation = useDeleteMarginTier();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarginTier | null>(null);
  const sorted = [...tiers].sort((a, b) => a.margin - b.margin);

  async function setDefault(tier: MarginTier) {
    try {
      await updateMutation.mutateAsync({
        id: tier.id,
        data: { label: tier.label, margin: tier.margin, isDefault: true },
      });
      await queryClient.invalidateQueries({ queryKey: MARGIN_TIERS_QUERY_KEY });
      toast({ title: `${tier.label} set as default` });
    } catch (err) {
      toast({ title: "Failed to set default", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteTarget.id });
      await queryClient.invalidateQueries({ queryKey: MARGIN_TIERS_QUERY_KEY });
      toast({ title: `${deleteTarget.label} deleted` });
      setDeleteTarget(null);
    } catch (err) {
      toast({ title: "Failed to delete margin tier", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>Margin Tiers</CardTitle>
          <CardDescription>
            Markup tiers applied to Large Project cost basis. The default tier is preselected on new quotes.
          </CardDescription>
        </div>
        {canEdit && !adding && editingId === null && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-2 h-3.5 w-3.5" /> Add Tier
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {adding && (
          <MarginTierForm onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
        )}
        {sorted.length === 0 && !adding ? (
          <p className="text-muted-foreground">No margin tiers configured.</p>
        ) : (
          <ul className="divide-y border rounded-md">
            {sorted.map((tier) =>
              editingId === tier.id ? (
                <li key={tier.id} className="p-4">
                  <MarginTierForm
                    tier={tier}
                    onDone={() => setEditingId(null)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              ) : (
                <li key={tier.id} className="p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="font-medium">{tier.label}</span>
                    <span className="font-mono text-sm text-gray-600">{formatPct(tier.margin)}</span>
                    {tier.isDefault && (
                      <span className="px-2 py-1 bg-primary/10 text-primary rounded text-xs font-bold">DEFAULT</span>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      {!tier.isDefault && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDefault(tier)}
                          disabled={updateMutation.isPending}
                        >
                          <Star className="mr-2 h-3.5 w-3.5" /> Set Default
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setEditingId(tier.id)}>
                        <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                      </Button>
                      {!tier.isDefault && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(tier)}
                          disabled={deleteMutation.isPending}
                        >
                          <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </CardContent>
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete margin tier?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `"${deleteTarget.label}" will no longer be offered on new Large Project quotes. This can't be undone.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void confirmDelete();
              }}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
