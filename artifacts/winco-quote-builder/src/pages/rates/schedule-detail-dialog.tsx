import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetRateSchedule,
  useUpdateRateScheduleValue,
  useUpdateRateSchedule,
  useExtendRateScheduleYear,
  useDeleteRateSchedule,
  type RateScheduleDetail,
  type RateScheduleItem,
  type RateScheduleValue,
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Loader2, CalendarPlus, Copy, Pencil, Trash2 } from "lucide-react";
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
  onDirtyChange?: (id: number, dirty: boolean) => void;
  closeGuardRef?: MutableRefObject<boolean>;
}

function RateCell({ value, detailQueryKey, canEdit, derived, onDirtyChange, closeGuardRef }: RateCellProps) {
  const queryClient = useQueryClient();
  const updateMutation = useUpdateRateScheduleValue();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value.rate));

  const dirty = editing && draft.trim() !== String(value.rate);

  useEffect(() => {
    if (!editing) setDraft(String(value.rate));
  }, [value.rate, editing]);

  useEffect(() => {
    onDirtyChange?.(value.id, dirty);
  }, [dirty, value.id, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange?.(value.id, false);
  }, [value.id, onDirtyChange]);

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
        <div className="relative">
          <Input
            autoFocus
            type="number"
            step="0.01"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => {
              if (closeGuardRef?.current) {
                closeGuardRef.current = false;
                return;
              }
              const related = e.relatedTarget as HTMLElement | null;
              if (related && related.closest("button")?.textContent?.trim() === "Close") {
                return;
              }
              commit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDraft(String(value.rate));
                setEditing(false);
              }
            }}
            disabled={updateMutation.isPending}
            className={
              dirty
                ? "h-8 text-right font-mono text-sm ring-2 ring-amber-400 border-amber-400 focus-visible:ring-amber-400"
                : "h-8 text-right font-mono text-sm"
            }
            title={dirty ? "Unsaved change — press Enter to save or Escape to cancel" : undefined}
          />
          {dirty && (
            <span className="pointer-events-none absolute -top-1.5 -right-1.5 inline-flex h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-white" />
          )}
        </div>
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

interface EditSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: RateScheduleDetail;
  detailQueryKey: readonly unknown[];
}

function EditSettingsDialog({ open, onOpenChange, detail, detailQueryKey }: EditSettingsDialogProps) {
  const queryClient = useQueryClient();
  const updateMutation = useUpdateRateSchedule();
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description ?? "");
  const [active, setActive] = useState(detail.active);
  const [isDefault, setIsDefault] = useState(detail.isDefault);

  useEffect(() => {
    if (open) {
      setName(detail.name);
      setDescription(detail.description ?? "");
      setActive(detail.active);
      setIsDefault(detail.isDefault);
    }
  }, [open, detail]);

  async function handleSave() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast({ title: "Name required", description: "Enter a name for the schedule.", variant: "destructive" });
      return;
    }
    try {
      await updateMutation.mutateAsync({
        id: detail.id,
        data: {
          name: trimmedName,
          description: description.trim(),
          active,
          isDefault,
        },
      });
      await queryClient.invalidateQueries({ queryKey: detailQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-schedules"] });
      toast({ title: "Schedule updated", description: `Saved changes to "${trimmedName}".` });
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Failed to save schedule", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Schedule Settings</DialogTitle>
          <DialogDescription>
            Rename the schedule, edit its description, and control its status.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="settings-name">Name</Label>
            <Input
              id="settings-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Schedule name"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="settings-description">Description</Label>
            <Textarea
              id="settings-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description"
              rows={3}
            />
          </div>
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="settings-active" className="font-medium">Active</Label>
              <p className="text-xs text-muted-foreground">Inactive schedules can't be used on new quotes.</p>
            </div>
            <Switch id="settings-active" checked={active} onCheckedChange={setActive} />
          </div>
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="settings-default" className="font-medium">Default schedule</Label>
              <p className="text-xs text-muted-foreground">Setting this clears the previous default.</p>
            </div>
            <Switch id="settings-default" checked={isDefault} onCheckedChange={setIsDefault} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={updateMutation.isPending}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={updateMutation.isPending}>
            {updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dirtyIds, setDirtyIds] = useState<Set<number>>(new Set());
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const closeGuardRef = useRef(false);

  const handleDirtyChange = useCallback((id: number, dirty: boolean) => {
    setDirtyIds((prev) => {
      const has = prev.has(id);
      if (dirty === has) return prev;
      const next = new Set(prev);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  function requestClose() {
    closeGuardRef.current = true;
    setConfirmCloseOpen(true);
  }

  function handleOpenChange(next: boolean) {
    if (!next && dirtyIds.size > 0) {
      requestClose();
      return;
    }
    onOpenChange(next);
  }

  function cancelClose() {
    closeGuardRef.current = false;
    setConfirmCloseOpen(false);
  }

  function discardAndClose() {
    closeGuardRef.current = false;
    setConfirmCloseOpen(false);
    setDirtyIds(new Set());
    onOpenChange(false);
  }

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
  const deleteMutation = useDeleteRateSchedule();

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

  async function handleDelete() {
    if (scheduleId == null) return;
    try {
      await deleteMutation.mutateAsync({ id: scheduleId });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-schedules"] });
      toast({ title: "Schedule deleted", description: `"${detail?.name ?? "Schedule"}" was removed.` });
      setDeleteOpen(false);
      onOpenChange(false);
    } catch (err) {
      setDeleteOpen(false);
      toast({ title: "Couldn't delete schedule", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  const years = detail?.years ?? [];
  const valuesByYear = (item: RateScheduleItem) => {
    const map = new Map<number, RateScheduleValue>();
    for (const v of item.values ?? []) map.set(v.year, v);
    return map;
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-w-[95vw] xl:max-w-[1200px] max-h-[90vh] overflow-y-auto"
        onInteractOutside={(e) => {
          if (dirtyIds.size > 0) {
            e.preventDefault();
            requestClose();
          }
        }}
      >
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
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)} disabled={!detail}>
              <Pencil className="mr-2 h-4 w-4" />
              Edit Settings
            </Button>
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleteOpen(true)}
              disabled={!detail}
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete Schedule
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
                            onDirtyChange={handleDirtyChange}
                            closeGuardRef={closeGuardRef}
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
          <>
            <EditSettingsDialog
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              detail={detail}
              detailQueryKey={detailQueryKey}
            />
            <CloneScheduleDialog
              open={cloneOpen}
              onOpenChange={setCloneOpen}
              sourceId={detail.id}
              sourceName={detail.name}
            />
            <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete "{detail.name}"?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes the schedule and all of its rates. The default
                    schedule can't be deleted, and a schedule referenced by existing quotes is
                    protected — deactivate it instead. This can't be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(e) => {
                      e.preventDefault();
                      handleDelete();
                    }}
                    disabled={deleteMutation.isPending}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    {deleteMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Delete Schedule
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </DialogContent>

      <AlertDialog
        open={confirmCloseOpen}
        onOpenChange={(o) => {
          if (!o) cancelClose();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved rate edit?</AlertDialogTitle>
            <AlertDialogDescription>
              You have a rate cell with an unsaved change. Closing now will discard it. Go back and
              press Enter to save, or Escape to cancel the edit.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={cancelClose}>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={discardAndClose}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Discard &amp; close
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
