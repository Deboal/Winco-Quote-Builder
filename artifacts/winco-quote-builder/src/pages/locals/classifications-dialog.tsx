import { useEffect, useState } from "react";
import {
  useListClassifications,
  useCreateClassification,
  useUpdateClassification,
  type Classification,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Loader2, Plus, Save } from "lucide-react";
import { toast } from "@/hooks/use-toast";

interface ClassificationDraft {
  key: string;
  id?: number;
  label: string;
  wageFactor: number;
  sortOrder: number;
  active: boolean;
}

function toDraft(c: Classification): ClassificationDraft {
  return {
    key: `cls-${c.id}`,
    id: c.id,
    label: c.label,
    wageFactor: c.wageFactor,
    sortOrder: c.sortOrder,
    active: c.active,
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

interface ClassificationsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
}

export function ClassificationsDialog({
  open,
  onOpenChange,
  canEdit,
}: ClassificationsDialogProps) {
  const queryClient = useQueryClient();
  const { data: classifications, isLoading } = useListClassifications({
    query: { queryKey: ["/api/classifications"], enabled: open },
  });

  const [drafts, setDrafts] = useState<ClassificationDraft[]>([]);

  useEffect(() => {
    if (open && classifications) {
      setDrafts(
        classifications
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map(toDraft),
      );
    }
  }, [open, classifications]);

  const createMutation = useCreateClassification();
  const updateMutation = useUpdateClassification();
  const [savingKey, setSavingKey] = useState<string | null>(null);

  function patchDraft(key: string, patch: Partial<ClassificationDraft>) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }

  function addRow() {
    const maxSort = drafts.reduce((m, d) => Math.max(m, d.sortOrder), 0);
    setDrafts((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}`,
        label: "",
        wageFactor: 1,
        sortOrder: maxSort + 1,
        active: true,
      },
    ]);
  }

  async function saveRow(draft: ClassificationDraft) {
    if (!draft.label.trim()) {
      toast({
        title: "Label required",
        description: "Enter a classification name before saving.",
        variant: "destructive",
      });
      return;
    }
    const payload = {
      label: draft.label.trim(),
      wageFactor: draft.wageFactor,
      sortOrder: draft.sortOrder,
      active: draft.active,
    };
    setSavingKey(draft.key);
    try {
      if (draft.id) {
        await updateMutation.mutateAsync({ id: draft.id, data: payload });
      } else {
        await createMutation.mutateAsync({ data: payload });
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/classifications"] });
      toast({
        title: "Classification saved",
        description: `${payload.label} updated.`,
      });
    } catch (err) {
      toast({
        title: "Failed to save classification",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Labor Classifications</DialogTitle>
          <DialogDescription>
            Classifications and their wage factors drive lineman pricing across all
            locals. {canEdit ? "Add or edit them below." : "View only."}
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="space-y-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Label</TableHead>
                  <TableHead className="w-28">Wage Factor</TableHead>
                  <TableHead className="w-20">Order</TableHead>
                  <TableHead className="w-20">Active</TableHead>
                  {canEdit && <TableHead className="w-20" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={canEdit ? 5 : 4}
                      className="text-center text-muted-foreground py-6"
                    >
                      No classifications yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  drafts.map((draft) => (
                    <TableRow key={draft.key}>
                      <TableCell>
                        {canEdit ? (
                          <Input
                            value={draft.label}
                            placeholder="e.g. Journeyman Lineman"
                            onChange={(e) =>
                              patchDraft(draft.key, { label: e.target.value })
                            }
                          />
                        ) : (
                          <span>{draft.label}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {canEdit ? (
                          <Input
                            type="number"
                            step="0.01"
                            value={draft.wageFactor}
                            onChange={(e) =>
                              patchDraft(draft.key, {
                                wageFactor: num(e.target.value),
                              })
                            }
                          />
                        ) : (
                          <span className="font-mono">{draft.wageFactor}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {canEdit ? (
                          <Input
                            type="number"
                            value={draft.sortOrder}
                            onChange={(e) =>
                              patchDraft(draft.key, {
                                sortOrder: num(e.target.value),
                              })
                            }
                          />
                        ) : (
                          <span>{draft.sortOrder}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={draft.active}
                          disabled={!canEdit}
                          onCheckedChange={(v) =>
                            patchDraft(draft.key, { active: v })
                          }
                        />
                      </TableCell>
                      {canEdit && (
                        <TableCell>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => saveRow(draft)}
                            disabled={savingKey === draft.key}
                          >
                            {savingKey === draft.key ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>

            {canEdit && (
              <Button type="button" variant="outline" size="sm" onClick={addRow}>
                <Plus className="mr-1 h-4 w-4" />
                Add Classification
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
