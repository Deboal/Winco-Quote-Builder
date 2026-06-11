import { useGetDashboardSummary, useGetCurrentUser, useListQuotes } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FileText, Clock, CheckCircle, Send, DollarSign, Loader2, Plus, ArrowRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { useState } from "react";
import { formatCurrency } from "@/lib/utils";

export default function Dashboard() {
  const { data: user } = useGetCurrentUser({ query: { queryKey: ["/api/auth/me"] } });
  const { data: summary, isLoading } = useGetDashboardSummary({
    query: { queryKey: ["/api/dashboard"] }
  });
  const { data: allQuotes = [] } = useListQuotes({ query: { queryKey: ["/api/quotes"] } });
  const [search, setSearch] = useState("");

  const term = search.trim().toLowerCase();
  const isSearching = term.length > 0;
  const searchResults = isSearching
    ? allQuotes.filter((q) =>
        q.quoteNumber.toLowerCase().includes(term) ||
        q.customer.toLowerCase().includes(term) ||
        q.project.toLowerCase().includes(term)
      )
    : [];
  const displayedQuotes = isSearching ? searchResults : (summary?.recentQuotes ?? []);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'draft': return "bg-gray-100 text-gray-800 border-gray-200";
      case 'confirmed': return "bg-blue-100 text-blue-800 border-blue-200";
      case 'produced': return "bg-green-100 text-green-800 border-green-200";
      default: return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[50vh]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 max-w-7xl mx-auto space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Dashboard</h1>
          <p className="text-muted-foreground mt-1">
            Welcome back, {user?.name}. Here's an overview of your quoting activity.
          </p>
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

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="shadow-sm border-gray-200">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Quotes</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{summary?.totalQuotes || 0}</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-gray-200">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Drafts</CardTitle>
            <Clock className="h-4 w-4 text-gray-500" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{summary?.draftCount || 0}</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-gray-200">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Produced / Sent</CardTitle>
            <Send className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{summary?.producedCount || 0}</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm border-gray-200 bg-sidebar text-white">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-gray-300">Total Quoted Value</CardTitle>
            <DollarSign className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{formatCurrency(summary?.totalQuotedValue)}</div>
            <p className="text-xs text-gray-400 mt-1">Across all produced quotes</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-1 lg:grid-cols-7">
        <Card className="col-span-1 lg:col-span-7 shadow-sm border-gray-200">
          <CardHeader className="space-y-4">
            <div className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>{isSearching ? "Search Results" : "Recent Quotes"}</CardTitle>
                <CardDescription>
                  {isSearching
                    ? `${displayedQuotes.length} quote${displayedQuotes.length === 1 ? "" : "s"} matching "${search.trim()}".`
                    : "The 5 most recently updated quotes."}
                </CardDescription>
              </div>
              <Link href="/quotes">
                <Button variant="outline" size="sm">
                  View All
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search all quotes by customer, project, or quote #..."
                className="pl-9 bg-gray-50"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </CardHeader>
          <CardContent>
            {displayedQuotes.length > 0 ? (
              <div className="rounded-md border">
                <div className="w-full overflow-auto">
                  <table className="w-full caption-bottom text-sm">
                    <thead className="[&_tr]:border-b">
                      <tr className="border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted">
                        <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Quote #</th>
                        <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Customer</th>
                        <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Project</th>
                        <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Status</th>
                        <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Last Updated</th>
                        <th className="h-12 px-4 text-right align-middle font-medium text-muted-foreground">Action</th>
                      </tr>
                    </thead>
                    <tbody className="[&_tr:last-child]:border-0">
                      {displayedQuotes.map((quote) => (
                        <tr key={quote.id} className="border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted group">
                          <td className="p-4 align-middle font-medium">{quote.quoteNumber}</td>
                          <td className="p-4 align-middle">{quote.customer}</td>
                          <td className="p-4 align-middle text-muted-foreground">{quote.project}</td>
                          <td className="p-4 align-middle">
                            <Badge variant="outline" className={getStatusColor(quote.status)}>
                              {quote.status.charAt(0).toUpperCase() + quote.status.slice(1)}
                            </Badge>
                          </td>
                          <td className="p-4 align-middle text-muted-foreground">
                            {quote.updatedAt ? format(new Date(quote.updatedAt), 'MMM d, yyyy') : 'N/A'}
                          </td>
                          <td className="p-4 align-middle text-right">
                            <Link href={`/quotes/${quote.id}`}>
                              <Button variant="ghost" size="sm" className="opacity-0 group-hover:opacity-100 transition-opacity">
                                Open
                              </Button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : isSearching ? (
              <div className="flex flex-col items-center justify-center py-12 text-center border rounded-md bg-gray-50 border-dashed">
                <Search className="h-10 w-10 text-muted-foreground mb-4 opacity-20" />
                <h3 className="text-lg font-medium text-gray-900">No matching quotes</h3>
                <p className="text-sm text-muted-foreground max-w-sm mt-1">
                  No quotes match "{search.trim()}". Try a different customer, project, or quote number.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-center border rounded-md bg-gray-50 border-dashed">
                <FileText className="h-10 w-10 text-muted-foreground mb-4 opacity-20" />
                <h3 className="text-lg font-medium text-gray-900">No quotes found</h3>
                <p className="text-sm text-muted-foreground max-w-sm mt-1 mb-4">
                  Get started by creating your first quote.
                </p>
                {user?.role !== 'Viewer' && (
                  <Link href="/quotes/new">
                    <Button>
                      <Plus className="mr-2 h-4 w-4" />
                      Create Quote
                    </Button>
                  </Link>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
