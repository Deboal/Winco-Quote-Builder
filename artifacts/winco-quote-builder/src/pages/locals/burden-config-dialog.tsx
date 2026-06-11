import { useEffect, useState } from "react";
import {
  useGetBurdenConfig,
  useUpdateBurdenConfig,
  BurdenConfigUpdateWcBasis,
  type BurdenConfig,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";

interface BurdenForm {
  ficaSs: number;
  ficaSsWageBase: number;
  ficaMed: number;
  futaEffective: number;
  sutaEffective: number;
  wcRate: number;
  wcBasis: BurdenConfig["wcBasis"];
  glPct: number;
  otherPct: number;
}

function toForm(b: BurdenConfig): BurdenForm {
  return {
    ficaSs: b.ficaSs,
    ficaSsWageBase: b.ficaSsWageBase,
    ficaMed: b.ficaMed,
    futaEffective: b.futaEffective,
    sutaEffective: b.sutaEffective,
    wcRate: b.wcRate,
    wcBasis: b.wcBasis,
    glPct: b.glPct,
    otherPct: b.otherPct,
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

const RATE_FIELDS: {
  name: keyof BurdenForm;
  label: string;
  step: string;
  hint?: string;
}[] = [
  { name: "ficaSs", label: "FICA Social Security", step: "0.0001", hint: "Decimal, e.g. 0.062 = 6.2%" },
  { name: "ficaMed", label: "FICA Medicare", step: "0.0001", hint: "Decimal, e.g. 0.0145 = 1.45%" },
  { name: "futaEffective", label: "FUTA (effective)", step: "0.0001", hint: "Decimal rate" },
  { name: "sutaEffective", label: "SUTA (effective)", step: "0.0001", hint: "Decimal rate" },
  { name: "wcRate", label: "Workers' Comp Rate", step: "0.0001", hint: "Decimal rate" },
  { name: "glPct", label: "General Liability", step: "0.0001", hint: "Decimal rate" },
  { name: "otherPct", label: "Other Burden", step: "0.0001", hint: "Decimal rate" },
];

interface BurdenConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
}

export function BurdenConfigDialog({
  open,
  onOpenChange,
  canEdit,
}: BurdenConfigDialogProps) {
  const queryClient = useQueryClient();
  const { data: burden, isLoading } = useGetBurdenConfig({
    query: { queryKey: ["/api/burden-config"], enabled: open },
  });

  const [form, setForm] = useState<BurdenForm | null>(null);

  useEffect(() => {
    if (open && burden) setForm(toForm(burden));
  }, [open, burden]);

  const updateMutation = useUpdateBurdenConfig();

  function patch(patch: Partial<BurdenForm>) {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  async function save() {
    if (!form) return;
    try {
      await updateMutation.mutateAsync({ data: form });
      await queryClient.invalidateQueries({ queryKey: ["/api/burden-config"] });
      toast({
        title: "Burden rates saved",
        description: "Payroll burden settings updated.",
      });
      onOpenChange(false);
    } catch (err) {
      toast({
        title: "Failed to save burden rates",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Payroll Burden Rates</DialogTitle>
          <DialogDescription>
            Taxes and insurance loadings applied to labor across all locals.{" "}
            {canEdit ? "Edit the rates below." : "View only."}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !form ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {RATE_FIELDS.map((f) => (
                <div key={f.name}>
                  <Label className="text-xs">{f.label}</Label>
                  <Input
                    type="number"
                    step={f.step}
                    disabled={!canEdit}
                    value={form[f.name] as number}
                    onChange={(e) =>
                      patch({ [f.name]: num(e.target.value) } as Partial<BurdenForm>)
                    }
                  />
                  {f.hint && (
                    <p className="text-[11px] text-muted-foreground mt-1">{f.hint}</p>
                  )}
                </div>
              ))}
              <div>
                <Label className="text-xs">FICA SS Wage Base ($)</Label>
                <Input
                  type="number"
                  step="1"
                  disabled={!canEdit}
                  value={form.ficaSsWageBase}
                  onChange={(e) => patch({ ficaSsWageBase: num(e.target.value) })}
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Annual wage cap for Social Security
                </p>
              </div>
              <div>
                <Label className="text-xs">Workers' Comp Basis</Label>
                <Select
                  value={form.wcBasis}
                  disabled={!canEdit}
                  onValueChange={(v) =>
                    patch({ wcBasis: v as BurdenForm["wcBasis"] })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={BurdenConfigUpdateWcBasis.straight_time}>
                      Straight Time
                    </SelectItem>
                    <SelectItem value={BurdenConfigUpdateWcBasis.gross}>
                      Gross Wages
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={updateMutation.isPending}
          >
            {canEdit ? "Cancel" : "Close"}
          </Button>
          {canEdit && (
            <Button type="button" onClick={save} disabled={updateMutation.isPending || !form}>
              {updateMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Save Changes
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
