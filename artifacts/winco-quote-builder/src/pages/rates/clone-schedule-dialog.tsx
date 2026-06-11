import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCloneRateSchedule } from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";

function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object") {
    const maybe = err as { error?: unknown; message?: unknown };
    if (typeof maybe.error === "string") return maybe.error;
    if (typeof maybe.message === "string") return maybe.message;
  }
  return "Something went wrong. Please try again.";
}

interface CloneScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceId: number;
  sourceName: string;
}

export function CloneScheduleDialog({ open, onOpenChange, sourceId, sourceName }: CloneScheduleDialogProps) {
  const queryClient = useQueryClient();
  const cloneMutation = useCloneRateSchedule();
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) setName(`${sourceName} (Copy)`);
  }, [open, sourceName]);

  async function handleClone() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast({ title: "Name required", description: "Enter a name for the new schedule.", variant: "destructive" });
      return;
    }
    try {
      await cloneMutation.mutateAsync({ id: sourceId, data: { name: trimmed } });
      await queryClient.invalidateQueries({ queryKey: ["/api/rate-schedules"] });
      toast({ title: "Schedule cloned", description: `Created "${trimmed}".` });
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Failed to clone schedule", description: getErrorMessage(err), variant: "destructive" });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Clone Rate Schedule</DialogTitle>
          <DialogDescription>
            Creates a new version copying all items and rates from "{sourceName}".
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="clone-name">New schedule name</Label>
          <Input
            id="clone-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleClone();
              }
            }}
            placeholder="e.g. Winco Standard 2026-2035 v2"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={cloneMutation.isPending}>
            Cancel
          </Button>
          <Button onClick={handleClone} disabled={cloneMutation.isPending}>
            {cloneMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Clone
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
