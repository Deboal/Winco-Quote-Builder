import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useListRateSchedules, useGetPricingConfig, useGetBurdenConfig } from "@workspace/api-client-react";
import { Loader2, ChevronRight } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { ScheduleDetailDialog } from "./schedule-detail-dialog";

const ADMIN_ROLES = ["Administrator"];

export default function RatesPricing() {
  const { user } = useAuth();
  const canEdit = !!user && ADMIN_ROLES.includes(user.role);
  const [selectedScheduleId, setSelectedScheduleId] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  function openSchedule(id: number) {
    setSelectedScheduleId(id);
    setDetailOpen(true);
  }

  const { data: schedules, isLoading: isLoadingSchedules } = useListRateSchedules({ query: { queryKey: ["/api/rate-schedules"] } });
  const { data: pricingConfig, isLoading: isLoadingPricing } = useGetPricingConfig({ query: { queryKey: ["/api/config/pricing"] } });
  const { data: burdenConfig, isLoading: isLoadingBurden } = useGetBurdenConfig({ query: { queryKey: ["/api/config/burden"] } });

  if (isLoadingSchedules || isLoadingPricing || isLoadingBurden) {
    return <div className="p-8 flex justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900">Rates & Pricing</h1>
        <p className="text-muted-foreground mt-1">Manage global rate schedules, large project cost basis, and burden config.</p>
      </div>

      <Tabs defaultValue="schedules" className="w-full">
        <TabsList className="grid w-full grid-cols-4 lg:w-[600px] bg-gray-100 p-1 rounded-md">
          <TabsTrigger value="schedules">Rate Schedules</TabsTrigger>
          <TabsTrigger value="large-project">Large Project</TabsTrigger>
          <TabsTrigger value="margins">Margin Tiers</TabsTrigger>
          <TabsTrigger value="config">Config</TabsTrigger>
        </TabsList>
        
        <TabsContent value="schedules" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Standard Rate Schedules</CardTitle>
              <CardDescription>
                {canEdit
                  ? "Click a schedule to view and edit its rates, clone a version, or extend a year."
                  : "Click a schedule to view its rates."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {schedules?.length === 0 ? (
                <p className="text-muted-foreground">No rate schedules configured.</p>
              ) : (
                <ul className="divide-y border rounded-md">
                  {schedules?.map(sched => (
                    <li
                      key={sched.id}
                      onClick={() => openSchedule(sched.id)}
                      className="p-4 flex justify-between items-center hover:bg-gray-50 cursor-pointer group"
                    >
                      <div>
                        <div className="font-medium group-hover:text-primary transition-colors">{sched.name}</div>
                        {sched.description && <div className="text-sm text-gray-500">{sched.description}</div>}
                      </div>
                      <div className="text-sm text-muted-foreground flex items-center">
                        {sched.isDefault && <span className="mr-4 px-2 py-1 bg-primary/10 text-primary rounded text-xs font-bold">DEFAULT</span>}
                        {sched.active ? 'Active' : 'Inactive'}
                        <ChevronRight className="ml-2 h-4 w-4 text-gray-400 group-hover:text-primary transition-colors" />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <ScheduleDetailDialog
            open={detailOpen}
            onOpenChange={setDetailOpen}
            scheduleId={selectedScheduleId}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="large-project" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Large Project Cost Basis</CardTitle>
              <CardDescription>Internal cost models for aircraft on large projects.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground">Grid for managing hourly/weekly costs by aircraft type goes here.</p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="margins" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Margin Tiers</CardTitle>
              <CardDescription>Available target margin percentages for built-up pricing.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground">List of margin tiers (e.g. 15%, 20%, 25%) goes here.</p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="config" className="mt-6">
          <div className="grid md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Pricing Rules</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex justify-between border-b pb-2">
                  <span className="text-gray-600">Annual Inflation</span>
                  <span className="font-mono font-medium">{pricingConfig?.annualInflation}%</span>
                </div>
                <div className="flex justify-between border-b pb-2">
                  <span className="text-gray-600">Per Diem Threshold</span>
                  <span className="font-mono font-medium">{formatCurrency(pricingConfig?.perDiemDirectbillThreshold)}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Burden Profile</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex justify-between border-b pb-2">
                  <span className="text-gray-600">FICA (SS)</span>
                  <span className="font-mono font-medium">{burdenConfig?.ficaSs}%</span>
                </div>
                <div className="flex justify-between border-b pb-2">
                  <span className="text-gray-600">FICA (Med)</span>
                  <span className="font-mono font-medium">{burdenConfig?.ficaMed}%</span>
                </div>
                <div className="flex justify-between border-b pb-2">
                  <span className="text-gray-600">Workers Comp</span>
                  <span className="font-mono font-medium">{burdenConfig?.wcRate}%</span>
                </div>
                {/* Add more as needed */}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
