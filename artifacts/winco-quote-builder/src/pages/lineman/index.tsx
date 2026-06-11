import { useState } from "react";
import { useLocation } from "wouter";
import {
  useListQuotes,
  useCreateQuote,
  useAddQuoteLineman,
  QuoteInputPricingPath,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, ClipboardList } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { LinemanRateBuilder, type FuseCrewConfig } from "./lineman-rate-builder";

export default function LinemanRates() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { data: quotes } = useListQuotes({
    query: { queryKey: ["/api/quotes"] },
  });
  const createQuote = useCreateQuote();
  const addLineman = useAddQuoteLineman();

  const [config, setConfig] = useState<FuseCrewConfig | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveMode, setSaveMode] = useState<"existing" | "new">("existing");
  const [targetQuoteId, setTargetQuoteId] = useState<number | null>(null);
  const [newCustomer, setNewCustomer] = useState("");
  const [newProject, setNewProject] = useState("");
  const [newStartDate, setNewStartDate] = useState("");
  const [newEndDate, setNewEndDate] = useState("");
  const [saving, setSaving] = useState(false);

  const totalWorkers = config?.totalWorkers ?? 0;
  const canSaveToQuote = (config?.canFuse ?? false) && user?.role !== "Viewer";

  const openSaveDialog = () => {
    const hasQuotes = (quotes?.length ?? 0) > 0;
    setSaveMode(hasQuotes ? "existing" : "new");
    setTargetQuoteId(hasQuotes ? (quotes?.[0]?.id ?? null) : null);
    setNewCustomer((config?.customer ?? "").trim());
    setNewProject("");
    const start = config?.date || new Date().toISOString().slice(0, 10);
    const weeks = config && config.weeks > 0 ? config.weeks : 1;
    const end = new Date(`${start}T00:00:00`);
    end.setDate(end.getDate() + weeks * 7 - 1);
    setNewStartDate(start);
    setNewEndDate(end.toISOString().slice(0, 10));
    setSaveOpen(true);
  };

  const handleSaveToQuote = async () => {
    if (!config || config.localId == null || config.crew.length === 0) {
      toast({ title: "Configure a crew before saving", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      let quoteId: number;
      let year: number;
      if (saveMode === "new") {
        if (!newCustomer.trim() || !newProject.trim()) {
          toast({
            title: "Customer and project are required",
            variant: "destructive",
          });
          setSaving(false);
          return;
        }
        const created = await createQuote.mutateAsync({
          data: {
            customer: newCustomer.trim(),
            project: newProject.trim(),
            pricingPath: QuoteInputPricingPath.standard,
            ...(newStartDate ? { startDate: newStartDate } : {}),
            ...(newEndDate ? { endDate: newEndDate } : {}),
          },
        });
        quoteId = created.quote.id;
        year = created.quote.startYear;
      } else {
        if (targetQuoteId == null) {
          toast({ title: "Select a quote", variant: "destructive" });
          setSaving(false);
          return;
        }
        quoteId = targetQuoteId;
        year =
          quotes?.find((q) => q.id === targetQuoteId)?.startYear ??
          new Date().getFullYear();
      }
      await addLineman.mutateAsync({
        id: quoteId,
        data: {
          localId: config.localId,
          year,
          targetMargin: config.targetMargin,
          toolingPerHour: 0,
          ...(config.otConfigOverride
            ? { otConfigOverride: config.otConfigOverride }
            : {}),
          crew: config.crew,
        },
      });
      toast({
        title: "Crew added to quote",
        description: `${totalWorkers} worker${
          totalWorkers === 1 ? "" : "s"
        } added as lineman line items.`,
      });
      setSaveOpen(false);
      setLocation(`/quotes/${quoteId}`);
    } catch (e) {
      toast({
        title: "Failed to save to quote",
        description: e instanceof Error ? e.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <LinemanRateBuilder
        onConfigChange={setConfig}
        extraActions={
          user?.role !== "Viewer" ? (
            <Button disabled={!canSaveToQuote} onClick={openSaveDialog}>
              <ClipboardList className="mr-2 h-4 w-4" /> Save to Quote
            </Button>
          ) : null
        }
      />

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save crew to a quote</DialogTitle>
            <DialogDescription>
              Add the {totalWorkers} worker{totalWorkers === 1 ? "" : "s"} on this
              crew to a quote as lineman line items. Internal cost and margin stay
              off the customer-facing quote.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <ToggleGroup
              type="single"
              value={saveMode}
              onValueChange={(v) => {
                if (v === "existing" || v === "new") setSaveMode(v);
              }}
              className="grid grid-cols-2"
            >
              <ToggleGroupItem
                value="existing"
                disabled={(quotes?.length ?? 0) === 0}
              >
                Existing quote
              </ToggleGroupItem>
              <ToggleGroupItem value="new">New quote</ToggleGroupItem>
            </ToggleGroup>

            {saveMode === "existing" ? (
              <div className="space-y-1.5">
                <Label>Quote</Label>
                <Select
                  value={targetQuoteId != null ? String(targetQuoteId) : ""}
                  onValueChange={(v) => setTargetQuoteId(Number(v))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a quote" />
                  </SelectTrigger>
                  <SelectContent>
                    {(quotes ?? []).map((q) => (
                      <SelectItem key={q.id} value={String(q.id)}>
                        {q.quoteNumber} — {q.customer} · {q.project}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Crew lines are added to year{" "}
                  {quotes?.find((q) => q.id === targetQuoteId)?.startYear ??
                    new Date().getFullYear()}{" "}
                  of this quote.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Customer / Utility</Label>
                  <Input
                    value={newCustomer}
                    onChange={(e) => setNewCustomer(e.target.value)}
                    placeholder="e.g. Pacific Gas & Electric"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Project Name</Label>
                  <Input
                    value={newProject}
                    onChange={(e) => setNewProject(e.target.value)}
                    placeholder="e.g. Central Valley Reconductoring"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Start Date</Label>
                    <Input
                      type="date"
                      value={newStartDate}
                      onChange={(e) => setNewStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>End Date</Label>
                    <Input
                      type="date"
                      value={newEndDate}
                      onChange={(e) => setNewEndDate(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              The added lines use the default{" "}
              {config?.priceMode === "markup" ? "markup" : "margin"} (
              {config?.defaultPriceVal ?? 0}%). Per-classification overrides and
              per diem from this builder are not carried onto the quote; adjust
              them on the quote's line items.
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSaveOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button onClick={handleSaveToQuote} disabled={saving}>
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ClipboardList className="mr-2 h-4 w-4" />
              )}
              {saveMode === "new" ? "Create & Add Crew" : "Add Crew to Quote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
