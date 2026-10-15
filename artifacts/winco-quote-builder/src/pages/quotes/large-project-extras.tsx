import type { LargeProjectExtras } from "@workspace/api-client-react";
import { useListRateSchedules } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";

export const emptyExtras: LargeProjectExtras = {
  scheduleId: null, linemen: 0, trailers: 0, trucks: 0,
  weeklyTruckMiles: 0, mobTruckMiles: 0, linemanTravelHours: 0,
  perDiemCrew: 0, weeklyPerDiemDays: 7, mobPerDiemDays: 0,
};

const fields = [
  ["linemen", "Extra schedule-priced linemen", true],
  ["trailers", "Extra trailers", true],
  ["trucks", "Extra trucks", true],
  ["weeklyTruckMiles", "Weekly onsite miles per extra truck", false],
  ["mobTruckMiles", "Round-trip mob/demob miles per extra truck", false],
  ["linemanTravelHours", "Mob/demob travel hours per extra lineman", false],
  ["perDiemCrew", "Extra people receiving per diem", true],
  ["weeklyPerDiemDays", "Per-diem days per week", false],
  ["mobPerDiemDays", "Mob/demob per-diem days", false],
] as const;

export function LargeProjectExtrasFields({ value, onChange }: {
  value: LargeProjectExtras; onChange: (value: LargeProjectExtras) => void;
}) {
  const { data: schedules = [] } = useListRateSchedules();
  const { user } = useAuth();
  const canEdit = user?.role === "Administrator" || user?.role === "Estimator";
  return (
    <fieldset disabled={!canEdit} className="rounded-md border border-amber-300 bg-amber-50/50 p-4 space-y-4" aria-label="Large project extras">
      <div>
        <h3 className="font-semibold">Extra resources beyond the all-in aircraft price</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Enter only additional billable resources, not total project counts. Aircraft pricing is unchanged.
          Extras use the selected schedule’s yearly sell rates with no additional aircraft margin.
          Do not enter people here who are already priced in the Crew tab.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="extras-schedule">Extra-resource rate schedule</Label>
        <Select disabled={!canEdit} value={value.scheduleId == null ? "none" : String(value.scheduleId)}
          onValueChange={v => onChange({ ...value, scheduleId: v === "none" ? null : Number(v) })}>
          <SelectTrigger id="extras-schedule"><SelectValue placeholder="Select a schedule" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No schedule selected</SelectItem>
            {schedules.filter(s => s.active || s.id === value.scheduleId).map(s =>
              <SelectItem key={s.id} value={String(s.id)} disabled={!s.active}>{s.name}{!s.active ? " (inactive)" : ""}</SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {fields.map(([key, label, integer]) => <div className="space-y-1.5" key={key}>
          <Label htmlFor={`extra-${key}`}>{label}</Label>
          <Input id={`extra-${key}`} type="number" min={0} step={integer ? 1 : "any"}
            max={key === "weeklyPerDiemDays" ? 7 : undefined} value={value[key]}
            onChange={e => onChange({ ...value, [key]: e.target.value === "" ? 0 : Number(e.target.value) })} />
        </div>)}
      </div>
      <p className="text-xs text-muted-foreground">
        Weekly mileage is a weekly total, not daily miles. Mobilization quantities are combined round-trip amounts per project year.
        Schedule-priced linemen use the schedule’s weekly convention; use the Crew builder for union-specific hours and rates.
        Save Pricing, then regenerate line items. Produce Documents again to update saved PDFs and Excel.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...emptyExtras })}>Clear extra resources</Button>
    </fieldset>
  );
}
