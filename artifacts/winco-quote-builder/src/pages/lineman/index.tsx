import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { HardHat } from "lucide-react";

export default function LinemanRates() {
  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900">Lineman Rate Builder</h1>
        <p className="text-muted-foreground mt-1">Compute per-classification cost and sell rates for a specific crew configuration.</p>
      </div>

      <Card className="max-w-3xl border-dashed bg-gray-50/50 shadow-none">
        <CardContent className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
          <HardHat className="h-16 w-16 mb-4 opacity-20" />
          <h2 className="text-xl font-medium text-gray-900">Lineman Calculator Interface</h2>
          <p className="mt-2 max-w-md mx-auto">
            This module will allow you to pick a local, construct a crew of classifications, apply targets, and compute full burdened sell rates.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
