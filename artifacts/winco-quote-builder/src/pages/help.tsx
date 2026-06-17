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
            <p><strong>Days Per Week &amp; Daily Rate:</strong> On the Pricing Path tab, set <em>Days Per Week</em> (default 6) to control how day-priced items (such as onsite truck mileage) are extended. Toggle <em>Use Daily Rate</em> to price the aircraft as a single "Aircraft Daily Rate" line (weekly rate + 5 flight hours) charged per working day, instead of separate weekly and flight-hour lines.</p>
            <p><strong>Lineman-only quotes:</strong> Toggle <em>"Lineman-only quote (no aircraft)"</em> on the new-quote form to build a quote with ground support only — trucks, per diem, and lineman travel — and no aircraft. Lineman-only quotes always use the Standard Rate Schedule, hide the aircraft inputs, and omit the aircraft row from the PDF and Excel.</p>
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

        <Card className="shadow-sm md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-gray-500" />
              Rate Sets &amp; Newer Features
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-gray-600 leading-relaxed">
            <p>
              <strong>Rate Sets:</strong> A Rate Set is a named, selectable pricing
              source managed under <em>Rates &amp; Config → Rate Sets</em>. Each set is
              either a <strong>schedule</strong> set (rates come from a linked rate
              schedule) or an <strong>escalator</strong> set (a base value grown by a
              fixed annual rate from a base year). On a quote's <em>Pricing</em> tab,
              pick a Rate Set to drive both the live preview and the generated
              documents; leave it unset to keep the legacy pricing-path /
              schedule / margin-tier behavior. Sets can be cloned and marked as the
              default. Built-in sets include <strong>Standard Winco</strong>,
              <strong> Winco Large Project</strong>, and <strong>Brink</strong> (a
              placeholder — its rates are not yet provided, so enter them before
              using it; until then a quote on Brink will report the rate as
              missing).
            </p>
            <p>
              <strong>Creating a new rate schedule:</strong> Admins can build a rate
              schedule from scratch under <em>Rates &amp; Config → Rate Schedules →
              New Rate Schedule</em>. Choose a starting point (blank or copy the
              structure of an existing schedule), set the year coverage (a single
              year is fine), then add, rename, reorder, or remove line items. Each
              item is either <strong>Entered</strong> (you type a rate per year) or
              <strong> Derived</strong> (computed from another item via an operation
              and factor, e.g. Lineman DT = Lineman ST × 2). The per-year grid
              supports an optional per-item escalator that auto-fills later years
              from the first, with any cell still editable; derived rows update live
              and stay read-only. A schedule needs at least one year and at least one
              Entered item, and its name must be unique. Active schedules appear in
              the quote Rate Set selector; the default is preselected.
            </p>
            <p>
              <strong>Per-diem defaults:</strong> The weekly per-diem default
              (on/off and number of days) is configured under <em>Rates &amp; Config
              → Pricing Config</em> and prefills the Crew builder. It is overridable
              per quote — there is no fixed 7-day assumption baked into the system.
            </p>
            <p>
              <strong>Crew tab:</strong> Customer and estimation date are carried
              forward from the quote's Info tab (edit them there). Union locals are
              chosen from the seeded list (admins add or edit locals under Union
              Locals). Linemen are priced as customer-facing line items; the Crew tab
              covers crew composition plus per-diem and logistics.
            </p>
            <p>
              <strong>Two signatories:</strong> The Info tab supports up to two
              signature blocks (e.g. Project Manager and President), each with a role
              label, name, title, and entity. Both render side by side on the produced
              PDF and Excel.
            </p>
            <p>
              <strong>Customer logo:</strong> Upload the customer's logo on the Info
              tab. It appears in the "Prepared For" area of the PDF and the header of
              the Excel export.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
