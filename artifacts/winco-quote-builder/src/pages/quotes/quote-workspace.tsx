import { useParams, Link, useLocation } from "wouter";
import { 
  useGetQuote, 
  useUpdateQuote, 
  useGenerateQuoteLineItems, 
  useAddQuoteLineItem, 
  useUpdateQuoteLineItem, 
  useArrangeQuoteLineItems,
  useDeleteQuoteLineItem, 
  useAddQuoteLineman, 
  useDeleteQuoteLineman, 
  useGetQuotePreview, 
  useProduceQuoteDocuments, 
  useDuplicateQuote,
  useListRateSchedules, 
  useListMarginTiers, 
  useListRateSets,
  useListAircraft,
  useListLargeProjectCostBasis,
  useListClassifications,
  useListSignatories,
  useListQuoteCustomers,
  useAddQuoteAircraft,
  useUpdateQuoteAircraft,
  useDeleteQuoteAircraft,
  useRequestUploadUrl,
  getGetQuoteQueryKey,
  customFetch
} from "@workspace/api-client-react";
import { ArrowLeft, Loader2, Save, FileText, Download, Plus, Trash2, Eye, Upload, X, Image as ImageIcon, AlertTriangle, GripVertical, Copy, RefreshCw, CheckCircle2 } from "lucide-react";
import { Reorder, useDragControls } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { formatCurrency } from "@/lib/utils";
import { QuoteUpdateStatus, QuoteLineItemSection } from "@workspace/api-client-react";
import type { Quote, QuoteLineItem, QuoteAircraft, QuoteLinemanDetail, LineItemInputSection } from "@workspace/api-client-react";
import { useState, useEffect, useRef } from "react";
import { QuotePreviewDocument } from "./quote-preview-document";
import { LargeProjectExtrasFields, emptyExtras } from "./large-project-extras";
import { PdfPageBreaks } from "./pdf-page-breaks";
import { PrepareQuoteEmail } from "./prepare-quote-email";
import { useAuth } from "@/lib/auth";
import { LinemanRateBuilder, type FuseCrewConfig } from "../lineman/lineman-rate-builder";
import { scheduleWeeklyHours } from "../lineman/calc";
import { CustomerAutocomplete } from "@/components/customer-autocomplete";
import { defaultUnitsForLabel, displayLineNoun, inferLineNounFromLabel } from "./line-item-noun";
import type { QuoteCustomer } from "@workspace/api-client-react";

// Shared indicator + action for when the priced line items are "behind" the
// quote's latest pricing inputs. Used on the Preview and Line Items tabs.
function PreviewStaleBanner({
  stale,
  onRegenerate,
  regenerating,
}: {
  stale: boolean;
  onRegenerate: () => void;
  regenerating: boolean;
}) {
  if (!stale) {
    return (
      <div className="flex items-center gap-2 text-sm text-emerald-700">
        <CheckCircle2 className="h-4 w-4" />
        <span>Preview is up to date with the latest pricing inputs.</span>
      </div>
    );
  }
  return (
    <Alert className="border-[#FCB033] bg-[#FCB033]/10">
      <AlertTriangle className="h-4 w-4 text-[#212934]" />
      <AlertTitle className="text-[#212934]">Preview is behind your latest changes</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-[#212934]">
            Pricing inputs changed since the line items were last generated. Regenerate to update the preview, PDF, and Excel.
          </span>
          <Button
            size="sm"
            onClick={onRegenerate}
            disabled={regenerating}
            className="shrink-0 bg-[#212934] text-white hover:bg-[#212934]/90"
          >
            {regenerating ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            Regenerate
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

export default function QuoteWorkspace() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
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

  const { data: signatories = [] } = useListSignatories({
    query: { queryKey: ["/api/signatories"] }
  });
  const activeSignatories = signatories.filter((s) => s.active);

  const { data: quoteCustomers = [] } = useListQuoteCustomers();

  const { user } = useAuth();
  const updateQuote = useUpdateQuote();
  const requestUploadUrl = useRequestUploadUrl();
  const generateLines = useGenerateQuoteLineItems();
  const produceDocs = useProduceQuoteDocuments();
  const duplicateQuote = useDuplicateQuote();

  const [activeTab, setActiveTab] = useState("info");
  const [generateWarnings, setGenerateWarnings] = useState<string[]>([]);
  const [infoForm, setInfoForm] = useState<{
    customer: string;
    project: string;
    contactName: string;
    contactEmail: string;
    contactPhone: string;
    owner: string;
    aircraftRequested: string;
    dateRange: string;
    duration: string;
    workProcedure: string;
    issuedBy: string;
    wincoContactEmail: string;
    wincoContactPhone: string;
    dateIssued: string;
    customerLogoPath: string;
    signatoryName: string;
    signatoryTitle: string;
    signatoryEntity: string;
    signatoryLabel: string;
    signatoryPreset: string;
    signatory2Name: string;
    signatory2Title: string;
    signatory2Entity: string;
    signatory2Label: string;
    signatory2Preset: string;
  } | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [downloadingDocId, setDownloadingDocId] = useState<number | null>(null);
  const [previewingDocId, setPreviewingDocId] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  if (isLoading) {
    return <div className="p-8 flex items-center justify-center min-h-[50vh]"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  if (!quoteDetail) {
    return <div className="p-8">Quote not found.</div>;
  }

  const { quote, lineItems, lineman, documents, aircraft } = quoteDetail;
  const sortedDocuments = [...documents].sort((a, b) => b.id - a.id);
  const currentDocumentIds = new Set(["pdf", "xlsx"].map(type => sortedDocuments.find(doc => doc.type === type)?.id));
  const documentUrl = (doc: { id: number; downloadUrl?: string }) =>
    currentDocumentIds.has(doc.id) ? doc.downloadUrl ?? `/api/documents/${doc.id}/download` : `/api/documents/${doc.id}/original`;

  function deriveSignatoryPreset(name: string | null | undefined, title: string | null | undefined, entity: string | null | undefined): string {
    if (!name && !title && !entity) return "none";
    const match = activeSignatories.find(
      (s) => s.name === (name ?? "") && s.title === (title ?? "") && s.entity === (entity ?? ""),
    );
    if (match) return `sig-${match.id}`;
    return "custom";
  }

  const info = infoForm ?? {
    customer: quote.customer,
    project: quote.project,
    contactName: quote.contactName || "",
    contactEmail: quote.contactEmail || "",
    contactPhone: quote.contactPhone || "",
    owner: quote.owner || "",
    aircraftRequested: quote.aircraftRequested || "",
    dateRange: quote.dateRange || "",
    duration: quote.duration || "",
    workProcedure: quote.workProcedure || "",
    issuedBy: quote.issuedBy || "",
    wincoContactEmail: quote.wincoContactEmail || "",
    wincoContactPhone: quote.wincoContactPhone || "",
    dateIssued: quote.dateIssued || "",
    customerLogoPath: quote.customerLogoPath || "",
    signatoryName: quote.signatoryName || "",
    signatoryTitle: quote.signatoryTitle || "",
    signatoryEntity: quote.signatoryEntity || "",
    signatoryLabel: quote.signatoryLabel || "",
    signatoryPreset: deriveSignatoryPreset(quote.signatoryName, quote.signatoryTitle, quote.signatoryEntity),
    signatory2Name: quote.signatory2Name || "",
    signatory2Title: quote.signatory2Title || "",
    signatory2Entity: quote.signatory2Entity || "",
    signatory2Label: quote.signatory2Label || "",
    signatory2Preset: deriveSignatoryPreset(quote.signatory2Name, quote.signatory2Title, quote.signatory2Entity),
  };

  const handleSelectCustomer = (c: QuoteCustomer) => {
    setInfoForm({
      ...info,
      customer: c.customer,
      contactName: c.contactName ?? "",
      contactEmail: c.contactEmail ?? "",
      contactPhone: c.contactPhone ?? "",
    });
  };

  const handleSaveInfo = async () => {
    try {
      await updateQuote.mutateAsync({
        id: quoteId,
        data: {
          customer: info.customer,
          project: info.project,
          contactName: info.contactName,
          contactEmail: info.contactEmail,
          contactPhone: info.contactPhone,
          owner: info.owner,
          aircraftRequested: info.aircraftRequested,
          dateRange: info.dateRange,
          duration: info.duration,
          workProcedure: info.workProcedure,
          issuedBy: info.issuedBy,
          wincoContactEmail: info.wincoContactEmail,
          wincoContactPhone: info.wincoContactPhone,
          dateIssued: info.dateIssued,
          customerLogoPath: info.customerLogoPath ? info.customerLogoPath : null,
          signatoryName: info.signatoryName || null,
          signatoryTitle: info.signatoryTitle || null,
          signatoryEntity: info.signatoryEntity || null,
          signatoryLabel: info.signatoryLabel || null,
          signatory2Name: info.signatory2Name || null,
          signatory2Title: info.signatory2Title || null,
          signatory2Entity: info.signatory2Entity || null,
          signatory2Label: info.signatory2Label || null,
        },
      });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      setInfoForm(null);
      toast({ title: "Project info saved" });
    } catch (e) {
      toast({ title: "Failed to save info", variant: "destructive" });
    }
  };

  const handleLogoFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast({ title: "Please choose an image file", variant: "destructive" });
      return;
    }
    setUploadingLogo(true);
    try {
      const { uploadURL, objectPath } = await requestUploadUrl.mutateAsync({
        data: {
          name: file.name,
          size: file.size,
          contentType: file.type || "application/octet-stream",
        },
      });
      const put = await fetch(uploadURL, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type || "application/octet-stream" },
      });
      if (!put.ok) throw new Error("upload failed");
      setInfoForm({ ...info, customerLogoPath: objectPath });
      toast({ title: "Logo uploaded — click Save Info to apply" });
    } catch (e) {
      toast({ title: "Logo upload failed", variant: "destructive" });
    } finally {
      setUploadingLogo(false);
    }
  };

  const logoSrc = (p: string): string => {
    if (!p) return "";
    if (/^https?:\/\//i.test(p)) return p;
    if (p.startsWith("/objects/")) return `/api/storage${p}`;
    return p;
  };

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
      const result = await generateLines.mutateAsync({ id: quoteId });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      queryClient.invalidateQueries({ queryKey: ["preview", quoteId] });
      const warnings = result?.warnings ?? [];
      setGenerateWarnings(warnings);
      if (warnings.length) {
        toast({
          title: "Some quote resources could not be priced",
          description: warnings.join(" "),
          variant: "destructive",
        });
      } else {
        toast({ title: "Line items generated successfully" });
      }
    } catch (e) {
      const message = (e as { data?: { error?: string } }).data?.error ?? "Please try again.";
      setGenerateWarnings([message]);
      toast({ title: "Failed to generate lines", description: message, variant: "destructive" });
    }
  };

  const handleProduceDocs = async () => {
    try {
      await produceDocs.mutateAsync({ id: quoteId });
      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      toast({ title: "Documents produced successfully" });
    } catch (e) {
      toast({ title: "Failed to produce documents", description: (e as { data?: { error?: string } }).data?.error ?? "Please retry.", variant: "destructive" });
    }
  };

  const handleDuplicate = async () => {
    try {
      const result = await duplicateQuote.mutateAsync({ id: quoteId });
      await queryClient.invalidateQueries({ queryKey: ["/api/quotes"] });
      toast({ title: "Quote duplicated", description: `Created ${result.quote.quoteNumber}` });
      navigate(`/quotes/${result.quote.id}`);
    } catch {
      toast({ title: "Failed to duplicate quote", variant: "destructive" });
    }
  };

  const closePreview = () => {
    setPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const handlePreviewDoc = async (doc: { id: number; type: string; downloadUrl?: string }) => {
    const url = documentUrl(doc);
    setPreviewingDocId(doc.id);
    try {
      const blob = await customFetch<Blob>(url, { responseType: "blob", cache: "no-store" });
      void queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      const pdfBlob = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
      const objectUrl = URL.createObjectURL(pdfBlob);
      setPreviewUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return objectUrl;
      });
    } catch (e) {
      toast({ title: "Failed to preview document", description: "Document refresh or download failed. No outdated PDF was opened. Please retry.", variant: "destructive" });
    } finally {
      setPreviewingDocId(null);
    }
  };

  const handleDownloadDoc = async (doc: { id: number; type: string; filePath?: string; downloadUrl?: string }) => {
    const url = documentUrl(doc);
    setDownloadingDocId(doc.id);
    let objectUrl: string | null = null;
    try {
      const blob = await customFetch<Blob>(url, { responseType: "blob", cache: "no-store" });
      void queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
      const basename = doc.filePath ? doc.filePath.split(/[\\/]/).pop() : undefined;
      const filename = currentDocumentIds.has(doc.id)
        ? `${quote.quoteNumber}.${doc.type === "pdf" ? "pdf" : "xlsx"}`
        : basename || `quote-${quoteId}-document-${doc.id}.${doc.type === "pdf" ? "pdf" : "xlsx"}`;
      objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast({ title: "Failed to download document", description: "Document refresh or download failed. Please retry; outdated documents are not used as a fallback.", variant: "destructive" });
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setDownloadingDocId(null);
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
          <Button variant="outline" onClick={handleDuplicate} disabled={duplicateQuote.isPending} title="Duplicate this quote into a new draft">
            {duplicateQuote.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Copy className="h-4 w-4 mr-2" />}
            Duplicate
          </Button>
          <Button onClick={handleProduceDocs} disabled={produceDocs.isPending || quote.status === "confirmed" || user?.role === "Viewer"}>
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
                  <CardDescription>General details for this quote. These appear on the produced PDF and Excel documents.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Customer</Label>
                      <CustomerAutocomplete
                        value={info.customer}
                        onChange={(val) => setInfoForm({ ...info, customer: val })}
                        customers={quoteCustomers}
                        onSelectCustomer={handleSelectCustomer}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Project Name</Label>
                      <Input value={info.project} onChange={(e) => setInfoForm({ ...info, project: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Owner</Label>
                      <Input value={info.owner} onChange={(e) => setInfoForm({ ...info, owner: e.target.value })} />
                    </div>
                    {!quote.excludeAircraft && (
                      <div className="space-y-2">
                        <Label>Aircraft Requested</Label>
                        <Input
                          value={info.aircraftRequested}
                          onChange={(e) => setInfoForm({ ...info, aircraftRequested: e.target.value })}
                          placeholder="Used only if no aircraft are listed on the Pricing Path tab"
                        />
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label>Date Range</Label>
                      <Input
                        value={info.dateRange}
                        onChange={(e) => setInfoForm({ ...info, dateRange: e.target.value })}
                        placeholder="Used only if no start/end dates are set on the Pricing Path tab"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Duration</Label>
                      <Input value={info.duration} onChange={(e) => setInfoForm({ ...info, duration: e.target.value })} />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Work Procedure</Label>
                    <Textarea
                      value={info.workProcedure}
                      onChange={(e) => setInfoForm({ ...info, workProcedure: e.target.value })}
                      rows={3}
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Customer Contact</CardTitle>
                  <CardDescription>Primary contact for this customer.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Contact Name</Label>
                      <Input value={info.contactName} onChange={(e) => setInfoForm({ ...info, contactName: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Contact Email</Label>
                      <Input value={info.contactEmail} onChange={(e) => setInfoForm({ ...info, contactEmail: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Contact Phone</Label>
                      <Input value={info.contactPhone} onChange={(e) => setInfoForm({ ...info, contactPhone: e.target.value })} />
                    </div>
                  </div>
                  <div className="space-y-2 pt-2">
                    <Label>Customer Logo</Label>
                    <p className="text-sm text-muted-foreground">
                      Upload an image or paste an image URL. It appears in the header of the produced PDF and Excel. Leave blank to use the customer name instead.
                    </p>
                    <div className="flex items-start gap-4">
                      <div className="flex h-24 w-44 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                        {info.customerLogoPath ? (
                          <img
                            src={logoSrc(info.customerLogoPath)}
                            alt="Customer logo"
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <ImageIcon className="h-8 w-8 text-muted-foreground" />
                        )}
                      </div>
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id="logo-upload"
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleLogoFile(f);
                              e.target.value = "";
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={uploadingLogo}
                            onClick={() => document.getElementById("logo-upload")?.click()}
                          >
                            {uploadingLogo ? (
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            ) : (
                              <Upload className="mr-2 h-4 w-4" />
                            )}
                            Upload Image
                          </Button>
                          {info.customerLogoPath && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setInfoForm({ ...info, customerLogoPath: "" })}
                            >
                              <X className="mr-2 h-4 w-4" /> Remove
                            </Button>
                          )}
                        </div>
                        <Input
                          value={info.customerLogoPath}
                          onChange={(e) => setInfoForm({ ...info, customerLogoPath: e.target.value })}
                          placeholder="https://example.com/logo.png"
                        />
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Quote Issuance</CardTitle>
                  <CardDescription>Who issued this quote and the Winco contact details shown to the customer.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Issued By</Label>
                      <Input value={info.issuedBy} onChange={(e) => setInfoForm({ ...info, issuedBy: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Date Issued</Label>
                      <Input
                        value={info.dateIssued}
                        onChange={(e) => setInfoForm({ ...info, dateIssued: e.target.value })}
                        placeholder="e.g. June 11, 2026"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Winco Contact Email</Label>
                      <Input value={info.wincoContactEmail} onChange={(e) => setInfoForm({ ...info, wincoContactEmail: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Winco Contact Phone</Label>
                      <Input value={info.wincoContactPhone} onChange={(e) => setInfoForm({ ...info, wincoContactPhone: e.target.value })} />
                    </div>
                  </div>
                  <div className="space-y-3 pt-2 border-t">
                    <div>
                      <Label>Signatories</Label>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Up to two signature blocks shown on the produced PDF and
                        Excel (e.g. Project Manager and President).
                      </p>
                    </div>

                    {/* Signatory 1 */}
                    <div className="space-y-2">
                      <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Signatory 1
                      </Label>
                      <Select
                        value={info.signatoryPreset}
                        onValueChange={(val) => {
                          if (val === "none") {
                            setInfoForm({ ...info, signatoryPreset: "none", signatoryName: "", signatoryTitle: "", signatoryEntity: "", signatoryLabel: "" });
                          } else if (val === "custom") {
                            setInfoForm({ ...info, signatoryPreset: "custom" });
                          } else {
                            const sig = activeSignatories.find((s) => `sig-${s.id}` === val);
                            if (sig) {
                              setInfoForm({ ...info, signatoryPreset: val, signatoryName: sig.name, signatoryTitle: sig.title, signatoryEntity: sig.entity, signatoryLabel: "" });
                            }
                          }
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select signatory…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">— None (generic) —</SelectItem>
                          {activeSignatories.map((s) => (
                            <SelectItem key={s.id} value={`sig-${s.id}`}>
                              {s.name}{s.title || s.entity ? ` — ${[s.title, s.entity].filter(Boolean).join(", ")}` : ""}
                            </SelectItem>
                          ))}
                          <SelectItem value="custom">Custom…</SelectItem>
                        </SelectContent>
                      </Select>
                      {info.signatoryPreset !== "none" && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Role label</Label>
                            <Input
                              value={info.signatoryLabel}
                              onChange={(e) => setInfoForm({ ...info, signatoryLabel: e.target.value })}
                              placeholder="Project Manager"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Name</Label>
                            <Input
                              value={info.signatoryName}
                              onChange={(e) => setInfoForm({ ...info, signatoryName: e.target.value })}
                              placeholder="Full name"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Title</Label>
                            <Input
                              value={info.signatoryTitle}
                              onChange={(e) => setInfoForm({ ...info, signatoryTitle: e.target.value })}
                              placeholder="President"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Entity</Label>
                            <Input
                              value={info.signatoryEntity}
                              onChange={(e) => setInfoForm({ ...info, signatoryEntity: e.target.value })}
                              placeholder="Winco, Inc."
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Signatory 2 */}
                    <div className="space-y-2 pt-2 border-t">
                      <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Signatory 2 (optional)
                      </Label>
                      <Select
                        value={info.signatory2Preset}
                        onValueChange={(val) => {
                          if (val === "none") {
                            setInfoForm({ ...info, signatory2Preset: "none", signatory2Name: "", signatory2Title: "", signatory2Entity: "", signatory2Label: "" });
                          } else if (val === "custom") {
                            setInfoForm({ ...info, signatory2Preset: "custom" });
                          } else {
                            const sig = activeSignatories.find((s) => `sig-${s.id}` === val);
                            if (sig) {
                              setInfoForm({ ...info, signatory2Preset: val, signatory2Name: sig.name, signatory2Title: sig.title, signatory2Entity: sig.entity, signatory2Label: "" });
                            }
                          }
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select signatory…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">— None —</SelectItem>
                          {activeSignatories.map((s) => (
                            <SelectItem key={s.id} value={`sig-${s.id}`}>
                              {s.name}{s.title || s.entity ? ` — ${[s.title, s.entity].filter(Boolean).join(", ")}` : ""}
                            </SelectItem>
                          ))}
                          <SelectItem value="custom">Custom…</SelectItem>
                        </SelectContent>
                      </Select>
                      {info.signatory2Preset !== "none" && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">Role label</Label>
                            <Input
                              value={info.signatory2Label}
                              onChange={(e) => setInfoForm({ ...info, signatory2Label: e.target.value })}
                              placeholder="President"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Name</Label>
                            <Input
                              value={info.signatory2Name}
                              onChange={(e) => setInfoForm({ ...info, signatory2Name: e.target.value })}
                              placeholder="Full name"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Title</Label>
                            <Input
                              value={info.signatory2Title}
                              onChange={(e) => setInfoForm({ ...info, signatory2Title: e.target.value })}
                              placeholder="President"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Entity</Label>
                            <Input
                              value={info.signatory2Entity}
                              onChange={(e) => setInfoForm({ ...info, signatory2Entity: e.target.value })}
                              placeholder="Winco, Inc."
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <Button onClick={handleSaveInfo} disabled={updateQuote.isPending}>
                    {updateQuote.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />} Save Info
                  </Button>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="pricing" className="space-y-6">
              <PricingConfigTab
                key={quote.id}
                quote={quote}
                quoteId={quoteId}
                aircraft={aircraft}
                onSaved={() => {
                  queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
                  queryClient.invalidateQueries({ queryKey: ["preview", quoteId] });
                }}
              />
            </TabsContent>

            <TabsContent value="lines" className="space-y-6">
              <LineItemsTab
                yearDays={preview?.years.map((year) => ({ year: year.year, days: year.days }))}
                quote={quote}
                quoteId={quoteId}
                lineItems={lineItems}
                onGenerate={handleGenerateLines}
                generating={generateLines.isPending}
                warnings={generateWarnings}
                onChanged={() => {
                  queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
                  queryClient.invalidateQueries({ queryKey: ["preview", quoteId] });
                }}
              />
            </TabsContent>

            <TabsContent value="crew" className="space-y-6">
              {quote.dailyQuote ? <Alert><AlertTitle>Daily labor</AlertTitle><AlertDescription>Set Lineman Count and Billable Days in Pricing, then auto-generate lines. Daily labor uses count × days × the applicable daily rate; the weekly union crew builder is not used for daily quotes.</AlertDescription></Alert> : <CrewTab
                quote={quote}
                quoteId={quoteId}
                lineman={lineman}
                onChanged={() => {
                  queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
                  queryClient.invalidateQueries({ queryKey: ["preview", quoteId] });
                }}
              />}
            </TabsContent>

            <TabsContent value="preview" className="space-y-6">
              {preview && <PdfPageBreaks key={quote.id} quote={quote} preview={preview}
                onSaved={() => queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) })} />}
              <PreviewStaleBanner
                stale={!!quote.previewStale}
                onRegenerate={handleGenerateLines}
                regenerating={generateLines.isPending}
              />
              <div className="grid md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-6">
                  <Card className="overflow-hidden">
                    <CardHeader>
                      <CardTitle>Live Quote Preview (unpaginated)</CardTitle>
                      <CardDescription>
                        Content preview only; page breaks and signing space are shown in the produced PDF. Use Produce Documents, then PDF Preview to check the exact pages.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="p-0 border-t">
                      {preview ? (
                        <QuotePreviewDocument
                          quote={quote}
                          aircraft={aircraft}
                          preview={preview}
                          estimateDetails={quoteDetail.estimateDetails}
                          termsThreshold={quoteDetail.termsThreshold}
                          termsOverride={quoteDetail.termsOverride}
                          showProjectTotal={quote.showProjectTotal}
                        />
                      ) : (
                        <div className="text-center py-8 text-muted-foreground">Preview not available. Generate lines first.</div>
                      )}
                    </CardContent>
                  </Card>
                </div>
                
                <div className="space-y-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Document Options</CardTitle>
                      <CardDescription>Controls what appears in the produced PDF and Excel.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-1.5">
                        <Label htmlFor="quote-type">Quote type</Label>
                        <Select
                          value={quote.quoteType ?? "project_total"}
                          onValueChange={async (value) => {
                            try {
                              await updateQuote.mutateAsync({
                                id: quoteId,
                                data: { quoteType: value as "project_total" | "weekly_indicative" },
                              });
                              queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
                            } catch {
                              toast({ title: "Failed to update setting", variant: "destructive" });
                            }
                          }}
                          disabled={updateQuote.isPending}
                        >
                          <SelectTrigger id="quote-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="project_total">Full project total</SelectItem>
                            <SelectItem value="weekly_indicative">{quote.dailyQuote ? "Daily rates (no project total)" : "Per-week (indicative)"}</SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                          {quote.dailyQuote ? (quote.quoteType === "weekly_indicative" ? "Daily and hourly rates without a project total." : "Full quoted quantities and project totals, without week multipliers.") : (quote.quoteType ?? "project_total") === "weekly_indicative"
                            ? "Shows an indicative weekly cost only — no project subtotal or grand total."
                            : "Shows extended weekly costs, a per-year project subtotal, and a grand total."}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                  <EstimateTermsEditor
                    dailyQuote={quote.dailyQuote ?? false}
                    key={quote.id}
                    quoteId={quoteId}
                    estimateDetails={quoteDetail.estimateDetails}
                    termsThreshold={quoteDetail.termsThreshold}
                    termsOverride={quoteDetail.termsOverride}
                    onSaved={() => {
                      queryClient.invalidateQueries({ queryKey: getGetQuoteQueryKey(quoteId) });
                      queryClient.invalidateQueries({ queryKey: ["preview", quoteId] });
                    }}
                  />
                  <Card>
                    <CardHeader>
                      <CardTitle>Documents</CardTitle>
                      <CardDescription>Current files refresh before preview or download using saved pricing. Historical versions remain unchanged. Confirmed quotes are protected; duplicate one to revise it.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {documents.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-4">No documents produced yet.</p>
                      ) : (
                        <ul className="space-y-2">
                          {sortedDocuments.map(doc => (
                            <li key={doc.id} className="flex items-center justify-between p-3 border rounded-md bg-gray-50 hover:bg-gray-100 transition-colors">
                              <div className="flex items-center gap-2">
                                <FileText className={`h-4 w-4 ${doc.type === 'pdf' ? 'text-red-500' : 'text-green-600'}`} />
                                <span className="text-sm font-medium uppercase">{doc.type}</span>
                                <span className="text-xs text-muted-foreground">
                                  {currentDocumentIds.has(doc.id) ? "Current" : "Previous version"}
                                  {doc.generatedAt ? ` · ${new Date(doc.generatedAt).toLocaleString()}` : ""}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                {doc.type === 'pdf' && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handlePreviewDoc(doc)}
                                    disabled={previewingDocId === doc.id}
                                    title="Preview"
                                  >
                                    {previewingDocId === doc.id ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Eye className="h-4 w-4" />
                                    )}
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDownloadDoc(doc)}
                                  disabled={downloadingDocId === doc.id}
                                  title="Download"
                                >
                                  {downloadingDocId === doc.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Download className="h-4 w-4" />
                                  )}
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      
                      <div className="mt-4 pt-4 border-t">
                        <Button className="w-full" onClick={handleProduceDocs} disabled={produceDocs.isPending || quote.status === "confirmed" || user?.role === "Viewer"}>
                          {produceDocs.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
                          Produce New Version
                        </Button>
                        {user?.role !== "Viewer" && <PrepareQuoteEmail quoteId={quoteId} />}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <Dialog open={previewUrl !== null} onOpenChange={(open) => { if (!open) closePreview(); }}>
        <DialogContent className="max-w-5xl w-[90vw] h-[90vh] flex flex-col p-0 gap-0">
          <DialogHeader className="px-6 py-4 border-b flex-row items-center justify-between space-y-0">
            <DialogTitle>PDF Preview</DialogTitle>
          </DialogHeader>
          {previewUrl && (
            <iframe
              src={previewUrl}
              title="PDF Preview"
              className="w-full flex-1 border-0"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const DEFAULT_ESTIMATE_DETAILS = [
  "Customer is responsible for selecting and seeking necessary approval for all landing zones for use by the helicopter and required aviation crew.",
  "Customer is also responsible for ensuring that the landing zone is free of dirt and debris that could cause damage to aviation equipment.",
  "Winco to provide one helicopter, pilot, mechanic, linemen if requested, and necessary support vehicles to support the project.",
];
const DEFAULT_PER_DIEM_THRESHOLD = 350;

function parsedThresholdForPlaceholder(threshold: string): number {
  const n = Number(threshold.trim());
  return threshold.trim() !== "" && Number.isFinite(n) && n >= 0
    ? n
    : DEFAULT_PER_DIEM_THRESHOLD;
}

function buildDefaultTerms(threshold: number, dailyQuote = false): string[] {
  const terms = [
    "FAA permits are not guaranteed and are subject to state and federal approval.",
    "Aircraft performance subject to change based on temperature and elevation.",
    "Winco reserves the right to bill ground run time of aircraft at the discretion of the PIC or when requested by crew foreman.",
    "Support vehicles subject to daily mileage versus mileage based on project needs.",
    "Your project may be subject to 6.25% or 7.5% federal excise taxes based on load types. Contact the office for more information.",
    "Winco will not be liable for delays/constraints to owner/contractor as a result of scheduled/unscheduled aircraft maintenance.",
    "Aircraft may require a 2-hour daily minimum on project. Winco is negotiable on weekly or monthly minimums as well.",
    "Estimate does not confirm aircraft availability for the date(s) listed. Contact the office to discuss availability.",
    `Winco reserves the right to direct bill customers overnight/per diem charges in excess of ${formatCurrency(threshold)} per person, per night. Such charges will be notated with the overnight location/hotel which exceed our usually billed expense.`,
    "Quotes are aligned with Quanta target margins.",
    "Winco reserves the right to take an aircraft maintenance day on jobs requiring 7 day/week availability in order to be in compliance with FAA regulations and company duty time limitations per IS-BAO.",
    "Any days impacted by weather conditions shall be deemed inclusive of, and shall count toward, all applicable weekly minimum requirements.",
    "In the event the aircraft and crew preposition early to avoid weather or other delays, additional costs may be incurred but will be communicated at the time of incursion; if significant, a small contingency may be added to the estimate total.",
    "Estimate valid for 30 days from issuance; rates issued are confidential to the receiver.",
  ];
  return dailyQuote ? terms.filter((term) => !term.includes("7 day/week") && !term.includes("weekly minimum requirements")).map((term) => term.startsWith("Aircraft may require") ? "Aircraft may require a 2-hour daily minimum on project." : term) : terms;
}

function EstimateTermsEditor({
  dailyQuote,
  quoteId,
  estimateDetails,
  termsThreshold,
  termsOverride,
  onSaved,
}: {
  dailyQuote: boolean;
  quoteId: number;
  estimateDetails?: string[];
  termsThreshold?: number | null;
  termsOverride?: string[];
  onSaved: () => void;
}) {
  const updateQuote = useUpdateQuote();
  const [details, setDetails] = useState(
    estimateDetails && estimateDetails.length ? estimateDetails.join("\n") : "",
  );
  const [threshold, setThreshold] = useState(
    termsThreshold != null ? String(termsThreshold) : "",
  );
  const [terms, setTerms] = useState(
    termsOverride && termsOverride.length ? termsOverride.join("\n") : "",
  );

  const handleSave = async () => {
    const detailLines = details
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const termsLines = terms
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const trimmedThreshold = threshold.trim();
    let parsedThreshold: number | null = null;
    if (trimmedThreshold !== "") {
      const n = Number(trimmedThreshold);
      if (!Number.isFinite(n) || n < 0) {
        toast({ title: "Per-diem threshold must be a positive number", variant: "destructive" });
        return;
      }
      parsedThreshold = n;
    }
    try {
      await updateQuote.mutateAsync({
        id: quoteId,
        data: {
          estimateDetails: detailLines,
          termsThreshold: parsedThreshold,
          termsOverride: termsLines,
        },
      });
      onSaved();
      toast({ title: "Estimate details & terms saved" });
    } catch (e) {
      toast({ title: "Failed to save estimate details", variant: "destructive" });
    }
  };

  const defaultTermsPlaceholder = buildDefaultTerms(
    parsedThresholdForPlaceholder(threshold),
    dailyQuote,
  ).join("\n");

  function loadDefaultTerms() {
    setTerms(
      buildDefaultTerms(parsedThresholdForPlaceholder(threshold), dailyQuote).join("\n"),
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Estimate Details &amp; Terms</CardTitle>
        <CardDescription>
          Customize the estimate-detail bullets, per-diem threshold, and the full Terms &amp; Conditions list for this quote. Leave blank to use the defaults.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="estimate-details">Estimate Detail Bullets</Label>
          <Textarea
            id="estimate-details"
            rows={6}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={dailyQuote ? "Pricing uses explicit billable days and total quoted flight, mobilization and demobilization hours.\nDaily labor and trailers are priced by count × billable days." : DEFAULT_ESTIMATE_DETAILS.join("\n")}
          />
          <p className="text-xs text-muted-foreground">One bullet per line. Blank lines are ignored; leave empty to use the standard bullets.</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="per-diem-threshold">Per-Diem Direct-Bill Threshold ($ per person, per night)</Label>
          <Input
            id="per-diem-threshold"
            type="number"
            min={0}
            step="0.01"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            placeholder={String(DEFAULT_PER_DIEM_THRESHOLD)}
          />
          <p className="text-xs text-muted-foreground">Used in the default Terms &amp; Conditions. Leave empty to use the default of {formatCurrency(DEFAULT_PER_DIEM_THRESHOLD)}.</p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="terms-conditions">Terms &amp; Conditions</Label>
            <Button type="button" variant="ghost" size="sm" onClick={loadDefaultTerms}>
              Load defaults
            </Button>
          </div>
          <Textarea
            id="terms-conditions"
            rows={10}
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            placeholder={defaultTermsPlaceholder}
          />
          <p className="text-xs text-muted-foreground">One term per line. Blank lines are ignored; leave empty to use the standard Terms &amp; Conditions (which embed the per-diem threshold above). Use &ldquo;Load defaults&rdquo; to start from the standard list and edit from there.</p>
        </div>
        <Button onClick={handleSave} disabled={updateQuote.isPending}>
          {updateQuote.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
          Save Details &amp; Terms
        </Button>
      </CardContent>
    </Card>
  );
}

function CrewTab({
  quote,
  quoteId,
  lineman,
  onChanged,
}: {
  quote: Quote;
  quoteId: number;
  lineman: QuoteLinemanDetail[];
  onChanged: () => void;
}) {
  const addLineman = useAddQuoteLineman();
  const [cfg, setCfg] = useState<FuseCrewConfig | null>(null);
  const [lowHoursConfirmOpen, setLowHoursConfirmOpen] = useState(false);

  const weeklyHrsPerPerson = cfg ? scheduleWeeklyHours(cfg.schedule) : 0;

  const handleFuse = async () => {
    if (!cfg || !cfg.canFuse || cfg.localId == null) {
      toast({
        title: "Configure a crew first",
        description:
          "Pick a union local and add at least one worker with scheduled hours.",
        variant: "destructive",
      });
      return;
    }
    // Implausibly low weekly hours (e.g. 1 hr × 1 day) almost always means the
    // schedule wasn't set — the weekly cost would collapse to ~cost/hr. Ask
    // before saving instead of silently persisting a degenerate schedule.
    if (weeklyHrsPerPerson < 8) {
      setLowHoursConfirmOpen(true);
      return;
    }
    await doFuse();
  };

  const doFuse = async () => {
    if (!cfg || !cfg.canFuse || cfg.localId == null) return;
    if (!cfg.computeReady || !cfg.workweekStart) {
      toast({
        title: "Rates not computed",
        description: cfg.computeError ?? "Set the workweek anchor and wait for the rate periods to compute.",
        variant: "destructive",
      });
      return;
    }
    try {
      const result = await addLineman.mutateAsync({
        id: quoteId,
        data: {
          localId: cfg.localId,
          year: quote.startYear,
          workweekStart: cfg.workweekStart,
          escalationPct: cfg.escalationPct,
          targetMargin: cfg.targetMargin,
          crew: cfg.crew,
          schedule: cfg.schedule,
          ...(cfg.otConfigOverride
            ? { otConfigOverride: cfg.otConfigOverride }
            : {}),
        },
      });
      onChanged();
      const warnings = result?.warnings ?? [];
      if (warnings.length) {
        toast({
          title: "Crew added — check rate coverage",
          description: warnings.join(" "),
          variant: "destructive",
        });
      } else {
        toast({
          title: "Crew added to quote",
          description:
            "Customer-facing lineman line items were created from the configured crew.",
        });
      }
    } catch (e) {
      toast({
        title: "Failed to add crew",
        description: e instanceof Error ? e.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="space-y-6">
      <SavedCrewList lineman={lineman} onChanged={onChanged} />
      <Card>
        <CardHeader>
          <CardTitle>Crew Builder</CardTitle>
          <CardDescription>
            Build a crew with the Lineman Rate Builder, then add it to this quote.
            Internal cost and margin stay private — customers only ever see the
            sell-rate line items.
          </CardDescription>
          <p className="mt-1 text-xs text-muted-foreground">
            Linemen are priced as customer-facing line items. This tab is for crew
            composition plus per-diem and logistics — not pricing display.
          </p>
        </CardHeader>
        <CardContent>
          <LinemanRateBuilder
            showPageHeader={false}
            onConfigChange={setCfg}
            initialLineman={lineman}
            quoteScheduleDefaults={{
              hoursPerDay: quote.hoursPerDay,
              daysPerWeek: quote.daysPerWeek,
            }}
            workweekDefault={quote.startDate ?? ""}
            projectWeeks={quote.weeksOnProject ?? null}
            quoteSpan={{
              startYear: quote.startYear,
              numYears: quote.numYears,
              startDate: quote.startDate,
              endDate: quote.endDate,
            }}
            metaOverride={{
              customer: quote.customer,
              date: quote.dateIssued ?? "",
            }}
            extraActions={
              <Button
                onClick={handleFuse}
                disabled={addLineman.isPending || !cfg?.canFuse}
              >
                {addLineman.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4 mr-2" />
                )}
                Add Crew to Quote
              </Button>
            }
          />
        </CardContent>
      </Card>
      <AlertDialog open={lowHoursConfirmOpen} onOpenChange={setLowHoursConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Very low weekly hours — add anyway?</AlertDialogTitle>
            <AlertDialogDescription>
              This crew is scheduled for only{" "}
              {weeklyHrsPerPerson.toFixed(1)} hour
              {weeklyHrsPerPerson === 1 ? "" : "s"} per person per week, so the
              weekly cost will be barely more than the hourly cost. This quote
              assumes {quote.daysPerWeek ?? 6} days/week
              {quote.hoursPerDay != null ? ` × ${quote.hoursPerDay} hrs/day` : ""}.
              Double-check the Schedule section before saving.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back and fix schedule</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                setLowHoursConfirmOpen(false);
                doFuse();
              }}
            >
              Add crew anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SavedCrewList({
  lineman,
  onChanged,
}: {
  lineman: QuoteLinemanDetail[];
  onChanged: () => void;
}) {
  const totalWeeklyCost = lineman.reduce((s, l) => s + (l.weeklyCost ?? 0), 0);
  const totalWeeklySell = lineman.reduce((s, l) => s + (l.weeklySell ?? 0), 0);
  const totalMargin = totalWeeklySell - totalWeeklyCost;
  const marginPct = totalWeeklySell > 0 ? (totalMargin / totalWeeklySell) * 100 : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Crew on This Quote</CardTitle>
        <CardDescription>
          Saved lineman crew. Cost and margin are shown here for estimators only
          and never appear on customer documents.
          {lineman[0]?.scheduleSnapshot?.yearAnchors && lineman[0].scheduleSnapshot.yearAnchors.length > 1 && (
            <span className="mt-1 block" data-testid="text-saved-year-anchors">
              Split across{" "}
              {lineman[0].scheduleSnapshot.yearAnchors
                .map((a) => `${a.year}: ${a.weeks} wk from ${a.workweekStart}`)
                .join("; ")}
              .
              {typeof lineman[0].scheduleSnapshot.linemanEscalationPct === "number"
                ? ` YoY sell escalation ${lineman[0].scheduleSnapshot.linemanEscalationPct}%.`
                : ""}
            </span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {lineman.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border border-dashed rounded">
            No crew defined. Build a crew below and click "Add Crew to Quote".
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th className="px-2 py-2 text-left">Local</th>
                  <th className="px-2 py-2 text-left">Classification</th>
                  <th className="px-2 py-2 text-right w-16">Qty</th>
                  <th className="px-2 py-2 text-right w-24">Hrs/Wk</th>
                  <th className="px-2 py-2 text-right w-28">Cost/hr</th>
                  <th className="px-2 py-2 text-right w-28">Sell/hr</th>
                  <th className="px-2 py-2 text-right w-32">Weekly Cost</th>
                  <th className="px-2 py-2 text-right w-32">Weekly Sell</th>
                  <th className="px-2 py-2 text-right w-32">Margin</th>
                  <th className="px-2 py-2 text-right w-16">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lineman.map((l) => (
                  <SavedCrewRow key={l.id} row={l} onChanged={onChanged} />
                ))}
              </tbody>
              <tfoot className="border-t bg-gray-50 font-medium">
                <tr>
                  <td className="px-2 py-2" colSpan={6}>
                    Total
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatCurrency(totalWeeklyCost)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatCurrency(totalWeeklySell)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatCurrency(totalMargin)}
                    <span className="block text-xs text-muted-foreground">
                      {marginPct.toFixed(1)}%
                    </span>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SavedCrewRow({
  row,
  onChanged,
}: {
  row: QuoteLinemanDetail;
  onChanged: () => void;
}) {
  const deleteLineman = useDeleteQuoteLineman();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleDelete = async () => {
    try {
      await deleteLineman.mutateAsync({ id: row.id });
      toast({ title: "Crew entry removed" });
      onChanged();
    } catch {
      toast({ title: "Failed to remove crew entry", variant: "destructive" });
    } finally {
      setConfirmOpen(false);
    }
  };

  const cost = row.costPerHr ?? 0;
  const sell = row.sellPerHr ?? 0;
  const weeklyCost = row.weeklyCost ?? 0;
  const weeklySell = row.weeklySell ?? 0;
  const marginDollars = weeklySell - weeklyCost;
  const marginPct = (row.realizedMargin ?? 0) * 100;
  const localName = row.localName ?? `Local ${row.localId}`;
  const classLabel = row.classificationLabel ?? `#${row.classificationId}`;
  const snap = row.scheduleSnapshot;
  const hrsPerWeek = snap ? scheduleWeeklyHours(snap) : null;
  const lowHours = hrsPerWeek != null && hrsPerWeek <= 1;

  return (
    <tr>
      <td className="px-2 py-2">{localName}</td>
      <td className="px-2 py-2">{classLabel}</td>
      <td className="px-2 py-2 text-right tabular-nums">{row.qty}</td>
      <td
        className={`px-2 py-2 text-right tabular-nums ${
          lowHours ? "text-red-600 font-medium" : ""
        }`}
        title={
          lowHours
            ? "Schedule saved with almost no weekly hours — re-add this crew with the correct schedule."
            : undefined
        }
      >
        {hrsPerWeek != null ? hrsPerWeek.toFixed(1) : "—"}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">{formatCurrency(cost)}</td>
      <td className="px-2 py-2 text-right tabular-nums font-medium text-[#b7820f]">
        {formatCurrency(sell)}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {formatCurrency(weeklyCost)}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {formatCurrency(weeklySell)}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">
        {formatCurrency(marginDollars)}
        <span className="block text-xs text-muted-foreground">
          {marginPct.toFixed(1)}%
        </span>
      </td>
      <td className="px-2 py-2">
        <div className="flex justify-end">
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-red-600 hover:text-red-700"
            onClick={() => setConfirmOpen(true)}
            title="Remove crew entry"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove crew entry?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes {classLabel} ({localName}) and its
                customer-facing line item from this quote. This action cannot be
                undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault();
                  handleDelete();
                }}
                className="bg-red-600 hover:bg-red-700"
              >
                {deleteLineman.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Remove"
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </td>
    </tr>
  );
}

const SECTION_OPTIONS: { value: LineItemInputSection; label: string }[] = [
  { value: QuoteLineItemSection.mobdemob, label: "Mob/Demob" },
  { value: QuoteLineItemSection.weekly, label: "Weekly" },
  { value: QuoteLineItemSection.lineman, label: "Lineman" },
  { value: QuoteLineItemSection.eu_rate, label: "Exclusive Use Rate" },
];

const UNIT_NONE = "__none__";
const UNIT_OPTIONS: { value: string; label: string }[] = [
  { value: UNIT_NONE, label: "— none —" },
  { value: "hr", label: "hr (hours)" },
  { value: "mi", label: "mi (miles)" },
  { value: "day", label: "day (days)" },
  { value: "day_per_crew", label: "day/ea (days, per crew)" },
  { value: "week", label: "wk (weeks)" },
  { value: "week_per_lineman", label: "wk/ea (weeks, per lineman)" },
  { value: "each", label: "ea (each)" },
  { value: "lump", label: "lump sum" },
];

function LineItemsTab({
  yearDays,
  quote,
  quoteId,
  lineItems,
  onGenerate,
  generating,
  warnings,
  onChanged,
}: {
  yearDays?: { year: number; days?: number }[];
  quote: Quote;
  quoteId: number;
  lineItems: QuoteLineItem[];
  onGenerate: () => void;
  generating: boolean;
  warnings: string[];
  onChanged: () => void;
}) {
  const projectWeeks =
    quote.weeksOnProject && quote.weeksOnProject > 0 ? quote.weeksOnProject : 1;
  const grandTotal = lineItems.reduce((sum, l) => sum + effExt(l, quote.dailyQuote), 0);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Line Items</CardTitle>
          <CardDescription>
            Edit, add, or remove estimate line items per year. Extensions and totals recalculate on save.
          </CardDescription>
        </div>
        <Button onClick={onGenerate} disabled={generating}>
          {generating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
          Auto-Generate Lines
        </Button>
      </CardHeader>
      <CardContent>
        <div className="mb-6">
          <PreviewStaleBanner
            stale={!!quote.previewStale}
            onRegenerate={onGenerate}
            regenerating={generating}
          />
        </div>
        {warnings.length > 0 && (
          <Alert variant="destructive" className="mb-6">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Some items could not be generated</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-5 space-y-1">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {warnings.length === 0 && lineItems.length === 0 && (
          <Alert className="mb-6">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>No line items yet</AlertTitle>
            <AlertDescription>
              Use "Auto-Generate Lines" to build line items from this quote's pricing
              setup and aircraft, or add them manually below.
              {quote.pricingPath === "large_project" &&
                " Large Project quotes only price aircraft that are linked to the rate catalog and have a cost basis."}
            </AlertDescription>
          </Alert>
        )}
        {lineItems.length > 0 && (
          <Alert className="mb-6 border-primary/40 bg-amber-50/60">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{quote.dailyQuote ? `Billable days: ${quote.billableDays}` : `Weeks on project: ${round2(projectWeeks)}`}</AlertTitle>
            <AlertDescription>
              {quote.dailyQuote ? "Daily quantities include the full quoted duration. Aircraft hours are total hours; no week multiplier or flight-hour minimum is added." : <>Mobilization lines are billed once. Every other line is a per-week
              amount multiplied by its Weeks value, so per-year and project totals
              reflect the full duration.</>}
            </AlertDescription>
          </Alert>
        )}
        <div className="space-y-6">
          {Array.from({ length: quote.numYears }).map((_, i) => {
            const year = quote.startYear + i;
            const yearItems = lineItems.filter((l) => l.year === year);
            const yearTotal = yearItems.reduce((sum, l) => sum + effExt(l, quote.dailyQuote), 0);
            const nonMob = yearItems
              .filter((l) => l.section !== "mobdemob")
              .map((l) => normWeeks(l.weeks));
            const yearWeeks = nonMob.length ? Math.max(...nonMob) : projectWeeks;
            return (
              <YearLineItems
                dailyQuote={quote.dailyQuote ?? false}
                billableDays={yearDays?.find((entry) => entry.year === year)?.days}
                ratesOnly={!!quote.dailyQuote && quote.quoteType === "weekly_indicative"}
                key={year}
                year={year}
                items={yearItems}
                quoteId={quoteId}
                yearTotal={yearTotal}
                yearWeeks={yearWeeks}
                linemanCount={quote.linemanCount}
                crewSize={quote.crewSize}
                truckCount={quote.truckCount}
                onChanged={onChanged}
              />
            );
          })}
          {!(quote.dailyQuote && quote.quoteType === "weekly_indicative") && <div className="bg-gray-900 text-white p-4 rounded-lg flex justify-between items-center shadow-md">
            <span className="text-lg font-bold">Grand Total</span>
            <span className="text-2xl font-bold text-primary">{formatCurrency(grandTotal)}</span>
          </div>}
        </div>
      </CardContent>
    </Card>
  );
}

function YearLineItems({
  dailyQuote,
  billableDays,
  ratesOnly,
  year,
  items,
  quoteId,
  yearTotal,
  yearWeeks,
  linemanCount,
  crewSize,
  truckCount,
  onChanged,
}: {
  dailyQuote: boolean;
  billableDays?: number;
  ratesOnly: boolean;
  year: number;
  items: QuoteLineItem[];
  quoteId: number;
  yearTotal: number;
  yearWeeks: number;
  linemanCount?: number | null;
  crewSize?: number | null;
  truckCount?: number | null;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const arrange = useArrangeQuoteLineItems();
  // Local ordering for drag-and-drop; kept in sync with the server-provided order.
  const [order, setOrder] = useState<QuoteLineItem[]>(items);
  const orderRef = useRef<QuoteLineItem[]>(items);
  useEffect(() => {
    setOrder(items);
    orderRef.current = items;
  }, [items]);

  const handleReorder = (next: QuoteLineItem[]) => {
    setOrder(next);
    orderRef.current = next;
  };

  const persistOrder = async () => {
    const nextIds = orderRef.current.map((i) => i.id);
    const currentIds = items.map((i) => i.id);
    if (nextIds.length === currentIds.length && nextIds.every((id, idx) => id === currentIds[idx])) {
      return;
    }
    try {
      await arrange.mutateAsync({ id: quoteId, data: { year, orderedIds: nextIds } });
      onChanged();
    } catch {
      setOrder(items);
      orderRef.current = items;
      toast({ title: "Failed to reorder line items", variant: "destructive" });
    }
  };

  return (
    <div className="border rounded-md overflow-hidden">
      <div className="bg-gray-100 px-4 py-2 font-medium text-sm flex justify-between items-center">
        <span>
          Year {year}
          <span className="ml-2 text-muted-foreground font-normal">
            ({dailyQuote ? (billableDays == null ? "daily quantities" : `${round2(billableDays)} days`) : `${round2(yearWeeks)} wks`})
          </span>
        </span>
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground">
            {items.length} items{!ratesOnly && ` · ${formatCurrency(yearTotal)}`}
          </span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => setAdding((v) => !v)}>
            <Plus className="w-3 h-3 mr-1" /> Add Line Item
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-white border-b">
            <tr>
              <th className="w-8" />
              <th className="px-4 py-2 text-left">Label</th>
              <th className="px-2 py-2 text-right w-24">Time/Dist</th>
              <th className="px-2 py-2 text-right w-20">Units</th>
              <th className="px-2 py-2 text-left w-28">Multiplier</th>
              <th className="px-2 py-2 text-right w-28">Rate</th>
              <th className="px-2 py-2 text-left w-36">Unit</th>
              <th className="px-2 py-2 text-right w-20">{dailyQuote ? "Basis" : "Weeks"}</th>
              <th className="px-4 py-2 text-right w-32">Extension</th>
              <th className="px-2 py-2 text-right w-24">Actions</th>
            </tr>
          </thead>
          <Reorder.Group
            as="tbody"
            axis="y"
            values={order}
            onReorder={handleReorder}
            className="divide-y bg-white"
          >
            {order.map((item) => (
              <LineItemRow
                dailyQuote={dailyQuote}
                key={item.id}
                item={item}
                onChanged={onChanged}
                onDragPersist={persistOrder}
              />
            ))}
            {adding && (
              <AddLineItemRow
                dailyQuote={dailyQuote}
                quoteId={quoteId}
                year={year}
                linemanCount={linemanCount}
                crewSize={crewSize}
                truckCount={truckCount}
                onDone={() => setAdding(false)}
                onChanged={onChanged}
              />
            )}
            {items.length === 0 && !adding && (
              <tr>
                <td colSpan={10} className="px-4 py-4 text-center text-muted-foreground">
                  No items for this year. Use "Add Line Item" or Auto-Generate Lines.
                </td>
              </tr>
            )}
          </Reorder.Group>
        </table>
      </div>
    </div>
  );
}

function LineItemRow({
  dailyQuote,
  item,
  onChanged,
  onDragPersist,
}: {
  dailyQuote: boolean;
  item: QuoteLineItem;
  onChanged: () => void;
  onDragPersist: () => void;
}) {
  const updateLineItem = useUpdateQuoteLineItem();
  const deleteLineItem = useDeleteQuoteLineItem();
  const dragControls = useDragControls();
  const isDatedPeriod = item.label.includes(RATE_PERIOD_TOKEN);
  const baseLabel = isDatedPeriod
    ? item.label.replace(RATE_PERIOD_TOKEN, "").replace(/\s{2,}/g, " ").trim()
    : item.label;
  const [label, setLabel] = useState(baseLabel);
  const [timeDistance, setTimeDistance] = useState(String(item.timeDistance ?? 1));
  const [units, setUnits] = useState(String(item.units));
  const [rate, setRate] = useState(String(item.rate));
  const [weeks, setWeeks] = useState(String(item.weeks ?? 1));
  const [unit, setUnit] = useState(item.unit ?? UNIT_NONE);
  const [noun, setNoun] = useState(displayLineNoun(item));
  const [confirmOpen, setConfirmOpen] = useState(false);

  const isMob = dailyQuote || item.section === "mobdemob";
  const td = parseFloat(timeDistance) || 0;
  const u = parseFloat(units) || 0;
  const r = parseFloat(rate) || 0;
  const w = parseFloat(weeks) || 0;
  const baseExtension = td * u * r;
  const effExtension = isMob ? baseExtension : baseExtension * normWeeks(w);

  const dirty =
    label !== baseLabel ||
    td !== (item.timeDistance ?? 1) ||
    u !== item.units ||
    r !== item.rate ||
    unit !== (item.unit ?? UNIT_NONE) ||
    noun !== displayLineNoun(item) ||
    (!isMob && w !== normWeeks(item.weeks));

  const handleSave = async () => {
    if (!label.trim()) {
      toast({ title: "Label cannot be empty", variant: "destructive" });
      return;
    }
    try {
      await updateLineItem.mutateAsync({
        id: item.id,
        data: {
          // Keep the backend's dated-period token so the document keeps
          // rendering this row as a rate period.
          label: isDatedPeriod ? `${label.trim()} ${RATE_PERIOD_TOKEN}` : label.trim(),
          timeDistance: td,
          units: u,
          rate: r,
          unit: unit === UNIT_NONE ? null : unit,
          noun: noun.trim() ? noun.trim() : null,
          ...(isMob ? {} : { weeks: normWeeks(w) }),
        },
      });
      toast({ title: "Line item updated" });
      onChanged();
    } catch {
      toast({ title: "Failed to update line item", variant: "destructive" });
    }
  };

  const handleDelete = async () => {
    try {
      await deleteLineItem.mutateAsync({ id: item.id });
      toast({ title: "Line item deleted" });
      onChanged();
    } catch {
      toast({ title: "Failed to delete line item", variant: "destructive" });
    } finally {
      setConfirmOpen(false);
    }
  };

  return (
    <Reorder.Item
      as="tr"
      value={item}
      dragListener={false}
      dragControls={dragControls}
      onDragEnd={onDragPersist}
      className="bg-white"
    >
      <td className="px-1 py-1 text-center">
        <button
          type="button"
          onPointerDown={(e) => dragControls.start(e)}
          className="cursor-grab text-muted-foreground hover:text-foreground touch-none"
          title="Drag to reorder"
        >
          <GripVertical className="h-4 w-4" />
        </button>
      </td>
      <td className="px-2 py-1">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} className="h-8" />
        {isDatedPeriod && (
          <p className="mt-0.5 text-[11px] text-muted-foreground" data-testid={`text-rate-period-${item.id}`}>
            Rate period: {round2(normWeeks(w))} wk{normWeeks(w) === 1 ? "" : "s"} x {round2(u)} person{u === 1 ? "" : "s"} at {formatCurrency(r)}/wk/ea
          </p>
        )}
      </td>
      <td className="px-2 py-1">
        <Input
          type="number"
          value={timeDistance}
          onChange={(e) => setTimeDistance(e.target.value)}
          className="h-8 text-right"
        />
      </td>
      <td className="px-2 py-1">
        <Input
          type="number"
          value={units}
          onChange={(e) => setUnits(e.target.value)}
          className="h-8 text-right"
        />
      </td>
      <td className="px-2 py-1">
        <Input
          value={noun}
          onChange={(e) => setNoun(e.target.value)}
          className="h-8"
          placeholder="e.g. Truck"
          title="Multiplier label shown after the unit count, e.g. Lineman, Truck, Aircraft"
        />
      </td>
      <td className="px-2 py-1">
        <Input
          type="number"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          className="h-8 text-right"
        />
      </td>
      <td className="px-2 py-1">
        <Select value={unit} onValueChange={setUnit}>
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder="unit" />
          </SelectTrigger>
          <SelectContent>
            {UNIT_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value} className="text-xs">
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="px-2 py-1">
        {isMob ? (
          <div className="h-8 flex items-center justify-end pr-2 text-muted-foreground" title={dailyQuote ? "Full quoted quantity; no weeks multiplier" : "Mobilization is billed once"}>
            —
          </div>
        ) : (
          <Input
            type="number"
            value={weeks}
            onChange={(e) => setWeeks(e.target.value)}
            className="h-8 text-right"
          />
        )}
      </td>
      <td className="px-4 py-1 text-right font-medium tabular-nums">{formatCurrency(effExtension)}</td>
      <td className="px-2 py-1">
        <div className="flex justify-end gap-1">
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            disabled={!dirty || updateLineItem.isPending}
            onClick={handleSave}
            title="Save changes"
          >
            {updateLineItem.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-red-600 hover:text-red-700"
            onClick={() => setConfirmOpen(true)}
            title="Delete line item"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete line item?</AlertDialogTitle>
              <AlertDialogDescription>
                This will permanently remove "{item.label}" from this quote. This action cannot be
                undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault();
                  handleDelete();
                }}
                className="bg-red-600 hover:bg-red-700"
              >
                {deleteLineItem.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Delete"
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </td>
    </Reorder.Item>
  );
}

function AddLineItemRow({
  dailyQuote,
  quoteId,
  year,
  linemanCount,
  crewSize,
  truckCount,
  onDone,
  onChanged,
}: {
  dailyQuote: boolean;
  quoteId: number;
  year: number;
  linemanCount?: number | null;
  crewSize?: number | null;
  truckCount?: number | null;
  onDone: () => void;
  onChanged: () => void;
}) {
  const addLineItem = useAddQuoteLineItem();
  const [label, setLabel] = useState("");
  const [section, setSection] = useState<LineItemInputSection>(QuoteLineItemSection.weekly);
  const [units, setUnits] = useState("1");
  const [unitsTouched, setUnitsTouched] = useState(false);
  const [noun, setNoun] = useState("");
  const [nounTouched, setNounTouched] = useState(false);
  const [rate, setRate] = useState("0");
  const [unit, setUnit] = useState(UNIT_NONE);

  const applyLabelDefaults = (nextLabel: string) => {
    setLabel(nextLabel);
    if (!unitsTouched) {
      setUnits(String(defaultUnitsForLabel(nextLabel, { linemanCount, crewSize, truckCount })));
    }
    if (!nounTouched) {
      setNoun(inferLineNounFromLabel(nextLabel) ?? displayLineNoun({ label: nextLabel, unit: unit === UNIT_NONE ? null : unit }));
    }
  };

  const handleAdd = async () => {
    if (!label.trim()) {
      toast({ title: "Enter a label", variant: "destructive" });
      return;
    }
    try {
      await addLineItem.mutateAsync({
        id: quoteId,
        data: {
          year,
          section,
          label: label.trim(),
          units: parseFloat(units) || 0,
          rate: parseFloat(rate) || 0,
          unit: unit === UNIT_NONE ? undefined : unit,
          noun: noun.trim() || inferLineNounFromLabel(label) || undefined,
        },
      });
      toast({ title: "Line item added" });
      onChanged();
      onDone();
    } catch {
      toast({ title: "Failed to add line item", variant: "destructive" });
    }
  };

  return (
    <tr className="bg-amber-50/60">
      <td colSpan={10} className="px-4 py-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[160px] space-y-1">
            <Label className="text-xs">Label</Label>
            <Input
              value={label}
              onChange={(e) => applyLabelDefaults(e.target.value)}
              className="h-8"
              placeholder="Custom line item"
            />
          </div>
          <div className="w-36 space-y-1">
            <Label className="text-xs">Section</Label>
            <Select value={section} onValueChange={(v) => setSection(v as LineItemInputSection)}>
              <SelectTrigger className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SECTION_OPTIONS.filter((o) => !dailyQuote || o.value === "weekly" || o.value === "mobdemob").map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {dailyQuote && o.value === "weekly" ? "Daily" : o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-24 space-y-1">
            <Label className="text-xs">Units</Label>
            <Input
              type="number"
              value={units}
              onChange={(e) => {
                setUnitsTouched(true);
                setUnits(e.target.value);
              }}
              className="h-8 text-right"
            />
          </div>
          <div className="w-28 space-y-1">
            <Label className="text-xs">Multiplier</Label>
            <Input
              value={noun}
              onChange={(e) => {
                setNounTouched(true);
                setNoun(e.target.value);
              }}
              className="h-8"
              placeholder="e.g. Truck"
            />
          </div>
          <div className="w-28 space-y-1">
            <Label className="text-xs">Rate</Label>
            <Input
              type="number"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              className="h-8 text-right"
            />
          </div>
          <div className="w-40 space-y-1">
            <Label className="text-xs">Unit</Label>
            <Select value={unit} onValueChange={(v) => {
              setUnit(v);
              if (!nounTouched) {
                setNoun(inferLineNounFromLabel(label) ?? displayLineNoun({ label, unit: v === UNIT_NONE ? null : v }));
              }
            }}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="— none —" />
              </SelectTrigger>
              <SelectContent>
                {UNIT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value} className="text-xs">
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" className="h-8" onClick={handleAdd} disabled={addLineItem.isPending}>
            {addLineItem.isPending ? (
              <Loader2 className="h-4 w-4 mr-1 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 mr-1" />
            )}
            Add
          </Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </td>
    </tr>
  );
}

const RATE_PERIOD_TOKEN = "[rate period]";

const normWeeks = (w: number | null | undefined) => (w && w > 0 ? w : 1);

const round2 = (n: number) => Math.round(n * 100) / 100;

// Effective contribution of a line to project totals: mobilization is one-time
// (never multiplied by weeks); every other line is its per-week base extension
// multiplied by its own `weeks` factor exactly once.
function effExt(l: QuoteLineItem, dailyQuote = false): number {
  return dailyQuote || l.section === "mobdemob" ? l.extension : l.extension * normWeeks(l.weeks);
}

function derivedWeeks(startDate: string, endDate: string): number | null {
  if (!startDate || !endDate) return null;
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  const days = Math.floor((e.getTime() - s.getTime()) / 86_400_000) + 1;
  if (days <= 0) return null;
  return Math.round(days / 7);
}

function PricingConfigTab({
  quote,
  quoteId,
  aircraft,
  onSaved,
}: {
  quote: Quote;
  quoteId: number;
  aircraft: QuoteAircraft[];
  onSaved: () => void;
}) {
  const updateQuote = useUpdateQuote();
  const { data: marginTiers = [] } = useListMarginTiers({
    query: { queryKey: ["/api/margin-tiers"] },
  });
  const { data: rateSets = [] } = useListRateSets({
    query: { queryKey: ["/api/rate-sets"] },
  });

  const defaultTier = marginTiers.find((t) => t.isDefault);
  const activeRateSets = rateSets
    .filter((s) => s.active || s.id === quote.rateSetId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const [pricingPath, setPricingPath] = useState(quote.pricingPath);
  const [dailyQuote, setDailyQuote] = useState(quote.dailyQuote ?? false);
  const [billableDays, setBillableDays] = useState(String(quote.billableDays ?? 1));
  const [trailerCount, setTrailerCount] = useState(String(quote.trailerCount ?? 1));
  const [extras, setExtras] = useState(quote.largeProjectExtras ?? { ...emptyExtras });
  const [rateSetId, setRateSetId] = useState<number | null>(quote.rateSetId ?? null);
  const [startDate, setStartDate] = useState(quote.startDate ?? "");
  const [endDate, setEndDate] = useState(quote.endDate ?? "");
  const [marginTierId, setMarginTierId] = useState<number | null>(quote.marginTierId ?? null);
  const [crewSize, setCrewSize] = useState(String(quote.crewSize ?? 6));
  const [linemanCount, setLinemanCount] = useState(String(quote.linemanCount ?? 4));
  const [truckCount, setTruckCount] = useState(String(quote.truckCount ?? 3));
  const [daysPerWeek, setDaysPerWeek] = useState(String(quote.daysPerWeek ?? 6));
  const [hoursPerDay, setHoursPerDay] = useState(
    quote.hoursPerDay != null ? String(quote.hoursPerDay) : "",
  );
  const [useDailyRate, setUseDailyRate] = useState(quote.useDailyRate ?? false);
  // Exclusive-use rate overrides. Blank = default from the Large Project
  // pricing basis (aircraft + margin tier) at generation time.
  const [euWeeklyRate, setEuWeeklyRate] = useState(
    quote.euWeeklyRate != null ? String(quote.euWeeklyRate) : "",
  );
  const [euHourlyRate, setEuHourlyRate] = useState(
    quote.euHourlyRate != null ? String(quote.euHourlyRate) : "",
  );
  // Scheduling mode mirrors the New Quote form: either fixed dates (years are
  // derived) or an estimate of weeks + a start year + number of years so a quote
  // can span multiple years without fixed dates (each year auto-uses that year's
  // rates already in the rate schedule).
  const [scheduleMode, setScheduleMode] = useState<"dates" | "weeks">(
    quote.startDate && quote.endDate ? "dates" : "weeks",
  );
  const [weeksOnProject, setWeeksOnProject] = useState(
    quote.weeksOnProject != null ? String(quote.weeksOnProject) : "",
  );
  const [startYear, setStartYear] = useState(
    String(quote.startYear ?? new Date().getFullYear()),
  );
  const [numYears, setNumYears] = useState(String(quote.numYears ?? 1));

  const selectedSet = activeRateSets.find((s) => s.id === rateSetId) ?? null;
  // Exclusive use ignores rate sets entirely (it is rate-only, defaulted from
  // the Large Project pricing basis).
  const isExclusiveUse = !selectedSet && pricingPath === "exclusive_use";
  const effectiveIsLargeProject = selectedSet
    ? selectedSet.pricingPath === "large_project"
    : pricingPath === "large_project";
  const showMarginTier = selectedSet
    ? selectedSet.pricingPath === "large_project" && selectedSet.appliesMargin
    : pricingPath === "large_project" || isExclusiveUse;
  const isLargeProject = effectiveIsLargeProject;
  const effectiveTierId = marginTierId ?? defaultTier?.id ?? null;
  const weeks = derivedWeeks(startDate, endDate);

  const handleSave = async () => {
    if (isLargeProject && (
      Object.entries(extras).some(([key, value]) => key !== "scheduleId" && (!Number.isFinite(value) || Number(value) < 0)) ||
      [extras.linemen, extras.trailers, extras.trucks, extras.perDiemCrew].some(n => !Number.isInteger(n)) ||
      extras.weeklyPerDiemDays > 7
    )) {
      toast({ title: "Enter nonnegative extra quantities, whole resource counts, and at most 7 per-diem days per week", variant: "destructive" });
      return;
    }
    // The schedule portion of the payload differs by mode. In weeks mode we
    // explicitly clear the dates (null) so the server stops deriving years from
    // stale dates and honors the supplied startYear / numYears instead.
    let schedule:
      | { startDate: string; endDate: string }
      | {
          startDate: null;
          endDate: null;
          weeksOnProject?: number;
          startYear: number;
          numYears: number;
        };
    if (dailyQuote && (!(Number(billableDays) > 0) || !Number.isFinite(Number(billableDays)) || !Number.isInteger(Number(trailerCount)) || Number(trailerCount) < 0)) {
      toast({ title: "Enter positive billable days and a nonnegative whole trailer count", variant: "destructive" });
      return;
    }
    if (scheduleMode === "dates") {
      if (!startDate || !endDate) {
        toast({ title: "Start and end dates are required", variant: "destructive" });
        return;
      }
      if (endDate < startDate) {
        toast({ title: "End date must be on or after the start date", variant: "destructive" });
        return;
      }
      schedule = { startDate, endDate };
    } else {
      const w = parseFloat(weeksOnProject);
      if (!dailyQuote && !(w > 0)) {
        toast({
          title: "Enter the estimated weeks on project (greater than 0)",
          variant: "destructive",
        });
        return;
      }
      const sy = parseInt(startYear, 10);
      if (!sy || sy < 2000 || sy > 2100) {
        toast({ title: "Enter a valid start year", variant: "destructive" });
        return;
      }
      schedule = {
        startDate: null,
        endDate: null,
        ...(dailyQuote ? {} : { weeksOnProject: w }),
        startYear: sy,
        numYears: Math.max(1, parseInt(numYears, 10) || 1),
      };
    }
    try {
      await updateQuote.mutateAsync({
        id: quoteId,
        data: {
          pricingPath,
          dailyQuote,
          billableDays: Number(billableDays),
          trailerCount: Number(trailerCount),
          ...(isLargeProject ? { largeProjectExtras: extras } : {}),
          rateSetId: isExclusiveUse ? null : rateSetId,
          euWeeklyRate:
            euWeeklyRate.trim() === "" ? null : parseFloat(euWeeklyRate) || null,
          euHourlyRate:
            euHourlyRate.trim() === "" ? null : parseFloat(euHourlyRate) || null,
          ...schedule,
          crewSize: Math.max(1, parseInt(crewSize, 10) || 6),
          linemanCount: Math.max(0, parseInt(linemanCount, 10) || 0),
          truckCount: Math.max(0, parseInt(truckCount, 10) || 0),
          daysPerWeek: Math.max(1, parseInt(daysPerWeek, 10) || 6),
          hoursPerDay:
            hoursPerDay.trim() === ""
              ? null
              : Math.max(1, parseInt(hoursPerDay, 10) || 10),
          useDailyRate: dailyQuote ? false : useDailyRate,
          ...(showMarginTier && effectiveTierId != null
            ? { marginTierId: effectiveTierId }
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
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Pricing Configuration</CardTitle>
          <CardDescription>Configure how this quote is priced.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-md border p-3">
            <div><Label htmlFor="daily-quote">Daily quote</Label><p className="text-xs text-muted-foreground">Explicit days and total aircraft hours; standard pricing only. Save before editing aircraft or regenerating lines.</p></div>
            <Switch id="daily-quote" data-testid="switch-daily-quote" checked={dailyQuote} onCheckedChange={(checked) => {
              setDailyQuote(checked);
              if (checked) {
                setPricingPath("standard");
                if (selectedSet?.pricingPath !== "standard") setRateSetId(null);
                setUseDailyRate(false);
                if (!startDate || !endDate) setScheduleMode("weeks");
              }
            }} />
          </div>
          {dailyQuote && <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2"><Label htmlFor="billable-days">Billable Days</Label><Input id="billable-days" data-testid="input-billable-days" type="number" min={0} step="any" value={billableDays} onChange={(e) => setBillableDays(e.target.value)} /><p className="text-xs text-muted-foreground">Days and flight hours split by calendar-date shares across years, or evenly without dates. Aircraft mobilizes in the first year and demobilizes in the last.</p></div>
            <div className="space-y-2"><Label htmlFor="trailer-count">Trailer Count</Label><Input id="trailer-count" data-testid="input-trailer-count" type="number" min={0} step={1} value={trailerCount} onChange={(e) => setTrailerCount(e.target.value)} /></div>
          </div>}
          <div className="space-y-2">
            <Label>Rate Set</Label>
            <Select
              value={rateSetId != null ? String(rateSetId) : "none"}
              onValueChange={(v) => {
                if (v === "none") {
                  setRateSetId(null);
                } else {
                  const id = parseInt(v, 10);
                  setRateSetId(id);
                  const set = activeRateSets.find((s) => s.id === id);
                  if (set) setPricingPath(set.pricingPath as Quote["pricingPath"]);
                }
              }}
            >
              <SelectTrigger><SelectValue placeholder="Select rate set…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— Manual (use pricing path below) —</SelectItem>
                {activeRateSets.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)} disabled={dailyQuote && s.pricingPath !== "standard"}>
                    {s.name}
                    {s.isDefault ? " (default)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {selectedSet
                ? selectedSet.method === "escalator"
                  ? `Escalator: base ${selectedSet.baseYear ?? "—"} grown ${((selectedSet.annualRate ?? 0) * 100).toFixed(1)}%/yr${selectedSet.appliesMargin ? ", then target margin applied" : ""}.`
                  : "Looks up rates from the linked rate schedule for each pricing year."
                : "Pick a named rate set, or leave on Manual to use the pricing path below."}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Pricing Path</Label>
              <Select
                value={pricingPath}
                onValueChange={(v) => setPricingPath(v as Quote["pricingPath"])}
                disabled={selectedSet != null || dailyQuote}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="large_project" disabled={quote.excludeAircraft}>
                    Large Project
                  </SelectItem>
                  <SelectItem value="exclusive_use" disabled={quote.excludeAircraft}>
                    Exclusive Use
                  </SelectItem>
                </SelectContent>
              </Select>
              {selectedSet ? (
                <p className="text-xs text-muted-foreground">Set by the selected rate set.</p>
              ) : quote.excludeAircraft ? (
                <p className="text-xs text-muted-foreground">
                  Lineman-only quote — Large Project is aircraft-driven and unavailable.
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label>Schedule</Label>
              <Select
                value={scheduleMode}
                onValueChange={(v) => setScheduleMode(v as "dates" | "weeks")}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="dates">Set start &amp; end dates</SelectItem>
                  <SelectItem value="weeks">{dailyQuote ? "Quoted days + years (no dates)" : "Estimate weeks + years"}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {scheduleMode === "dates"
                  ? "Pricing years are derived from the dates."
                  : "Span multiple years without fixed dates; each year uses that year's rates."}
              </p>
            </div>
            {scheduleMode === "dates" ? (
              <>
                <div className="space-y-2">
                  <Label>Project Start Date</Label>
                  <Input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Project End Date</Label>
                  <Input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Derived Duration</Label>
                  <p className="text-sm text-muted-foreground pt-2">
                    {dailyQuote ? `${billableDays} explicit billable days; dates determine pricing years only.` : weeks != null
                      ? `≈ ${weeks} ${weeks === 1 ? "week" : "weeks"}; pricing years derived automatically.`
                      : "Set valid dates to derive project weeks."}
                  </p>
                </div>
              </>
            ) : (
              <>
                {!dailyQuote && <div className="space-y-2">
                  <Label htmlFor="weeks-on-project-input">Weeks on Project</Label>
                  <Input
                    id="weeks-on-project-input"
                    type="number"
                    min={1}
                    step="1"
                    placeholder="e.g. 12"
                    value={weeksOnProject}
                    onChange={(e) => setWeeksOnProject(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Total weeks; split evenly across the years.
                  </p>
                </div>}
                <div className="space-y-2">
                  <Label htmlFor="start-year-input">Start Year</Label>
                  <Input
                    id="start-year-input"
                    type="number"
                    min={2000}
                    max={2100}
                    step="1"
                    value={startYear}
                    onChange={(e) => setStartYear(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="num-years-input">Number of Years</Label>
                  <Input
                    id="num-years-input"
                    type="number"
                    min={1}
                    max={10}
                    step="1"
                    value={numYears}
                    onChange={(e) => setNumYears(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Each year uses that year's rates.
                  </p>
                </div>
              </>
            )}
          </div>

          {isLargeProject && <LargeProjectExtrasFields value={extras} onChange={setExtras} />}
          {!isLargeProject && <div className="rounded-md border bg-gray-50 p-4 space-y-3">
            <div>
              <p className="text-sm font-medium">Crew &amp; Equipment Counts</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                These drive the units on per diem, lineman travel, and truck mileage lines when you auto-generate.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="crew-size-input">Total Crew Size</Label>
                <Input
                  id="crew-size-input"
                  type="number"
                  min={1}
                  value={crewSize}
                  onChange={(e) => setCrewSize(e.target.value)}
                  className="h-8"
                />
                <p className="text-xs text-muted-foreground">Per diem</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lineman-count-input">Lineman Count</Label>
                <Input
                  id="lineman-count-input"
                  type="number"
                  min={0}
                  value={linemanCount}
                  onChange={(e) => setLinemanCount(e.target.value)}
                  className="h-8"
                />
                <p className="text-xs text-muted-foreground">{dailyQuote ? "Travel & daily labor" : "Travel & weekly wages"}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="truck-count-input">Truck Count</Label>
                <Input
                  id="truck-count-input"
                  type="number"
                  min={0}
                  value={truckCount}
                  onChange={(e) => setTruckCount(e.target.value)}
                  className="h-8"
                />
                <p className="text-xs text-muted-foreground">Mob/demob &amp; onsite mileage</p>
              </div>
              {!dailyQuote && <div className="space-y-1.5">
                <Label htmlFor="days-per-week-input">Days Per Week</Label>
                <Input
                  id="days-per-week-input"
                  type="number"
                  min={1}
                  max={7}
                  value={daysPerWeek}
                  onChange={(e) => setDaysPerWeek(e.target.value)}
                  className="h-8"
                />
                <p className="text-xs text-muted-foreground">Onsite truck mileage</p>
              </div>}
              {!dailyQuote && <div className="space-y-1.5">
                <Label htmlFor="hours-per-day-input">Hours Per Day</Label>
                <Input
                  id="hours-per-day-input"
                  type="number"
                  min={1}
                  max={24}
                  placeholder="10"
                  value={hoursPerDay}
                  onChange={(e) => setHoursPerDay(e.target.value)}
                  className="h-8"
                />
                <p className="text-xs text-muted-foreground">
                  Weekly-rate "Assumes N-Ms" label
                </p>
              </div>}
            </div>
            {!dailyQuote && <div className="flex items-start justify-between gap-4 rounded-md border bg-white p-3">
              <div className="space-y-0.5">
                <Label htmlFor="use-daily-rate-switch">Use Daily Aircraft Rate</Label>
                <p className="text-xs text-muted-foreground">
                  For short jobs: bill aircraft at a per-day rate (Days Per Week ×
                  daily rate) instead of the weekly + flight-hour lines. Standard
                  pricing with aircraft only.
                </p>
              </div>
              <Switch
                id="use-daily-rate-switch"
                checked={useDailyRate}
                onCheckedChange={setUseDailyRate}
              />
            </div>}
          </div>}

          {isExclusiveUse && (
            <div className="rounded-md border bg-gray-50 p-4 space-y-3">
              <div>
                <p className="text-sm font-medium">Exclusive Use Aircraft Rates</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  The quote shows only these two rates for the aircraft — no
                  time/distance, hour minimums, per diem, or truck lines. Leave
                  blank to default from the Large Project pricing basis
                  (aircraft + target margin below).
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="eu-weekly-rate-input">Aircraft Weekly Rate ($/wk)</Label>
                  <Input
                    id="eu-weekly-rate-input"
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Default from pricing basis"
                    value={euWeeklyRate}
                    onChange={(e) => setEuWeeklyRate(e.target.value)}
                    className="h-8"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="eu-hourly-rate-input">Aircraft Hourly Rate ($/hr)</Label>
                  <Input
                    id="eu-hourly-rate-input"
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Default from pricing basis"
                    value={euHourlyRate}
                    onChange={(e) => setEuHourlyRate(e.target.value)}
                    className="h-8"
                  />
                </div>
              </div>
            </div>
          )}

          {(isLargeProject || isExclusiveUse) && (
            <div className="rounded-md border bg-gray-50 p-4 space-y-2">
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
              <p className="text-xs text-muted-foreground">
                Large project rates escalate the {quote.startYear ? `2024 base cost to ${quote.startYear}` : "base cost"}{" "}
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

      {!quote.excludeAircraft && (
        <AircraftManager
          dailyQuote={quote.dailyQuote ?? false}
          quoteId={quoteId}
          quoteAircraft={aircraft}
          pricingPath={quote.pricingPath}
          onChanged={onSaved}
        />
      )}
    </div>
  );
}

function FlightHoursInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const bump = (delta: number) => {
    const current = parseFloat(value) || 0;
    const next = Math.max(0, current + delta);
    onChange(String(next));
  };
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 px-2 shrink-0 border-[#FCB033] bg-[#FCB033]/15 text-[#8a6310] hover:bg-[#FCB033]/30 hover:text-[#8a6310]"
        onClick={() => bump(-10)}
      >
        −10
      </Button>
      <Input
        type="number"
        step="0.01"
        className="h-8 text-right"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 px-2 shrink-0 border-[#FCB033] bg-[#FCB033]/15 text-[#8a6310] hover:bg-[#FCB033]/30 hover:text-[#8a6310]"
        onClick={() => bump(10)}
      >
        +10
      </Button>
    </div>
  );
}

function AircraftManager({
  dailyQuote,
  quoteId,
  quoteAircraft,
  pricingPath,
  onChanged,
}: {
  dailyQuote: boolean;
  quoteId: number;
  quoteAircraft: QuoteAircraft[];
  pricingPath: string;
  onChanged: () => void;
}) {
  const { data: catalog = [] } = useListAircraft({
    query: { queryKey: ["/api/aircraft"] },
  });
  const { data: costBasis = [] } = useListLargeProjectCostBasis({
    query: { queryKey: ["/api/large-project/cost-basis"] },
  });
  const addAircraft = useAddQuoteAircraft();

  const isLargeProject = pricingPath === "large_project";
  const costBasisAircraftIds = new Set(costBasis.map((b) => b.aircraftId));
  const aircraftPriceIssue = (row: QuoteAircraft): string | null => {
    if (!isLargeProject) return null;
    if (row.aircraftId == null) return "Not linked to the rate catalog — won't price.";
    if (!costBasisAircraftIds.has(row.aircraftId))
      return "No Large Project cost basis — won't price.";
    return null;
  };

  const [adding, setAdding] = useState(false);
  const [selectedName, setSelectedName] = useState<string>("");
  const [weeks, setWeeks] = useState("1");
  const defaultAvgHours = isLargeProject ? "0" : "18";
  const [avgHours, setAvgHours] = useState(defaultAvgHours);
  const [dailyHours, setDailyHours] = useState({ dailyFlightHours: 0, dailyMobHours: 0, dailyDemobHours: 0 });

  // Default the add-aircraft selector to MD500/530 (or the first catalog
  // aircraft) once the catalog loads, so the common choice is pre-selected.
  useEffect(() => {
    if (selectedName || catalog.length === 0) return;
    const preferred =
      catalog.find((a) => /md\s*5(00|30)/i.test(a.name)) ?? catalog[0];
    if (preferred) setSelectedName(preferred.name);
  }, [catalog, selectedName]);

  const handleAdd = async () => {
    if (!selectedName) {
      toast({ title: "Select an aircraft", variant: "destructive" });
      return;
    }
    const cat = catalog.find((a) => a.name === selectedName);
    if (dailyQuote && !validDailyHours(dailyHours)) return;
    try {
      await addAircraft.mutateAsync({
        id: quoteId,
        data: {
          aircraftId: cat?.id,
          aircraftName: selectedName,
          weeksOnProject: parseFloat(weeks) || 0,
          avgHoursPerWeek: parseFloat(avgHours) || 0,
          ...(dailyQuote ? dailyHours : {}),
        },
      });
      setAdding(false);
      setSelectedName("");
      setWeeks("1");
      setAvgHours(defaultAvgHours);
      setDailyHours({ dailyFlightHours: 0, dailyMobHours: 0, dailyDemobHours: 0 });
      onChanged();
      toast({ title: "Aircraft added" });
    } catch {
      toast({ title: "Failed to add aircraft", variant: "destructive" });
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Aircraft</CardTitle>
          <CardDescription>
            {dailyQuote ? "Enter total hours over the quote, not hours per day. Flight, mob and demob use the same blended hourly rate; no booking minimum is added." : isLargeProject ? "Large projects have no weekly flight-hour minimum. Leave average hours at 0 unless estimated flight hours should be billed." : "Each aircraft generates per-year flight-hour and weekly lines when you auto-generate."}
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
          <Plus className="w-4 h-4 mr-2" /> Add Aircraft
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b">
              <tr>
                <th className="px-2 py-2 text-left">Aircraft</th>
                {dailyQuote ? <th className="px-2 py-2 text-left" colSpan={2}>Total Flight / Mob / Demob Hours</th> : <><th className="px-2 py-2 text-right w-32">Weeks</th>
                <th className="px-2 py-2 text-right w-40">{isLargeProject ? "Est. Hrs / Week" : "Avg Hrs / Week"}</th></>}
                <th className="px-2 py-2 text-right w-24">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {quoteAircraft.map((a) => (
                <AircraftRow
                  dailyQuote={dailyQuote}
                  key={a.id}
                  row={a}
                  priceIssue={aircraftPriceIssue(a)}
                  onChanged={onChanged}
                />
              ))}
              {quoteAircraft.length === 0 && !adding && (
                <tr>
                  <td colSpan={4} className="px-2 py-4 text-center text-muted-foreground">
                    No aircraft yet. Use "Add Aircraft".
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {adding && (
          <div className="grid grid-cols-4 gap-3 rounded-md border bg-gray-50 p-4 items-end">
            <div className="space-y-2 col-span-2">
              <Label>Aircraft</Label>
              <Select value={selectedName || undefined} onValueChange={setSelectedName}>
                <SelectTrigger><SelectValue placeholder="Select aircraft" /></SelectTrigger>
                <SelectContent>
                  {catalog
                    .filter((a) => a.active)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.name}>
                        {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {dailyQuote ? <div className="col-span-4"><DailyHoursFields id="new" value={dailyHours} onChange={setDailyHours} /></div> : <><div className="space-y-2">
              <Label>Weeks</Label>
              <Input
                type="number"
                step="0.01"
                value={weeks}
                onChange={(e) => setWeeks(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>{isLargeProject ? "Est. Hrs / Week" : "Avg Hrs / Week"}</Label>
              <FlightHoursInput value={avgHours} onChange={setAvgHours} />
            </div></>}
            <div className="col-span-4 flex gap-2">
              <Button size="sm" onClick={handleAdd} disabled={addAircraft.isPending}>
                {addAircraft.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4 mr-2" />
                )}
                Add
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AircraftRow({
  dailyQuote,
  row,
  priceIssue,
  onChanged,
}: {
  dailyQuote: boolean;
  row: QuoteAircraft;
  priceIssue: string | null;
  onChanged: () => void;
}) {
  const updateAircraft = useUpdateQuoteAircraft();
  const deleteAircraft = useDeleteQuoteAircraft();
  const [weeks, setWeeks] = useState(String(row.weeksOnProject));
  const [avgHours, setAvgHours] = useState(String(row.avgHoursPerWeek));
  const [dailyHours, setDailyHours] = useState({
    dailyFlightHours: row.dailyFlightHours ?? 0,
    dailyMobHours: row.dailyMobHours ?? 0,
    dailyDemobHours: row.dailyDemobHours ?? 0,
  });

  const dirty =
    weeks !== String(row.weeksOnProject) || avgHours !== String(row.avgHoursPerWeek) ||
    (dailyQuote && (dailyHours.dailyFlightHours !== (row.dailyFlightHours ?? 0) || dailyHours.dailyMobHours !== (row.dailyMobHours ?? 0) || dailyHours.dailyDemobHours !== (row.dailyDemobHours ?? 0)));

  const handleSave = async () => {
    if (dailyQuote && !validDailyHours(dailyHours)) return;
    try {
      await updateAircraft.mutateAsync({
        id: row.id,
        data: {
          weeksOnProject: parseFloat(weeks) || 0,
          avgHoursPerWeek: parseFloat(avgHours) || 0,
          ...(dailyQuote ? dailyHours : {}),
        },
      });
      onChanged();
      toast({ title: "Aircraft updated" });
    } catch {
      toast({ title: "Failed to update aircraft", variant: "destructive" });
    }
  };

  const handleDelete = async () => {
    try {
      await deleteAircraft.mutateAsync({ id: row.id });
      onChanged();
      toast({ title: "Aircraft removed" });
    } catch {
      toast({ title: "Failed to remove aircraft", variant: "destructive" });
    }
  };

  return (
    <tr className={priceIssue ? "bg-destructive/5" : undefined}>
      <td className="px-2 py-2">
        <div className="flex flex-col gap-0.5">
          <span>{row.aircraftName}</span>
          {priceIssue && (
            <span className="flex items-center gap-1 text-xs text-destructive">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              {priceIssue}
            </span>
          )}
        </div>
      </td>
      {dailyQuote ? <td colSpan={2} className="px-2 py-2"><DailyHoursFields id={String(row.id)} value={dailyHours} onChange={setDailyHours} /></td> : <><td className="px-2 py-2 text-right">
        <Input
          type="number"
          step="0.01"
          className="h-8 text-right"
          value={weeks}
          onChange={(e) => setWeeks(e.target.value)}
        />
      </td>
      <td className="px-2 py-2 text-right">
        <FlightHoursInput value={avgHours} onChange={setAvgHours} />
      </td></>}
      <td className="px-2 py-2 text-right">
        <div className="flex justify-end gap-1">
          {dirty && (
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={handleSave}
              disabled={updateAircraft.isPending}
            >
              <Save className="w-3 h-3" />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-destructive"
            onClick={handleDelete}
            disabled={deleteAircraft.isPending}
          >
            <Trash2 className="w-3 h-3" />
          </Button>
        </div>
      </td>
    </tr>
  );
}

type DailyHours = { dailyFlightHours: number; dailyMobHours: number; dailyDemobHours: number };

function validDailyHours(value: DailyHours): boolean {
  if (Object.values(value).every((hours) => Number.isFinite(hours) && hours >= 0)) return true;
  toast({ title: "Aircraft hours must be finite, nonnegative numbers", variant: "destructive" });
  return false;
}

function DailyHoursFields({ id, value, onChange }: { id: string; value: DailyHours; onChange: (value: DailyHours) => void }) {
  const fields = [
    ["dailyFlightHours", "Flight hours"],
    ["dailyMobHours", "Mob hours"],
    ["dailyDemobHours", "Demob hours"],
  ] as const;
  return <div className="grid grid-cols-3 gap-2">{fields.map(([key, label]) => (
    <label key={key} className="space-y-1 text-xs">{label}<Input data-testid={`input-${key}-${id}`} aria-label={label} type="number" min={0} step="any" value={value[key]} onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })} /></label>
  ))}</div>;
}
