import { useState } from "react";
import {
  useListSignatories,
  useCreateSignatory,
  useUpdateSignatory,
  useDeleteSignatory,
  getListSignatoriesQueryKey,
  type Signatory,
  type SignatoryInput,
  type SignatoryUpdate,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { toast } from "@/hooks/use-toast";

function getErrorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: unknown })?.data;
  if (data && typeof data === "object" && "error" in data) {
    const e = (data as { error?: unknown }).error;
    if (typeof e === "string" && e.trim()) return e;
  }
  return fallback;
}

export default function SignatoryManagement() {
  const queryClient = useQueryClient();
  const { data: signatories, isLoading } = useListSignatories({
    query: { queryKey: ["/api/signatories"] },
  });
  const createSignatory = useCreateSignatory();
  const updateSignatory = useUpdateSignatory();
  const deleteSignatory = useDeleteSignatory();

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Signatory | null>(null);
  const [statusTarget, setStatusTarget] = useState<Signatory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Signatory | null>(null);
  const [reordering, setReordering] = useState(false);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: getListSignatoriesQueryKey() });

  const move = async (index: number, direction: -1 | 1) => {
    if (!signatories) return;
    const target = index + direction;
    if (target < 0 || target >= signatories.length) return;
    const reordered = [...signatories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setReordering(true);
    try {
      await Promise.all(
        reordered
          .map((s, i) => ({ s, i }))
          .filter(({ s, i }) => s.sortOrder !== i)
          .map(({ s, i }) =>
            updateSignatory.mutateAsync({ id: s.id, data: { sortOrder: i } }),
          ),
      );
      refresh();
    } catch (err) {
      toast({
        title: "Could not reorder signatories",
        description: getErrorMessage(err, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setReordering(false);
    }
  };

  const toggleStatus = (s: Signatory) => {
    updateSignatory.mutate(
      { id: s.id, data: { active: !s.active } },
      {
        onSuccess: () => {
          toast({
            title: s.active ? "Signatory deactivated" : "Signatory activated",
            description: `${s.name} is now ${s.active ? "hidden from" : "available in"} the quote dropdown.`,
          });
          refresh();
          setStatusTarget(null);
        },
        onError: (err) => {
          toast({
            title: "Could not update status",
            description: getErrorMessage(err, "Please try again."),
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleDelete = (s: Signatory) => {
    deleteSignatory.mutate(
      { id: s.id },
      {
        onSuccess: () => {
          toast({ title: "Signatory removed" });
          refresh();
          setDeleteTarget(null);
        },
        onError: (err) => {
          toast({
            title: "Could not remove signatory",
            description: getErrorMessage(err, "Please try again."),
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <Card className="shadow-sm border-gray-200">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Signatories</CardTitle>
          <CardDescription>
            Manage who can sign quotes. Active signatories appear in the quote
            workspace dropdown and on the produced PDF signature block.
          </CardDescription>
        </div>
        <Button onClick={() => setCreateOpen(true)}>Add Signatory</Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Loader2 className="w-6 h-6 animate-spin text-primary mx-auto my-8" />
        ) : (
          <div className="rounded-md border overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-gray-700">Order</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-700">Name</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-700">Title</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-700">Entity</th>
                  <th className="px-4 py-3 text-left font-semibold text-gray-700">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-gray-700">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y bg-white">
                {signatories?.map((s, index) => (
                  <tr key={s.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          aria-label={`Move ${s.name} up`}
                          disabled={index === 0 || reordering}
                          onClick={() => move(index, -1)}
                        >
                          <ChevronUp className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          aria-label={`Move ${s.name} down`}
                          disabled={
                            index === (signatories?.length ?? 0) - 1 || reordering
                          }
                          onClick={() => move(index, 1)}
                        >
                          <ChevronDown className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                    <td className="px-4 py-3 text-gray-600">{s.title || "—"}</td>
                    <td className="px-4 py-3 text-gray-600">{s.entity || "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-1 rounded text-xs font-medium border ${
                          s.active
                            ? "bg-green-100 text-green-800 border-green-200"
                            : "bg-gray-100 text-gray-800 border-gray-200"
                        }`}
                      >
                        {s.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setEditTarget(s)}>
                          <Pencil className="w-4 h-4 mr-1" /> Edit
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setStatusTarget(s)}>
                          {s.active ? (
                            <>
                              <UserX className="w-4 h-4 mr-1" /> Deactivate
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-4 h-4 mr-1" /> Activate
                            </>
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-red-600 hover:text-red-700"
                          onClick={() => setDeleteTarget(s)}
                        >
                          <Trash2 className="w-4 h-4 mr-1" /> Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {signatories?.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-500">
                      No signatories yet. Add one to populate the quote dropdown.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <SignatoryDialog
        open={createOpen}
        title="Add Signatory"
        description="Create a signatory available for selection on quotes."
        submitLabel="Create Signatory"
        pending={createSignatory.isPending}
        onOpenChange={setCreateOpen}
        onSubmit={(data) =>
          createSignatory.mutate(
            { data },
            {
              onSuccess: (s) => {
                toast({ title: "Signatory created", description: `${s.name} is now available.` });
                refresh();
                setCreateOpen(false);
              },
              onError: (err) => {
                toast({
                  title: "Could not create signatory",
                  description: getErrorMessage(err, "Please try again."),
                  variant: "destructive",
                });
              },
            },
          )
        }
      />

      <SignatoryDialog
        open={editTarget !== null}
        title="Edit Signatory"
        description="Update this signatory's name, title, and entity."
        submitLabel="Save Changes"
        initial={editTarget}
        pending={updateSignatory.isPending}
        onOpenChange={(open) => !open && setEditTarget(null)}
        onSubmit={(data) => {
          if (!editTarget) return;
          updateSignatory.mutate(
            { id: editTarget.id, data },
            {
              onSuccess: () => {
                toast({ title: "Signatory updated" });
                refresh();
                setEditTarget(null);
              },
              onError: (err) => {
                toast({
                  title: "Could not update signatory",
                  description: getErrorMessage(err, "Please try again."),
                  variant: "destructive",
                });
              },
            },
          );
        }}
      />

      <AlertDialog
        open={statusTarget !== null}
        onOpenChange={(open) => !open && setStatusTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {statusTarget?.active ? "Deactivate signatory" : "Activate signatory"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {statusTarget?.active
                ? `${statusTarget?.name} will no longer appear in the quote signatory dropdown. Existing quotes keep their stored signatory.`
                : `${statusTarget?.name} will appear in the quote signatory dropdown again.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (statusTarget) toggleStatus(statusTarget);
              }}
            >
              {statusTarget?.active ? "Deactivate" : "Activate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove signatory</AlertDialogTitle>
            <AlertDialogDescription>
              {`${deleteTarget?.name} will be permanently removed from the list. Existing quotes that already stored this signatory are unaffected. Use Deactivate instead if you only want to hide it from the dropdown.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) handleDelete(deleteTarget);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function SignatoryDialog({
  open,
  title,
  description,
  submitLabel,
  initial,
  pending,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  submitLabel: string;
  initial?: Signatory | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: SignatoryInput & SignatoryUpdate) => void;
}) {
  const [name, setName] = useState("");
  const [titleField, setTitleField] = useState("");
  const [entity, setEntity] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState<number | null | undefined>(undefined);

  const key = initial ? initial.id : null;
  if (open && key !== lastKey) {
    setLastKey(key);
    setName(initial?.name ?? "");
    setTitleField(initial?.title ?? "");
    setEntity(initial?.entity ?? "");
    setError(null);
  }

  const handleOpenChange = (next: boolean) => {
    if (!next) setLastKey(undefined);
    onOpenChange(next);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Name is required.");
    setError(null);
    onSubmit({ name: name.trim(), title: titleField.trim(), entity: entity.trim() });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="sig-name">Name</Label>
              <Input
                id="sig-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sig-title">Title</Label>
              <Input
                id="sig-title"
                value={titleField}
                onChange={(e) => setTitleField(e.target.value)}
                placeholder="e.g. President"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sig-entity">Entity</Label>
              <Input
                id="sig-entity"
                value={entity}
                onChange={(e) => setEntity(e.target.value)}
                placeholder="e.g. Winco, Inc."
              />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
