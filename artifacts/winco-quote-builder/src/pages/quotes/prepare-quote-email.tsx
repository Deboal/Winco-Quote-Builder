import { useState } from "react";
import { usePrepareQuoteEmail, getGetQuoteQueryKey, type QuoteDetail, type QuoteDocument } from "@workspace/api-client-react";
import { customFetch } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";

function latest(detail: QuoteDetail) {
  return ["pdf", "xlsx"].flatMap(type => {
    const doc = [...detail.documents].sort((a, b) => b.id - a.id).find(d => d.type === type);
    return doc ? [doc] : [];
  });
}
export function PrepareQuoteEmail({ quoteId }: { quoteId: number }) {
  const prepare = usePrepareQuoteEmail();
  const client = useQueryClient();
  const [prepared, setPrepared] = useState<QuoteDetail | null>(null);
  const [downloaded, setDownloaded] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  async function refresh() {
    const detail = await prepare.mutateAsync({ id: quoteId });
    await client.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
    await client.invalidateQueries({ queryKey: ["/api/quotes"] });
    return detail;
  }
  function failure(error: unknown) {
    toast({ title: "Could not prepare email", description: (error as { data?: { error?: string } }).data?.error ?? "Please retry. No email has been sent.", variant: "destructive" });
  }
  async function start() {
    try { setPrepared(await refresh()); setDownloaded([]); } catch (error) { failure(error); }
  }
  async function download(doc: QuoteDocument) {
    setBusy(true);
    let url: string | undefined;
    try {
      // Download this checked version; opening the draft checks freshness again.
      const blob = await customFetch<Blob>(`/api/documents/${doc.id}/original`, { responseType: "blob" });
      url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `${prepared!.quote.quoteNumber}.${doc.type}`;
      document.body.appendChild(link); link.click(); link.remove();
      setDownloaded(old => [...old, doc.id]);
    } catch (error) { failure(error); }
    finally { if (url) URL.revokeObjectURL(url); setBusy(false); }
  }
  async function openDraft() {
    try {
      const detail = await refresh();
      const docs = latest(detail);
      if (docs.some(doc => !latest(prepared!).some(old => old.id === doc.id))) {
        setPrepared(detail); setDownloaded([]);
        toast({ title: "Quote changed", description: "New documents were prepared. Download the updated PDF before opening your email draft." });
        return;
      }
      const subject = `${detail.quote.quoteNumber} — ${detail.quote.project}`;
      const body = `Hello,\n\nPlease find our quote for ${detail.quote.project} attached.\n\nThank you.`;
      window.location.href = `mailto:${encodeURIComponent(detail.quote.contactEmail ?? "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    } catch (error) { failure(error); }
  }
  const docs = prepared ? latest(prepared) : [];
  const ready = docs.some(doc => doc.type === "pdf" && downloaded.includes(doc.id));
  return <>
    <Button variant="outline" className="w-full mt-2" disabled={prepare.isPending} onClick={start}>
      {prepare.isPending ? "Checking documents…" : "Prepare email"}
    </Button>
    <Dialog open={prepared !== null} onOpenChange={open => { if (!open && !busy && !prepare.isPending) setPrepared(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Prepare quote email</DialogTitle>
          <DialogDescription>
            Download the PDF, then open your email draft and attach the downloaded file. Attachments are not added automatically, and this app does not send email.
          </DialogDescription>
        </DialogHeader>
        {prepared?.quote.status === "confirmed" && <p className="text-sm">Confirmed quote: using its existing documents without regeneration.</p>}
        {docs.map(doc => <Button key={doc.id} variant="outline" disabled={busy || prepare.isPending} onClick={() => download(doc)}>
          Download {doc.type.toUpperCase()}{downloaded.includes(doc.id) ? " (downloaded)" : ""}
        </Button>)}
        <Button disabled={!ready || busy || prepare.isPending} onClick={openDraft}>
          {prepare.isPending ? "Checking documents…" : "Open email draft"}
        </Button>
        <p className="text-xs text-muted-foreground">Documents are checked again before opening the draft. Remember to attach the downloaded files in your email app.</p>
      </DialogContent>
    </Dialog>
  </>;
}
