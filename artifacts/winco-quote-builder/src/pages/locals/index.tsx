import { useListLocals } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, Plus, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";

export default function Locals() {
  const { data: locals, isLoading } = useListLocals({ query: { queryKey: ["/api/locals"] } });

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
        <Button>
          <Plus className="mr-2 h-4 w-4" />
          Add Local
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {locals?.map(local => (
          <Card key={local.id} className="hover:border-primary/50 transition-colors cursor-pointer group shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex justify-between items-start">
                <CardTitle className="text-lg font-bold group-hover:text-primary transition-colors">
                  Local {local.localNumber}
                </CardTitle>
                {local.verified && <span className="bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded font-medium border border-green-200">Verified</span>}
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
                  <span className="text-gray-500">Base Wage</span>
                  <span className="font-mono font-medium">{formatCurrency(local.hourlyWage)}</span>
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
    </div>
  );
}
