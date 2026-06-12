import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useLocation } from "wouter";
import { useCreateQuote } from "@workspace/api-client-react";
import { QuoteInputPricingPath } from "@workspace/api-client-react";
import type { QuoteInput } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription
} from "@/components/ui/form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { Link } from "wouter";

const newQuoteSchema = z
  .object({
    customer: z.string().min(1, "Customer name is required"),
    project: z.string().min(1, "Project name is required"),
    startDate: z.string().min(1, "Start date is required"),
    endDate: z.string().min(1, "End date is required"),
    pricingPath: z.nativeEnum(QuoteInputPricingPath),
    crewSize: z.coerce.number().int().min(1).default(6),
    linemanCount: z.coerce.number().int().min(0).default(4),
    truckCount: z.coerce.number().int().min(0).default(3),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "End date must be on or after the start date",
    path: ["endDate"],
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

  const form = useForm<z.infer<typeof newQuoteSchema>>({
    resolver: zodResolver(newQuoteSchema),
    defaultValues: {
      customer: "",
      project: "",
      startDate: "",
      endDate: "",
      pricingPath: QuoteInputPricingPath.standard,
      crewSize: 6,
      linemanCount: 4,
      truckCount: 3,
    },
  });

  const startDate = form.watch("startDate");
  const endDate = form.watch("endDate");
  const weeks = derivedWeeks(startDate, endDate);

  async function onSubmit(values: z.infer<typeof newQuoteSchema>) {
    try {
      const result = await createQuote.mutateAsync({ data: values as QuoteInput });
      setLocation(`/quotes/${result.quote.id}`);
    } catch (error) {
      // Error handled by global query client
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
                <FormField
                  control={form.control}
                  name="customer"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Customer / Utility</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Pacific Gas & Electric" {...field} />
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
                  name="startDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Project Start Date</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} />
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
                        <Input type="date" {...field} />
                      </FormControl>
                      <FormDescription>
                        {weeks != null
                          ? `≈ ${weeks} ${weeks === 1 ? "week" : "weeks"} on project; pricing years are derived automatically.`
                          : "Weeks on project and pricing years are derived from these dates."}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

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
                      <FormDescription>Linemen for travel and weekly wage lines.</FormDescription>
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
                  name="pricingPath"
                  render={({ field }) => (
                    <FormItem className="col-span-1 md:col-span-2">
                      <FormLabel>Pricing Model</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select a pricing model" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={QuoteInputPricingPath.standard}>Standard Rate Schedule</SelectItem>
                          <SelectItem value={QuoteInputPricingPath.large_project}>Large Project / Built-up Cost</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        Standard uses pre-defined rate schedules. Large Project uses built-up costs from aircraft + margin.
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
