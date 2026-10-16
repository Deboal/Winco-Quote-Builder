import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRefreshQuoteDocumentsBulk, type DocumentRefreshResult } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export function BulkDocumentRefresh({ quotes }: { quotes: { id: number; quoteNumber: string; customer: string; status: string }[] }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<DocumentRefreshResult[]>([]);
  const refresh = useRefreshQuoteDocumentsBulk();
  const client = useQueryClient();
  async function run() {
    setRunning(true);
    setResults([]);
    // One quote per request: bounded work with visible progress, no long batch timeout.
    for (const quoteId of selected) {
      try {
        const rows = await refresh.mutateAsync({ data: { quoteIds: [quoteId] } });
        setResults(old => [...old, ...rows]);
      } catch {
        setResults(old => [...old, { quoteId, outcome: "failed", message: "Request failed. Retry; already-current documents will not be duplicated." }]);
      }
    }
    await client.invalidateQueries();
    setRunning(false);
  }
  return <>
    <Button variant="outline" onClick={() => { setSelected([]); setResults([]); setOpen(true); }}>Refresh quote documents</Button>
    <Dialog open={open} onOpenChange={value => { if (!running) setOpen(value); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Refresh quote documents</DialogTitle>
          <DialogDescription>
            Select up to 10 quotes from the current search. Creates fresh PDF and Excel versions only when needed, using saved pricing. Previous versions are retained. Confirmed quotes are skipped.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={running} className="max-h-64 overflow-y-auto space-y-2 border rounded p-3">
          <legend className="text-sm">Quotes ({selected.length}/10 selected)</legend>
          {quotes.length === 0 && <p>No matching quotes.</p>}
          {quotes.map(quote => <label key={quote.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={selected.includes(quote.id)}
              disabled={!selected.includes(quote.id) && selected.length >= 10}
              onChange={e => setSelected(old => e.target.checked ? [...old, quote.id] : old.filter(id => id !== quote.id))} />
            <span>{quote.quoteNumber} — {quote.customer} {quote.status === "confirmed" ? "(protected)" : ""}</span>
          </label>)}
        </fieldset>
        {results.length > 0 && <ul aria-live="polite" className="max-h-40 overflow-y-auto text-sm space-y-2">
          {results.map(result => <li key={result.quoteId} className={result.outcome === "failed" ? "text-red-700" : ""}>
            <strong>{quotes.find(q => q.id === result.quoteId)?.quoteNumber ?? result.quoteId}:</strong> {result.message}
          </li>)}
        </ul>}
        <Button disabled={running || selected.length === 0} onClick={run}>
          {running ? `Refreshing ${Math.min(results.length + 1, selected.length)} of ${selected.length}…` : "Refresh selected quotes"}
        </Button>
      </DialogContent>
    </Dialog>
  </>;
}
