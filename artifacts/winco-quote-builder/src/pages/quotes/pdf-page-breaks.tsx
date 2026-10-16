import { useState } from "react";
import { useUpdateQuote, type Quote, type QuotePreview } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";

export function PdfPageBreaks({ quote, preview, onSaved }: {
  quote: Quote; preview: QuotePreview; onSaved: () => Promise<void>;
}) {
  const { user } = useAuth();
  const canEdit = user?.role === "Administrator" || user?.role === "Estimator";
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = draft ?? quote.pageBreaks ?? [];
  const update = useUpdateQuote();
  const toggle = (key: string) => setDraft(selected.includes(key)
    ? selected.filter(k => k !== key) : [...selected, key]);
  const save = async (value: string[]) => {
    try {
      await update.mutateAsync({ id: quote.id, data: { pageBreaks: value } });
      await onSaved(); setDraft(null);
      toast({ title: "PDF layout saved", description: "Produce Documents to create a new PDF with these page breaks." });
    } catch {
      toast({ title: "Could not save PDF layout", variant: "destructive" });
    }
  };
  return <section className="rounded-lg border bg-white p-5 space-y-4" aria-label="PDF page breaks">
    <div>
      <h3 className="font-semibold">PDF page breaks</h3>
      <p className="text-sm text-muted-foreground">Automatic layout is the default. Choose “Start on a new page” for a year or pricing section. A year and its first section share one break.</p>
      <p className="text-sm text-muted-foreground">These settings only affect newly produced PDFs, not pricing or Excel. Previously produced files are unchanged.</p>
    </div>
    <fieldset disabled={!canEdit || update.isPending} className="space-y-3">
      {preview.years.map(yr => <div key={yr.year} className="border rounded-md p-3 space-y-2">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" checked={selected.includes(`${yr.year}:year`)} onChange={() => toggle(`${yr.year}:year`)} />
          {yr.year} — Start on a new page
        </label>
        {yr.sections.map(sec => <label key={sec.section} className="flex items-center gap-2 ml-5 text-sm">
          <input type="checkbox" checked={selected.includes(`${yr.year}:${sec.section}`)} onChange={() => toggle(`${yr.year}:${sec.section}`)} />
          {sec.label} — Start on a new page
        </label>)}
      </div>)}
      {canEdit && <div className="flex gap-2">
        <Button type="button" disabled={draft === null} onClick={() => save(selected)}>Save PDF layout</Button>
        <Button type="button" variant="outline" onClick={() => save([])}>Reset to automatic</Button>
      </div>}
    </fieldset>
    {draft !== null && <p role="status" className="text-sm text-amber-800">Unsaved layout changes — save before producing documents.</p>}
  </section>;
}
