import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HelpCircle, BookOpen, AlertCircle } from "lucide-react";

export default function Help() {
  return (
    <div className="p-6 max-w-4xl mx-auto space-y-8">
      <div className="flex items-center gap-3">
        <HelpCircle className="h-8 w-8 text-primary" />
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Help & Documentation</h1>
          <p className="text-muted-foreground mt-1">Guides and references for the quoting workflow.</p>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-gray-500" />
              Quoting Workflow
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-gray-600 leading-relaxed">
            <p><strong>1. Information:</strong> Create a new quote by defining the customer, project name, duration, and selecting a pricing path.</p>
            <p><strong>2. Pricing Path:</strong> Choose between Standard (using pre-defined rate schedules) or Large Project (built-up from aircraft costs and target margins).</p>
            <p><strong>3. Line Items:</strong> The system will automatically generate line items for each year based on the schedule. You can edit units, rates, or add custom items.</p>
            <p><strong>4. Crew:</strong> Optionally construct a lineman crew using Union Local rates to calculate burdened labor costs.</p>
            <p><strong>5. Review & Produce:</strong> Preview the per-year financial totals and generate PDF and Excel documents for the client.</p>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-gray-500" />
              Cost vs. Sell Pricing
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-gray-600 leading-relaxed">
            <p>The system maintains a strict separation between <strong>Internal Cost</strong> and <strong>External Sell</strong> pricing.</p>
            <ul className="list-disc pl-5 space-y-2 mt-2">
              <li>Values such as hourly cost, large-project cost basis, and margin tiers are internal only.</li>
              <li>Generated quote documents will <em>only</em> show the finalized sell rates and extensions.</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
