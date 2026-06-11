import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetRateSchedule,
  useUpdateRateScheduleValue,
  useExtendRateScheduleYear,
  type RateScheduleItem,
  type RateScheduleValue,
} from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, CalendarPlus, Copy } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { CloneScheduleDialog } from "./clone-schedule-dialog";

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

interface RateCellProps {
  value: RateScheduleValue;
  detailQueryKey: readonly unknown[];
  canEdit: boolean;
  derived: boolean;
}

function RateCell({ value, detailQueryKey, canEdit, derived }: RateCellProps) {
  const queryClient = useQueryClient();
  const updateMutation = useUpdateRateScheduleValue();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value.rate));

  useEffect(() => {
    if (!editing) setDraft(String(value.rate));
  }, [value.rate, editing]);

  async function commit() {
    setEditing(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value.rate));
      toast({ title: "Invalid rate", description: "Enter a valid number.", variant: "destructive" });
      return;
    }
    if (parsed === value.rate) {
      setDraft(String(value.rate));
      return;
    }
    try {
      await updateMutation.mutateAsync({ id: value.id, data: { rate: parsed } });
      await queryClient.invalidateQueries({ queryKey: detailQueryKey });
      toast({ title: "Rate updated", description: `${value.year} saved as ${formatCurrency(parsed)}.` });
    } catch (err) {
      setDraft(String(value.rate));
      toast({ title: "Failed to save rate", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  if (derived) {
    return (
      <td className="px-3 py-2 text-right font-mono text-sm text-gray-400 italic">
        {formatCurrency(value.rate)}
      </td>
    );
  }

  if (!canEdit) {
    return (
      <td className="px-3 py-2 text-right font-mono text-sm">{formatCurrency(value.rate)}</td>
    );
  }

  if (editing) {
    return (
      <td className="px-1 py-1">
        <Input
          autoFocus
          type="number"
          step="0.01"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              setDraft(String(value.rate));
              setEditing(false);
            }
          }}
          disabled={updateMutation.isPending}
          className="h-8 text-right font-mono text-sm"
        />
      </td>
    );
  }

  return (
    <td
      className="px-3 py-2 text-right font-mono text-sm cursor-pointer hover:bg-primary/5 hover:ring-1 hover:ring-primary/30 rounded"
      onClick={() => setEditing(true)}
      title="Click to edit"
    >
      {updateMutation.isPending ? (
        <Loader2 className="inline h-3.5 w-3.5 animate-spin text-primary" />
      ) : (
        formatCurrency(value.rate)
      )}
    </td>
  );
}

interface ScheduleDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scheduleId: number | null;
  canEdit: boolean;
}

export function ScheduleDetailDialog({ open, onOpenChange, scheduleId, canEdit }: ScheduleDetailDialogProps) {
  const queryClient = useQueryClient();
  const [cloneOpen, setCloneOpen] = useState(false);

  const detailQueryKey = ["/api/rate-schedules", scheduleId] as const;
  const {
    data: detail,
    isLoading,
    isError,
  } = useGetRateSchedule(scheduleId ?? 0, {
    query: {
      enabled: open && scheduleId != null,
      queryKey: detailQueryKey,
    },
  });

  const extendMutation = useExtendRateScheduleYear();

  async function handleExtend() {
    if (scheduleId == null) return;
    try {
      await extendMutation.mutateAsync({ id: scheduleId });
      await queryClient.invalidateQueries({ queryKey: detailQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-schedules"] });
      toast({ title: "Year added", description: "A new year was derived from annual inflation." });
    } catch (err) {
      toast({ title: "Failed to extend schedule", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  const years = detail?.years ?? [];
  const valuesByYear = (item: RateScheduleItem) => {
    const map = new Map<number, RateScheduleValue>();
    for (const v of item.values ?? []) map.set(v.year, v);
    return map;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] xl:max-w-[1200px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            {detail?.name ?? "Rate Schedule"}
            {detail?.isDefault && (
              <span className="px-2 py-0.5 bg-primary/10 text-primary rounded text-xs font-bold">DEFAULT</span>
            )}
            {detail && (
              <span className="text-xs font-normal text-muted-foreground">
                {detail.active ? "Active" : "Inactive"}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {detail?.description || "Edit the dollar rates for each item and year."}
          </DialogDescription>
        </DialogHeader>

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setCloneOpen(true)} disabled={!detail}>
              <Copy className="mr-2 h-4 w-4" />
              Clone Schedule
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExtend}
              disabled={!detail || extendMutation.isPending}
            >
              {extendMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CalendarPlus className="mr-2 h-4 w-4" />
              )}
              Extend One Year
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className="p-12 flex justify-center">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : isError ? (
          <p className="text-destructive p-6">Failed to load schedule. Please close and try again.</p>
        ) : !detail || detail.items.length === 0 ? (
          <p className="text-muted-foreground p-6">This schedule has no rate items.</p>
        ) : (
          <div className="overflow-x-auto border rounded-md">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50 border-b">
                  <th className="px-3 py-2 text-left font-semibold sticky left-0 bg-gray-50 z-10">Item</th>
                  {years.map((y) => (
                    <th key={y} className="px-3 py-2 text-right font-semibold whitespace-nowrap">{y}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.items.map((item) => {
                  const byYear = valuesByYear(item);
                  const derived = !!item.derivedRule;
                  return (
                    <tr key={item.id} className="border-b last:border-b-0 hover:bg-gray-50/50">
                      <td className="px-3 py-2 sticky left-0 bg-white z-10">
                        <div className="font-medium text-gray-900">{item.label}</div>
                        <div className="text-xs text-gray-400">
                          {item.unit.replace(/_/g, " ")}
                          {item.derivedRule && <span className="italic"> · {item.derivedRule}</span>}
                        </div>
                      </td>
                      {years.map((y) => {
                        const v = byYear.get(y);
                        if (!v) {
                          return <td key={y} className="px-3 py-2 text-right text-gray-300">—</td>;
                        }
                        return (
                          <RateCell
                            key={v.id}
                            value={v}
                            detailQueryKey={detailQueryKey}
                            canEdit={canEdit}
                            derived={derived}
                          />
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {canEdit && detail && (
          <CloneScheduleDialog
            open={cloneOpen}
            onOpenChange={setCloneOpen}
            sourceId={detail.id}
            sourceName={detail.name}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
