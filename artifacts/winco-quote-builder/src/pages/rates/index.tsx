import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useListRateSchedules,
  useGetPricingConfig,
  useGetBurdenConfig,
  useListLargeProjectCostBasis,
  useListMarginTiers,
  useListRateSets,
} from "@workspace/api-client-react";
import { Loader2, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { ScheduleDetailDialog } from "./schedule-detail-dialog";
import { NewScheduleDialog } from "./new-schedule-dialog";
import { ConfigTab } from "./config-tab";
import { LargeProjectTab, MarginTiersTab } from "./large-project-tab";
import { RateSetsTab } from "./rate-sets-tab";

const ADMIN_ROLES = ["Administrator"];
const EDITOR_ROLES = ["Administrator", "Estimator"];

export default function RatesPricing() {
  const { user } = useAuth();
  const canManageSchedules = !!user && ADMIN_ROLES.includes(user.role);
  const canEditConfig = !!user && EDITOR_ROLES.includes(user.role);
  const [selectedScheduleId, setSelectedScheduleId] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);

  function openSchedule(id: number) {
    setSelectedScheduleId(id);
    setDetailOpen(true);
  }

  const { data: schedules, isLoading: isLoadingSchedules } = useListRateSchedules({ query: { queryKey: ["/api/rate-schedules"] } });
  const { data: pricingConfig, isLoading: isLoadingPricing } = useGetPricingConfig({ query: { queryKey: ["/api/config/pricing"] } });
  const { data: burdenConfig, isLoading: isLoadingBurden } = useGetBurdenConfig({ query: { queryKey: ["/api/config/burden"] } });
  const { data: costBasis, isLoading: isLoadingCostBasis } = useListLargeProjectCostBasis({ query: { queryKey: ["/api/large-project/cost-basis"] } });
  const { data: marginTiers, isLoading: isLoadingTiers } = useListMarginTiers({ query: { queryKey: ["/api/margin-tiers"] } });
  const { data: rateSets, isLoading: isLoadingRateSets } = useListRateSets({ query: { queryKey: ["/api/rate-sets"] } });

  if (isLoadingSchedules || isLoadingPricing || isLoadingBurden || isLoadingCostBasis || isLoadingTiers || isLoadingRateSets) {
    return <div className="p-8 flex justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900">Rates & Pricing</h1>
        <p className="text-muted-foreground mt-1">Manage global rate schedules, large project cost basis, and burden config.</p>
      </div>

      <Tabs defaultValue="schedules" className="w-full">
        <TabsList className="grid w-full grid-cols-5 lg:w-[760px] bg-gray-100 p-1 rounded-md">
          <TabsTrigger value="rate-sets">Rate Sets</TabsTrigger>
          <TabsTrigger value="schedules">Rate Schedules</TabsTrigger>
          <TabsTrigger value="large-project">Large Project</TabsTrigger>
          <TabsTrigger value="margin-tiers">Margin Tiers</TabsTrigger>
          <TabsTrigger value="config">Config</TabsTrigger>
        </TabsList>

        <TabsContent value="rate-sets" className="mt-6">
          <RateSetsTab
            rateSets={rateSets ?? []}
            schedules={schedules ?? []}
            canEdit={canManageSchedules}
          />
        </TabsContent>
        
        <TabsContent value="schedules" className="mt-6">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <CardTitle>Rate Schedules</CardTitle>
                  <CardDescription>
                    {canManageSchedules
                      ? "Click a schedule to view and edit its rates, clone a version, or extend a year."
                      : "Click a schedule to view its rates."}
                  </CardDescription>
                </div>
                {canManageSchedules && (
                  <Button size="sm" onClick={() => setNewOpen(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    New Rate Schedule
                  </Button>
                )}
              </div>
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
            canEdit={canManageSchedules}
          />

          {canManageSchedules && (
            <NewScheduleDialog open={newOpen} onOpenChange={setNewOpen} />
          )}
        </TabsContent>

        <TabsContent value="large-project" className="mt-6">
          <LargeProjectTab costBasis={costBasis ?? []} canEdit={canManageSchedules} />
        </TabsContent>

        <TabsContent value="margin-tiers" className="mt-6">
          <MarginTiersTab tiers={marginTiers ?? []} canEdit={canManageSchedules} />
        </TabsContent>

        <TabsContent value="config" className="mt-6">
          <ConfigTab pricingConfig={pricingConfig} burdenConfig={burdenConfig} canEdit={canEditConfig} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
