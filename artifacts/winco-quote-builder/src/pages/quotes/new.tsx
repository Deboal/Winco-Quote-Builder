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

const newQuoteSchema = z.object({
  customer: z.string().min(1, "Customer name is required"),
  project: z.string().min(1, "Project name is required"),
  startYear: z.coerce.number().min(2000).max(2100),
  numYears: z.coerce.number().min(1).max(10),
  pricingPath: z.nativeEnum(QuoteInputPricingPath),
});

export default function NewQuote() {
  const [_, setLocation] = useLocation();
  const createQuote = useCreateQuote();

  const form = useForm<z.infer<typeof newQuoteSchema>>({
    resolver: zodResolver(newQuoteSchema),
    defaultValues: {
      customer: "",
      project: "",
      startYear: new Date().getFullYear(),
      numYears: 1,
      pricingPath: QuoteInputPricingPath.standard,
    },
  });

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
                  name="startYear"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Start Year</FormLabel>
                      <FormControl>
                        <Input type="number" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="numYears"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Duration (Years)</FormLabel>
                      <FormControl>
                        <Input type="number" min="1" max="10" {...field} />
                      </FormControl>
                      <FormDescription>How many years to forecast pricing for.</FormDescription>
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
