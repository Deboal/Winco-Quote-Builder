import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useLocation } from "wouter";
import {
  useCreateQuote,
  useListQuoteCustomers,
  QuoteInputPricingPath,
} from "@workspace/api-client-react";
import type { QuoteInput, QuoteCustomer } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from "@/components/ui/form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { Link } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { CustomerAutocomplete } from "@/components/customer-autocomplete";

const newQuoteSchema = z
  .object({
    customer: z.string().min(1, "Customer name is required"),
    contactName: z.string().optional(),
    contactEmail: z.string().optional(),
    contactPhone: z.string().optional(),
    project: z.string().min(1, "Project name is required"),
    scheduleMode: z.enum(["dates", "weeks"]).default("dates"),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    estimatedWeeks: z.coerce.number().optional(),
    startYear: z.coerce.number().int().min(2000).max(2100).optional(),
    numYears: z.coerce.number().int().min(1).max(10).default(1),
    pricingPath: z.nativeEnum(QuoteInputPricingPath),
    quoteType: z
      .enum(["project_total", "weekly_indicative"])
      .default("project_total"),
    crewSize: z.coerce.number().int().min(1).default(6),
    linemanCount: z.coerce.number().int().min(0).default(4),
    truckCount: z.coerce.number().int().min(0).default(3),
    excludeAircraft: z.boolean().default(false),
    dailyQuote: z.boolean().default(false),
    billableDays: z.coerce.number().positive().default(1),
    trailerCount: z.coerce.number().int().min(0).default(1),
  })
  .superRefine((v, ctx) => {
    if (v.scheduleMode === "dates") {
      if (!v.startDate)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Start date is required",
          path: ["startDate"],
        });
      if (!v.endDate)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "End date is required",
          path: ["endDate"],
        });
      if (v.startDate && v.endDate && v.endDate < v.startDate)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "End date must be on or after the start date",
          path: ["endDate"],
        });
    } else if (!v.dailyQuote && (
      v.estimatedWeeks == null ||
      Number.isNaN(v.estimatedWeeks) ||
      v.estimatedWeeks <= 0
    )) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter an estimated number of weeks (greater than 0)",
        path: ["estimatedWeeks"],
      });
    }
  });

function derivedWeeks(startDate: string, endDate: string): number | null {
  if (!startDate || !endDate) return null;
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  const days = Math.floor((e.getTime() - s.getTime()) / 86_400_000) + 1;
  if (days <= 0) return null;
  return Math.round(days / 7);
}

export default function NewQuote() {
  const [_, setLocation] = useLocation();
  const createQuote = useCreateQuote();
  const { data: customers = [] } = useListQuoteCustomers();
  const { toast } = useToast();

  const form = useForm<z.infer<typeof newQuoteSchema>>({
    resolver: zodResolver(newQuoteSchema),
    defaultValues: {
      customer: "",
      contactName: "",
      contactEmail: "",
      contactPhone: "",
      project: "",
      scheduleMode: "dates",
      startDate: "",
      endDate: "",
      estimatedWeeks: undefined,
      startYear: new Date().getFullYear(),
      numYears: 1,
      pricingPath: QuoteInputPricingPath.standard,
      quoteType: "project_total",
      crewSize: 6,
      linemanCount: 4,
      truckCount: 3,
      excludeAircraft: false,
      dailyQuote: false,
      billableDays: 1,
      trailerCount: 1,
    },
  });

  const scheduleMode = form.watch("scheduleMode");
  const dailyQuote = form.watch("dailyQuote");
  const excludeAircraft = form.watch("excludeAircraft");
  const startDate = form.watch("startDate") ?? "";
  const endDate = form.watch("endDate") ?? "";
  const weeks = derivedWeeks(startDate, endDate);

  function handleSelectCustomer(c: QuoteCustomer) {
    form.setValue("customer", c.customer, { shouldValidate: true });
    form.setValue("contactName", c.contactName ?? "", { shouldDirty: true });
    form.setValue("contactEmail", c.contactEmail ?? "", { shouldDirty: true });
    form.setValue("contactPhone", c.contactPhone ?? "", { shouldDirty: true });
  }

  async function onSubmit(values: z.infer<typeof newQuoteSchema>) {
    const {
      scheduleMode: mode,
      startDate: sd,
      endDate: ed,
      estimatedWeeks,
      startYear,
      numYears,
      ...rest
    } = values;
    // Dates mode: server derives weeks + pricing years from the dates.
    // Weeks mode: send weeksOnProject directly and omit dates so the server
    // prices off the estimate, using the chosen start year + number of years so
    // a single quote can span multiple years (each year auto-uses that year's
    // rates already in the rate schedule).
    const data: QuoteInput =
      mode === "dates"
        ? { ...rest, startDate: sd, endDate: ed }
        : {
            ...rest,
            ...(rest.dailyQuote ? {} : { weeksOnProject: estimatedWeeks }),
            startYear,
            numYears,
          };
    try {
      const result = await createQuote.mutateAsync({ data });
      setLocation(`/quotes/${result.quote.id}`);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Something went wrong creating the quote. Please try again.";
      toast({
        variant: "destructive",
        title: "Couldn't create the workspace",
        description: message,
      });
    }
  }

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/quotes">
          <Button variant="ghost" size="icon">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Create New Quote</h1>
          <p className="text-muted-foreground mt-1">Start a new estimate workspace.</p>
        </div>
      </div>

      <Card className="shadow-sm border-gray-200">
        <CardHeader>
          <CardTitle>Quote Details</CardTitle>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FormField control={form.control} name="dailyQuote" render={({ field }) => (
                  <FormItem className="md:col-span-2 flex items-center justify-between rounded-lg border p-4">
                    <div><FormLabel>Daily quote</FormLabel><FormDescription>Explicit billable days and total aircraft hours. No weekly multipliers.</FormDescription></div>
                    <FormControl><Switch data-testid="switch-daily-quote" checked={field.value} onCheckedChange={(checked) => {
                      field.onChange(checked);
                      if (checked) {
                        form.setValue("pricingPath", QuoteInputPricingPath.standard);
                        form.setValue("scheduleMode", "weeks");
                      }
                    }} /></FormControl>
                  </FormItem>
                )} />
                {dailyQuote && <>
                  <FormField control={form.control} name="billableDays" render={({ field }) => (
                    <FormItem><FormLabel>Billable Days</FormLabel><FormControl><Input data-testid="input-billable-days" type="number" min={0} step="any" {...field} /></FormControl><FormDescription>Total quoted days across the project. For multiple years, days and flight hours are split by calendar-date shares, or evenly when dates are not set.</FormDescription><FormMessage /></FormItem>
                  )} />
                  <FormField control={form.control} name="trailerCount" render={({ field }) => (
                    <FormItem><FormLabel>Trailer Count</FormLabel><FormControl><Input data-testid="input-trailer-count" type="number" min={0} step={1} {...field} /></FormControl><FormDescription>Count × billable days × daily trailer rate.</FormDescription><FormMessage /></FormItem>
                  )} />
                </>}

                <FormField
                  control={form.control}
                  name="customer"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Customer / Utility</FormLabel>
                      <FormControl>
                        <CustomerAutocomplete
                          value={field.value}
                          onChange={field.onChange}
                          customers={customers}
                          onSelectCustomer={handleSelectCustomer}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="project"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Project Name</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Central Valley Reconductoring" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="contactName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Contact Name</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Jane Smith" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="contactEmail"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Contact Email</FormLabel>
                      <FormControl>
                        <Input type="email" placeholder="e.g. jane@utility.com" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="contactPhone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Contact Phone</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. 503-555-0100" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="scheduleMode"
                  render={({ field }) => (
                    <FormItem className="col-span-1 md:col-span-2">
                      <FormLabel>Project Schedule</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="dates">Set start &amp; end dates</SelectItem>
                          <SelectItem value="weeks">{dailyQuote ? "Quoted days + years (no dates)" : "Estimate duration (weeks, no dates)"}</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {dailyQuote ? "Billable days are entered explicitly; dates only determine pricing years." : field.value === "dates"
                          ? "Weeks on project and pricing years are derived from the dates."
                          : "Enter an estimated number of weeks; pricing uses the current year."}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {scheduleMode === "dates" ? (
                  <>
                    <FormField
                      control={form.control}
                      name="startDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Project Start Date</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} value={field.value ?? ""} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="endDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Project End Date</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} value={field.value ?? ""} />
                          </FormControl>
                          <FormDescription>
                            {dailyQuote ? "Pricing years are derived from dates; billable days remain explicit." : weeks != null
                              ? `≈ ${weeks} ${weeks === 1 ? "week" : "weeks"} on project; pricing years are derived automatically.`
                              : "Weeks on project and pricing years are derived from these dates."}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </>
                ) : (
                  <>
                    {!dailyQuote && <FormField
                      control={form.control}
                      name="estimatedWeeks"
                      render={({ field }) => (
                        <FormItem className="col-span-1 md:col-span-2">
                          <FormLabel>Estimated Weeks on Project</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min={1}
                              step="1"
                              placeholder="e.g. 12"
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormDescription>
                            Total weeks across the whole project. With more than
                            one year below, they're split evenly across the years.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />}

                    <FormField
                      control={form.control}
                      name="startYear"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Start Year</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min={2000}
                              max={2100}
                              step="1"
                              placeholder={String(new Date().getFullYear())}
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormDescription>
                            First year this quote is priced for.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="numYears"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Number of Years</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min={1}
                              max={10}
                              step="1"
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormDescription>
                            Each year automatically uses that year's rates from the
                            rate schedule.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </>
                )}

                <FormField
                  control={form.control}
                  name="crewSize"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Crew Size</FormLabel>
                      <FormControl>
                        <Input type="number" min={1} {...field} />
                      </FormControl>
                      <FormDescription>Total crew members for per diem lines.</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="linemanCount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Lineman Count</FormLabel>
                      <FormControl>
                        <Input type="number" min={0} {...field} />
                      </FormControl>
                      <FormDescription>{dailyQuote ? "Linemen for travel and daily labor (count × billable days)." : "Linemen for travel and weekly wage lines."}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="truckCount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Truck Count</FormLabel>
                      <FormControl>
                        <Input type="number" min={0} {...field} />
                      </FormControl>
                      <FormDescription>Trucks for mob/demob mileage and onsite expense lines.</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="excludeAircraft"
                  render={({ field }) => (
                    <FormItem className="col-span-1 md:col-span-2 flex flex-row items-center justify-between rounded-lg border p-4">
                      <div className="space-y-0.5 pr-4">
                        <FormLabel className="text-base">Lineman-only quote (no aircraft)</FormLabel>
                        <FormDescription>
                          Keeps ground support — trucks, per diem, and lineman travel — but excludes
                          all aircraft. Lineman-only quotes always use the Standard Rate Schedule.
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={(checked) => {
                            field.onChange(checked);
                            if (checked) {
                              form.setValue("pricingPath", QuoteInputPricingPath.standard);
                            }
                          }}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="pricingPath"
                  render={({ field }) => (
                    <FormItem className="col-span-1 md:col-span-2">
                      <FormLabel>Pricing Model</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                        disabled={excludeAircraft || dailyQuote}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select a pricing model" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={QuoteInputPricingPath.standard}>Standard Rate Schedule</SelectItem>
                          <SelectItem value={QuoteInputPricingPath.large_project}>Large Project / Built-up Cost</SelectItem>
                          <SelectItem value={QuoteInputPricingPath.exclusive_use}>Exclusive Use (rates only)</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {dailyQuote ? "Daily quotes require the Standard Rate Schedule." : excludeAircraft
                          ? "Lineman-only quotes always use the Standard Rate Schedule (Large Project is aircraft-driven)."
                          : "Standard uses pre-defined rate schedules. Large Project uses built-up costs from aircraft + margin."}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="quoteType"
                  render={({ field }) => (
                    <FormItem className="col-span-1 md:col-span-2">
                      <FormLabel>Quote Type</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="project_total">Full project total</SelectItem>
                          <SelectItem value="weekly_indicative">{dailyQuote ? "Daily rates (no project total)" : "Per-week (indicative)"}</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {dailyQuote ? (field.value === "weekly_indicative" ? "Shows daily and hourly rates without a project total." : "Shows full quoted quantities and project totals, without week multipliers.") : field.value === "weekly_indicative"
                          ? "Shows an indicative weekly cost only — no project subtotal or grand total."
                          : "Shows extended weekly costs, a per-year project subtotal, and a grand total. Multi-year quotes always carry a subtotal."}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="flex justify-end pt-4 border-t border-gray-100">
                <Button type="submit" disabled={createQuote.isPending} className="font-semibold shadow-sm">
                  {createQuote.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Create Workspace
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}
