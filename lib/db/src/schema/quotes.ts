import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  timestamp,
  boolean,
  jsonb,
} from "drizzle-orm/pg-core";

export interface LargeProjectExtras {
  scheduleId: number | null;
  linemen: number;
  trailers: number;
  trucks: number;
  weeklyTruckMiles: number;
  mobTruckMiles: number;
  linemanTravelHours: number;
  perDiemCrew: number;
  weeklyPerDiemDays: number;
  mobPerDiemDays: number;
}

export const quotesTable = pgTable("quotes", {
  id: serial("id").primaryKey(),
  quoteNumber: text("quote_number").notNull(),
  customer: text("customer").notNull(),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  customerLogoPath: text("customer_logo_path"),
  project: text("project").notNull(),
  owner: text("owner"),
  aircraftRequested: text("aircraft_requested"),
  dateRange: text("date_range"),
  duration: text("duration"),
  workProcedure: text("work_procedure"),
  issuedBy: text("issued_by"),
  wincoContactEmail: text("winco_contact_email"),
  wincoContactPhone: text("winco_contact_phone"),
  dateIssued: text("date_issued"),
  startDate: text("start_date"),
  endDate: text("end_date"),
  startYear: integer("start_year").notNull(),
  numYears: integer("num_years").notNull().default(1),
  pricingPath: text("pricing_path").notNull().default("standard"),
  // Exclusive-use pricing: optional per-quote overrides for the two aircraft
  // rates. Null = default from the Large Project pricing basis (aircraft +
  // margin tier) at generation time.
  euWeeklyRate: doublePrecision("eu_weekly_rate"),
  euHourlyRate: doublePrecision("eu_hourly_rate"),
  rateSetId: integer("rate_set_id"),
  rateScheduleId: integer("rate_schedule_id"),
  marginTierId: integer("margin_tier_id"),
  weeksOnProject: doublePrecision("weeks_on_project"),
  quoteType: text("quote_type").notNull().default("project_total"),
  showProjectTotal: boolean("show_project_total").notNull().default(true),
  // Lineman-only quotes carry no aircraft: no default is seeded on create and
  // no aircraft line items are generated (ground support + lineman only).
  excludeAircraft: boolean("exclude_aircraft").notNull().default(false),
  status: text("status").notNull().default("draft"),
  rateVersionNote: text("rate_version_note"),
  estimateDetails: jsonb("estimate_details").$type<string[]>(),
  termsThreshold: doublePrecision("terms_threshold"),
  termsOverride: jsonb("terms_override").$type<string[]>(),
  pageBreaks: jsonb("page_breaks").$type<string[]>(),
  // Signature block 1 (default role: Project Manager). The *Label is the
  // editable role heading shown above the block in the PDF/Excel.
  signatoryName: text("signatory_name"),
  signatoryTitle: text("signatory_title"),
  signatoryEntity: text("signatory_entity"),
  signatoryLabel: text("signatory_label"),
  // Signature block 2 (default role: President).
  signatory2Name: text("signatory2_name"),
  signatory2Title: text("signatory2_title"),
  signatory2Entity: text("signatory2_entity"),
  signatory2Label: text("signatory2_label"),
  crewSize: integer("crew_size").notNull().default(6),
  linemanCount: integer("lineman_count").notNull().default(4),
  truckCount: integer("truck_count").notNull().default(3),
  mobTruckMiles: integer("mob_truck_miles"),
  mobPerDiemDays: integer("mob_per_diem_days"),
  mobLinemanHours: integer("mob_lineman_hours"),
  // Days worked per week. Drives day-priced lines (e.g. onsite truck mileage and
  // daily-rate jobs) ONLY. Per Diem day count is independent and stays at 7.
  daysPerWeek: integer("days_per_week").notNull().default(6),
  // When true, aircraft are billed at a per-day rate (computeDailyRate) for
  // short jobs instead of the weekly + flight-hour lines. Standard path only.
  useDailyRate: boolean("use_daily_rate").notNull().default(false),
  dailyQuote: boolean("daily_quote").notNull().default(false),
  billableDays: doublePrecision("billable_days").notNull().default(1),
  trailerCount: integer("trailer_count").notNull().default(1),
  largeProjectExtras: jsonb("large_project_extras").$type<LargeProjectExtras>(),
  // Hours worked per on-site day. Display-only: combines with daysPerWeek to
  // render the "Assumes N-Ms" weekly-rate schedule label (e.g. 7-12s) when no
  // lineman schedule snapshot is present. Does not affect pricing.
  hoursPerDay: integer("hours_per_day"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  lineItemsGeneratedAt: timestamp("line_items_generated_at"),
  pricingInputsUpdatedAt: timestamp("pricing_inputs_updated_at"),
});

export const quoteLineItemsTable = pgTable("quote_line_items", {
  id: serial("id").primaryKey(),
  quoteId: integer("quote_id").notNull(),
  year: integer("year").notNull(),
  section: text("section").notNull(),
  label: text("label").notNull(),
  timeDistance: doublePrecision("time_distance").notNull().default(1),
  units: doublePrecision("units").notNull().default(1),
  rate: doublePrecision("rate").notNull().default(0),
  extension: doublePrecision("extension").notNull().default(0),
  sourceNote: text("source_note"),
  sortOrder: integer("sort_order").notNull().default(0),
  isCustom: boolean("is_custom").notNull().default(false),
  weeksApplied: boolean("weeks_applied").notNull().default(false),
  weeks: doublePrecision("weeks").notNull().default(1),
  unit: text("unit"),
  noun: text("noun"),
});

export const quoteAircraftTable = pgTable("quote_aircraft", {
  id: serial("id").primaryKey(),
  quoteId: integer("quote_id").notNull(),
  aircraftId: integer("aircraft_id"),
  aircraftName: text("aircraft_name").notNull(),
  weeksOnProject: doublePrecision("weeks_on_project").notNull().default(1),
  avgHoursPerWeek: doublePrecision("avg_hours_per_week").notNull().default(18),
  dailyFlightHours: doublePrecision("daily_flight_hours").notNull().default(0),
  dailyMobHours: doublePrecision("daily_mob_hours").notNull().default(0),
  dailyDemobHours: doublePrecision("daily_demob_hours").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const quoteLinemanDetailTable = pgTable("quote_lineman_detail", {
  id: serial("id").primaryKey(),
  quoteId: integer("quote_id").notNull(),
  localId: integer("local_id").notNull(),
  classificationId: integer("classification_id").notNull(),
  qty: integer("qty").notNull().default(1),
  hoursByDaytype: jsonb("hours_by_daytype"),
  otConfigSnapshot: jsonb("ot_config_snapshot"),
  fringeSnapshot: jsonb("fringe_snapshot"),
  scheduleSnapshot: jsonb("schedule_snapshot").$type<{
    workweekStart?: string;
    periods?: unknown[];
    wdHrs: number;
    wdDays: number;
    satHrs: number;
    sunHrs: number;
    holHrs: number;
    weeks: number;
    /** Per-quote YoY lineman sell escalation in percent (8 = 8%). Absent on older saves. */
    linemanEscalationPct?: number;
    splitMode?: "consecutive" | "quote-years";
    yearAnchors?: { year: number; weeks: number; workweekStart: string }[];
  }>(),
  costPerHr: doublePrecision("cost_per_hr").notNull().default(0),
  sellPerHr: doublePrecision("sell_per_hr").notNull().default(0),
  weeklyCost: doublePrecision("weekly_cost").notNull().default(0),
  weeklySell: doublePrecision("weekly_sell").notNull().default(0),
  realizedMargin: doublePrecision("realized_margin").notNull().default(0),
});

export const quoteDocumentsTable = pgTable("quote_documents", {
  id: serial("id").primaryKey(),
  quoteId: integer("quote_id").notNull(),
  type: text("type").notNull(),
  filePath: text("file_path").notNull(),
  generatedAt: timestamp("generated_at").notNull().defaultNow(),
  generatedBy: integer("generated_by"),
  sourceFingerprint: text("source_fingerprint"),
});

export type QuoteRow = typeof quotesTable.$inferSelect;
export type QuoteLineItemRow = typeof quoteLineItemsTable.$inferSelect;
export type QuoteAircraftRow = typeof quoteAircraftTable.$inferSelect;
export type QuoteLinemanDetailRow = typeof quoteLinemanDetailTable.$inferSelect;
export type QuoteDocumentRow = typeof quoteDocumentsTable.$inferSelect;
