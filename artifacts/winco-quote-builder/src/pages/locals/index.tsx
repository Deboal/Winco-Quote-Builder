import { useState } from "react";
import {
  useListLocals,
  useDeleteLocal,
  type Local,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, Plus, MapPin, Pencil, Trash2, Layers, Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { useAuth } from "@/lib/auth";
import { toast } from "@/hooks/use-toast";
import { LocalFormDialog } from "./local-form-dialog";
import { ClassificationsDialog } from "./classifications-dialog";
import { BurdenConfigDialog } from "./burden-config-dialog";

const EDITOR_ROLES = ["Administrator", "Estimator"];

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

export default function Locals() {
  const { data: locals, isLoading } = useListLocals({ query: { queryKey: ["/api/locals"] } });
  const { user } = useAuth();
  const canEdit = !!user && EDITOR_ROLES.includes(user.role);
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingLocal, setEditingLocal] = useState<Local | null>(null);
  const [classificationsOpen, setClassificationsOpen] = useState(false);
  const [burdenOpen, setBurdenOpen] = useState(false);
  const [deletingLocal, setDeletingLocal] = useState<Local | null>(null);

  const deleteMutation = useDeleteLocal();

  function openCreate() {
    setEditingLocal(null);
    setDialogOpen(true);
  }

  function openEdit(local: Local) {
    setEditingLocal(local);
    setDialogOpen(true);
  }

  async function confirmDelete() {
    if (!deletingLocal) return;
    try {
      await deleteMutation.mutateAsync({ id: deletingLocal.id });
      await queryClient.invalidateQueries({ queryKey: ["/api/locals"] });
      toast({
        title: "Local removed",
        description: `Local ${deletingLocal.localNumber} deleted.`,
      });
      setDeletingLocal(null);
    } catch (err) {
      toast({
        title: "Failed to remove local",
        description: getErrorMessage(err),
        variant: "destructive",
      });
    }
  }

  if (isLoading) {
    return <div className="p-8 flex justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Union Locals</h1>
          <p className="text-muted-foreground mt-1">Manage local union rate agreements, wages, and fringe benefits.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setClassificationsOpen(true)}>
            <Layers className="mr-2 h-4 w-4" />
            Classifications
          </Button>
          <Button variant="outline" onClick={() => setBurdenOpen(true)}>
            <Percent className="mr-2 h-4 w-4" />
            Burden Rates
          </Button>
          {canEdit && (
            <Button onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" />
              Add Local
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {locals?.map(local => (
          <Card
            key={local.id}
            onClick={canEdit ? () => openEdit(local) : undefined}
            className={`transition-colors group shadow-sm ${canEdit ? "hover:border-primary/50 cursor-pointer" : ""}`}
          >
            <CardHeader className="pb-3">
              <div className="flex justify-between items-start">
                <CardTitle className="text-lg font-bold group-hover:text-primary transition-colors">
                  Local {local.localNumber}
                </CardTitle>
                <div className="flex items-center gap-2">
                  {local.verified && <span className="bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded font-medium border border-green-200">Verified</span>}
                  {canEdit && <Pencil className="h-3.5 w-3.5 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity" />}
                  {canEdit && (
                    <button
                      type="button"
                      aria-label={`Delete Local ${local.localNumber}`}
                      className="text-gray-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingLocal(local);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-sm text-gray-500 line-clamp-1">{local.name}</p>
            </CardHeader>
            <CardContent>
              <div className="text-sm space-y-2">
                <div className="flex justify-between items-center py-1 border-b border-gray-100">
                  <span className="text-gray-500">Region</span>
                  <span className="font-medium text-gray-900 flex items-center"><MapPin className="h-3 w-3 mr-1 text-gray-400"/> {local.region || 'N/A'}</span>
                </div>
                <div className="flex justify-between items-center py-1 border-b border-gray-100">
                  <span className="text-gray-500">
                    Journeyman{local.latestRateYear ? ` (${local.latestRateYear})` : ""}
                  </span>
                  <span className="font-mono font-medium">
                    {local.latestJourneymanWage != null
                      ? formatCurrency(local.latestJourneymanWage)
                      : formatCurrency(local.hourlyWage)}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1">
                  <span className="text-gray-500">Effective Date</span>
                  <span className="text-gray-900">{local.effectiveDate || 'Unknown'}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {canEdit && (
        <LocalFormDialog open={dialogOpen} onOpenChange={setDialogOpen} local={editingLocal} />
      )}
      <ClassificationsDialog
        open={classificationsOpen}
        onOpenChange={setClassificationsOpen}
        canEdit={canEdit}
      />
      <BurdenConfigDialog
        open={burdenOpen}
        onOpenChange={setBurdenOpen}
        canEdit={canEdit}
      />

      {canEdit && (
        <AlertDialog
          open={!!deletingLocal}
          onOpenChange={(open) => {
            if (!open && !deleteMutation.isPending) setDeletingLocal(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Delete Local {deletingLocal?.localNumber}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes Local {deletingLocal?.localNumber}
                {deletingLocal?.name ? ` (${deletingLocal.name})` : ""} along with
                all of its rate years and role wages. This can't be undone. If the
                local is used by an existing quote, deletion will be blocked.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteMutation.isPending}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
                disabled={deleteMutation.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  confirmDelete();
                }}
              >
                {deleteMutation.isPending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Delete Local
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
