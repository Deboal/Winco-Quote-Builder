import { useParams, Link } from "wouter";
import { 
  useGetQuote, 
  useUpdateQuote, 
  useGenerateQuoteLineItems, 
  useAddQuoteLineItem, 
  useUpdateQuoteLineItem, 
  useDeleteQuoteLineItem, 
  useAddQuoteLineman, 
  useDeleteQuoteLineman, 
  useGetQuotePreview, 
  useProduceQuoteDocuments, 
  useEmailQuote, 
  useListRateSchedules, 
  useListMarginTiers, 
  useListAircraft,
  useListLocals, 
  useListClassifications,
  getGetQuoteQueryKey
} from "@workspace/api-client-react";
import { ArrowLeft, Loader2, Save, FileText, Download, Mail, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { QuoteUpdateStatus } from "@workspace/api-client-react";
import type { Quote } from "@workspace/api-client-react";
import { useState } from "react";

export default function QuoteWorkspace() {
  const { id } = useParams<{ id: string }>();
  const quoteId = parseInt(id || "0", 10);
  const queryClient = useQueryClient();

  const { data: quoteDetail, isLoading } = useGetQuote(quoteId, { 
    query: { 
      enabled: !!quoteId,
      queryKey: getGetQuoteQueryKey(quoteId)
    } 
  });

  const { data: preview } = useGetQuotePreview(quoteId, {
    query: { enabled: !!quoteId, queryKey: ["preview", quoteId] }
  });

  const updateQuote = useUpdateQuote();
  const generateLines = useGenerateQuoteLineItems();
  const produceDocs = useProduceQuoteDocuments();

  const [activeTab, setActiveTab] = useState("info");

  if (isLoading) {
    return <div className="p-8 flex items-center justify-center min-h-[50vh]"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  if (!quoteDetail) {
    return <div className="p-8">Quote not found.</div>;
  }

  const { quote, lineItems, lineman, documents } = quoteDetail;

  const handleStatusChange = async (newStatus: QuoteUpdateStatus) => {
    try {
      await updateQuote.mutateAsync({ id: quoteId, data: { status: newStatus } });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      toast({ title: `Status updated to ${newStatus}` });
    } catch (e) {
      toast({ title: "Failed to update status", variant: "destructive" });
    }
  };

  const handleGenerateLines = async () => {
    try {
      await generateLines.mutateAsync({ id: quoteId });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      toast({ title: "Line items generated successfully" });
    } catch (e) {
      toast({ title: "Failed to generate lines", variant: "destructive" });
    }
  };

  const handleProduceDocs = async () => {
    try {
      await produceDocs.mutateAsync({ id: quoteId });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      toast({ title: "Documents produced successfully" });
    } catch (e) {
      toast({ title: "Failed to produce documents", variant: "destructive" });
    }
  };

  return (
    <div className="flex flex-col h-full bg-gray-50">
      <header className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between shrink-0 shadow-sm sticky top-0 z-10">
        <div className="flex items-center gap-4">
          <Link href="/quotes">
            <Button variant="outline" size="icon" className="h-8 w-8">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-gray-900">{quote.quoteNumber}</h1>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                quote.status === 'draft' ? 'bg-gray-100 text-gray-800 border-gray-200' :
                quote.status === 'confirmed' ? 'bg-blue-100 text-blue-800 border-blue-200' :
                'bg-green-100 text-green-800 border-green-200'
              }`}>
                {quote.status.toUpperCase()}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{quote.customer} • {quote.project}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {quote.status === 'draft' && (
            <Button variant="outline" onClick={() => handleStatusChange('confirmed')}>Mark Confirmed</Button>
          )}
          <Button variant="outline" onClick={() => setActiveTab('preview')}>Preview</Button>
          <Button onClick={handleProduceDocs} disabled={produceDocs.isPending}>
            {produceDocs.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileText className="h-4 w-4 mr-2" />}
            Produce Documents
          </Button>
        </div>
      </header>

      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-[1400px] mx-auto">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="grid w-full grid-cols-5 lg:w-[800px] bg-white border mb-6 h-12 shadow-sm">
              <TabsTrigger value="info" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary h-10">1. Info</TabsTrigger>
              <TabsTrigger value="pricing" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary h-10">2. Pricing Path</TabsTrigger>
              <TabsTrigger value="lines" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary h-10">3. Line Items</TabsTrigger>
              <TabsTrigger value="crew" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary h-10">4. Crew</TabsTrigger>
              <TabsTrigger value="preview" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary h-10">5. Preview</TabsTrigger>
            </TabsList>

            <TabsContent value="info" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Project Information</CardTitle>
                  <CardDescription>Update general details for this quote.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Customer</Label>
                      <Input defaultValue={quote.customer} />
                    </div>
                    <div className="space-y-2">
                      <Label>Project Name</Label>
                      <Input defaultValue={quote.project} />
                    </div>
                    <div className="space-y-2">
                      <Label>Contact Name</Label>
                      <Input defaultValue={quote.contactName || ''} />
                    </div>
                    <div className="space-y-2">
                      <Label>Contact Email</Label>
                      <Input defaultValue={quote.contactEmail || ''} />
                    </div>
                  </div>
                  <Button><Save className="w-4 h-4 mr-2"/> Save Info</Button>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="pricing" className="space-y-6">
              <PricingConfigTab
                key={quote.id}
                quote={quote}
                quoteId={quoteId}
                onSaved={() =>
                  queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) })
                }
              />
            </TabsContent>

            <TabsContent value="lines" className="space-y-6">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Line Items</CardTitle>
                    <CardDescription>Manage estimate line items per year.</CardDescription>
                  </div>
                  <Button onClick={handleGenerateLines} disabled={generateLines.isPending}>
                    {generateLines.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin"/> : <Plus className="w-4 h-4 mr-2"/>}
                    Auto-Generate Lines
                  </Button>
                </CardHeader>
                <CardContent>
                  {lineItems.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground border border-dashed rounded">
                      No line items generated yet.
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {Array.from({length: quote.numYears}).map((_, i) => {
                        const year = quote.startYear + i;
                        const yearItems = lineItems.filter(l => l.year === year);
                        return (
                          <div key={year} className="border rounded-md overflow-hidden">
                            <div className="bg-gray-100 px-4 py-2 font-medium text-sm flex justify-between">
                              <span>Year {year}</span>
                              <span>{yearItems.length} items</span>
                            </div>
                            <table className="w-full text-sm">
                              <thead className="bg-white border-b">
                                <tr>
                                  <th className="px-4 py-2 text-left">Label</th>
                                  <th className="px-4 py-2 text-left">Units</th>
                                  <th className="px-4 py-2 text-right">Rate</th>
                                  <th className="px-4 py-2 text-right">Extension</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y bg-white">
                                {yearItems.map(item => (
                                  <tr key={item.id}>
                                    <td className="px-4 py-2">{item.label}</td>
                                    <td className="px-4 py-2">{item.units}</td>
                                    <td className="px-4 py-2 text-right">${item.rate.toFixed(2)}</td>
                                    <td className="px-4 py-2 text-right font-medium">${item.extension.toFixed(2)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="crew" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Lineman Crew</CardTitle>
                  <CardDescription>Optionally add lineman labor to this quote.</CardDescription>
                </CardHeader>
                <CardContent>
                  {lineman.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground border border-dashed rounded">
                      No crew defined.
                    </div>
                  ) : (
                    <div className="border rounded-md p-4 bg-white">
                      <p>Crew data will appear here.</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="preview" className="space-y-6">
              <div className="grid md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Estimate Preview</CardTitle>
                      <CardDescription>Customer-facing financial summary.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {preview ? (
                        <div className="space-y-6">
                          {preview.years.map(y => (
                            <div key={y.year} className="border rounded bg-white overflow-hidden shadow-sm">
                              <div className="bg-primary/10 px-4 py-3 border-b flex justify-between font-bold text-gray-900">
                                <span>{y.year} Total</span>
                                <span>${y.projectTotal.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                              </div>
                              <div className="p-4 space-y-4">
                                {y.sections.map(s => (
                                  <div key={s.section}>
                                    <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">{s.label}</h4>
                                    <div className="space-y-1">
                                      {s.items.map(item => (
                                        <div key={item.id} className="flex justify-between text-sm">
                                          <span>{item.label}</span>
                                          <span>${item.extension.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="flex justify-between text-sm font-medium mt-2 pt-2 border-t text-gray-700">
                                      <span>Subtotal</span>
                                      <span>${s.subtotal.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                          <div className="bg-gray-900 text-white p-4 rounded-lg flex justify-between items-center shadow-md">
                            <span className="text-lg font-bold">Grand Total</span>
                            <span className="text-2xl font-bold text-primary">${preview.grandTotal.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="text-center py-8 text-muted-foreground">Preview not available. Generate lines first.</div>
                      )}
                    </CardContent>
                  </Card>
                </div>
                
                <div className="space-y-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Documents</CardTitle>
                      <CardDescription>Generated PDFs and Excel files.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {documents.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-4">No documents produced yet.</p>
                      ) : (
                        <ul className="space-y-2">
                          {documents.map(doc => (
                            <li key={doc.id} className="flex items-center justify-between p-3 border rounded-md bg-gray-50 hover:bg-gray-100 transition-colors">
                              <div className="flex items-center gap-2">
                                <FileText className={`h-4 w-4 ${doc.type === 'pdf' ? 'text-red-500' : 'text-green-600'}`} />
                                <span className="text-sm font-medium uppercase">{doc.type}</span>
                              </div>
                              <Button variant="ghost" size="sm" asChild>
                                <a href={doc.downloadUrl} target="_blank" rel="noreferrer">
                                  <Download className="h-4 w-4" />
                                </a>
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                      
                      <div className="mt-4 pt-4 border-t">
                        <Button className="w-full" onClick={handleProduceDocs} disabled={produceDocs.isPending}>
                          {produceDocs.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
                          Produce New Version
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}

function PricingConfigTab({
  quote,
  quoteId,
  onSaved,
}: {
  quote: Quote;
  quoteId: number;
  onSaved: () => void;
}) {
  const updateQuote = useUpdateQuote();
  const { data: aircraft = [] } = useListAircraft({
    query: { queryKey: ["/api/aircraft"] },
  });
  const { data: marginTiers = [] } = useListMarginTiers({
    query: { queryKey: ["/api/margin-tiers"] },
  });

  const defaultTier = marginTiers.find((t) => t.isDefault);

  const [pricingPath, setPricingPath] = useState(quote.pricingPath);
  const [startYear, setStartYear] = useState(quote.startYear);
  const [numYears, setNumYears] = useState(quote.numYears);
  const [aircraftRequested, setAircraftRequested] = useState(quote.aircraftRequested ?? "");
  const [marginTierId, setMarginTierId] = useState<number | null>(quote.marginTierId ?? null);

  const isLargeProject = pricingPath === "large_project";
  const effectiveTierId = marginTierId ?? defaultTier?.id ?? null;

  const handleSave = async () => {
    if (isLargeProject && !aircraftRequested) {
      toast({ title: "Select an aircraft for large project pricing", variant: "destructive" });
      return;
    }
    try {
      await updateQuote.mutateAsync({
        id: quoteId,
        data: {
          pricingPath,
          startYear,
          numYears,
          ...(isLargeProject
            ? {
                aircraftRequested,
                ...(effectiveTierId != null ? { marginTierId: effectiveTierId } : {}),
              }
            : {}),
        },
      });
      onSaved();
      toast({ title: "Pricing configuration saved" });
    } catch {
      toast({ title: "Failed to save pricing", variant: "destructive" });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pricing Configuration</CardTitle>
        <CardDescription>Configure how this quote is priced.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Pricing Path</Label>
            <Select
              value={pricingPath}
              onValueChange={(v) => setPricingPath(v as Quote["pricingPath"])}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="large_project">Large Project</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Start Year</Label>
            <Input
              type="number"
              value={startYear}
              onChange={(e) => setStartYear(parseInt(e.target.value, 10) || 0)}
            />
          </div>
          <div className="space-y-2">
            <Label>Duration (Years)</Label>
            <Input
              type="number"
              value={numYears}
              onChange={(e) => setNumYears(parseInt(e.target.value, 10) || 1)}
            />
          </div>
        </div>

        {isLargeProject && (
          <div className="grid grid-cols-2 gap-4 rounded-md border bg-gray-50 p-4">
            <div className="space-y-2">
              <Label>Aircraft</Label>
              <Select
                value={aircraftRequested || undefined}
                onValueChange={setAircraftRequested}
              >
                <SelectTrigger><SelectValue placeholder="Select aircraft" /></SelectTrigger>
                <SelectContent>
                  {aircraft
                    .filter((a) => a.active)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.name}>
                        {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Target Margin</Label>
              <Select
                value={effectiveTierId != null ? String(effectiveTierId) : undefined}
                onValueChange={(v) => setMarginTierId(parseInt(v, 10))}
              >
                <SelectTrigger><SelectValue placeholder="Select margin" /></SelectTrigger>
                <SelectContent>
                  {marginTiers.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.label}
                      {t.isDefault ? " (default)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="col-span-2 text-xs text-muted-foreground">
              Large project rates escalate the {startYear ? `2024 base cost to ${startYear}` : "base cost"}{" "}
              at the configured annual inflation (default 5%), then apply the selected target
              margin (sell = cost ÷ (1 − margin)). Save, then use Auto-Generate Lines.
            </p>
          </div>
        )}

        <Button onClick={handleSave} disabled={updateQuote.isPending}>
          {updateQuote.isPending ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-2" />
          )}
          Save Pricing
        </Button>
      </CardContent>
    </Card>
  );
}
