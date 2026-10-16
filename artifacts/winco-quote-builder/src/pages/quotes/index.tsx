import { useListQuotes, useDuplicateQuote } from "@workspace/api-client-react";
import { Link, useLocation } from "wouter";
import { format } from "date-fns";
import { useState } from "react";
import { Plus, Search, FileText, Filter, ArrowUpDown, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/lib/auth";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { BulkDocumentRefresh } from "./bulk-document-refresh";

export default function QuotesList() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { data: quotes = [], isLoading } = useListQuotes({ query: { queryKey: ["/api/quotes"] } });
  const [search, setSearch] = useState("");
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const duplicateQuote = useDuplicateQuote();

  const handleDuplicate = async (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDuplicatingId(id);
    try {
      const result = await duplicateQuote.mutateAsync({ id });
      await queryClient.invalidateQueries({ queryKey: ["/api/quotes"] });
      toast({ title: "Quote duplicated", description: `Created ${result.quote.quoteNumber}` });
      navigate(`/quotes/${result.quote.id}`);
    } catch {
      toast({ title: "Failed to duplicate quote", variant: "destructive" });
    } finally {
      setDuplicatingId(null);
    }
  };

  const filteredQuotes = quotes.filter(q => 
    q.quoteNumber.toLowerCase().includes(search.toLowerCase()) ||
    q.customer.toLowerCase().includes(search.toLowerCase()) ||
    q.project.toLowerCase().includes(search.toLowerCase())
  );

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'draft': return "bg-gray-100 text-gray-800 border-gray-200";
      case 'confirmed': return "bg-blue-100 text-blue-800 border-blue-200";
      case 'produced': return "bg-green-100 text-green-800 border-green-200";
      default: return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Quotes</h1>
          <p className="text-muted-foreground mt-1">Manage and track your project estimates.</p>
        </div>
        {user?.role !== 'Viewer' && (
          <Link href="/quotes/new">
            <Button className="font-semibold shadow-sm">
              <Plus className="mr-2 h-4 w-4" />
              New Quote
            </Button>
          </Link>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-4 bg-white p-4 rounded-md border shadow-sm items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search by quote #, customer, or project..." 
            className="pl-9 bg-gray-50"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button variant="outline" className="shrink-0">
          <Filter className="mr-2 h-4 w-4" />
          Filter
        </Button>
      </div>

      {user?.role === "Administrator" && <BulkDocumentRefresh quotes={filteredQuotes} />}
      <div className="bg-white rounded-md border shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-700 font-semibold border-b">
              <tr>
                <th className="px-6 py-4 whitespace-nowrap"><div className="flex items-center">Quote # <ArrowUpDown className="ml-1 h-3 w-3" /></div></th>
                <th className="px-6 py-4">Customer</th>
                <th className="px-6 py-4">Project</th>
                <th className="px-6 py-4 whitespace-nowrap">Start Year</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 whitespace-nowrap">Updated</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-muted-foreground">Loading quotes...</td>
                </tr>
              ) : filteredQuotes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <FileText className="h-10 w-10 text-muted-foreground opacity-20 mb-3" />
                      <p className="text-gray-500 font-medium">No quotes found matching your search.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredQuotes.map((quote) => (
                  <tr key={quote.id} className="hover:bg-gray-50 transition-colors group">
                    <td className="px-6 py-4 font-medium whitespace-nowrap">{quote.quoteNumber}</td>
                    <td className="px-6 py-4 font-semibold text-gray-900">{quote.customer}</td>
                    <td className="px-6 py-4 text-gray-600 max-w-[200px] truncate" title={quote.project}>{quote.project}</td>
                    <td className="px-6 py-4">{quote.startYear}</td>
                    <td className="px-6 py-4">
                      <Badge variant="outline" className={getStatusColor(quote.status)}>
                        {quote.status.charAt(0).toUpperCase() + quote.status.slice(1)}
                      </Badge>
                    </td>
                    <td className="px-6 py-4 text-gray-500 whitespace-nowrap">
                      {quote.updatedAt ? format(new Date(quote.updatedAt), 'MMM d, yyyy') : 'N/A'}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        {user?.role !== 'Viewer' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={duplicatingId === quote.id}
                            onClick={(e) => handleDuplicate(quote.id, e)}
                            title="Duplicate quote"
                          >
                            <Copy className="h-4 w-4 mr-1" />
                            Duplicate
                          </Button>
                        )}
                        <Link href={`/quotes/${quote.id}`}>
                          <Button variant="ghost" size="sm">
                            Open
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
