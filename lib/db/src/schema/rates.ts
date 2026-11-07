import { sql } from "drizzle-orm";
import {
  pgTable,
  serial,
  text,
  boolean,
  integer,
  doublePrecision,
  timestamp,
  date,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export interface OtConfig {
  mode: "daily" | "weekly40";
  dailyReg: number;
  otMult: number;
  dailyDT: number;
  dtMult: number;
  satMult: number;
  sunMult: number;
  holMult: number;
}

export const aircraftTable = pgTable("aircraft", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
});

export const rateSchedulesTable = pgTable("rate_schedules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  isDefault: boolean("is_default").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const rateScheduleItemsTable = pgTable("rate_schedule_items", {
  id: serial("id").primaryKey(),
  scheduleId: integer("schedule_id").notNull(),
  itemKey: text("item_key").notNull(),
  label: text("label").notNull(),
  section: text("section").notNull(),
  unit: text("unit").notNull(),
  minNote: text("min_note"),
  sortOrder: integer("sort_order").notNull().default(0),
  // Legacy human-readable derivation note (e.g. "lineman_dt = lineman_st x 2").
  // Kept for display/audit; the engine computes derived rows from the structured
  // fields below, never by parsing this string.
  derivedRule: text("derived_rule"),
  // Structured derivation. When `derivedFromKey` is null the row is ENTERED
  // (its per-year values are edited directly). When set, the row is DERIVED:
  // its value each year = baseValue <op> factor, where baseValue is the same
  // year's value of the sibling item whose itemKey === derivedFromKey, <op> is
  // derivedOp ("multiply" | "divide"), and factor is derivedFactor. This is the
  // single generic model that replaces the old hardcoded derive() cases.
  derivedFromKey: text("derived_from_key"),
  derivedOp: text("derived_op"),
  derivedFactor: doublePrecision("derived_factor"),
  // Optional per-item escalator (annual fraction, e.g. 0.05 = 5%). Used by the
  // schedule manager to auto-fill an ENTERED item's later years from its first
  // year. Null = no per-item escalator (years are filled manually).
  escalator: doublePrecision("escalator"),
});

export const rateScheduleValuesTable = pgTable("rate_schedule_values", {
  id: serial("id").primaryKey(),
  scheduleItemId: integer("schedule_item_id").notNull(),
  year: integer("year").notNull(),
  rate: doublePrecision("rate").notNull(),
});

export const pricingConfigTable = pgTable("pricing_config", {
  id: serial("id").primaryKey(),
  annualInflation: doublePrecision("annual_inflation").notNull().default(0.05),
  perDiemDirectbillThreshold: doublePrecision("per_diem_directbill_threshold")
    .notNull()
    .default(284),
  // Default weekly per-diem coverage applied by the standard line generator.
  // When `weeklyPerDiemEnabled` is false a quote carries no weekly per-diem
  // line; when true it bills `weeklyPerDiemDays` days/week (default 7, matching
  // the historical hardcoded value so existing quotes price identically).
  weeklyPerDiemEnabled: boolean("weekly_per_diem_enabled")
    .notNull()
    .default(true),
  weeklyPerDiemDays: integer("weekly_per_diem_days").notNull().default(7),
  effectiveDate: timestamp("effective_date").defaultNow(),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// A "rate set" is the unifying, user-selectable pricing source. It generalizes
// the two historical "rate worlds" (the Standard Rate Schedule and the Large
// Project escalator) into one catalog the admin manages and a quote selects:
//   - method "schedule": exact per-year lookup, delegated to the linked
//     rate_schedule (scheduleId). Missing year ⇒ explicit error, never a guess.
//   - method "escalator": base-year rate compounded forward by annualRate:
//     base * (1 + annualRate)^(year - baseYear). For Large Project the per-year
//     base values come from large_project_cost_basis; appliesMargin marks that
//     the resolved value is a COST and a per-quote margin tier is applied on top.
// pricingPath ties a set to which line generator runs ("standard" |
// "large_project"). seedKey identifies seeded sets for idempotent migration.
export const rateSetsTable = pgTable("rate_sets", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  method: text("method").notNull().default("schedule"),
  pricingPath: text("pricing_path").notNull().default("standard"),
  scheduleId: integer("schedule_id"),
  baseYear: integer("base_year"),
  annualRate: doublePrecision("annual_rate"),
  appliesMargin: boolean("applies_margin").notNull().default(false),
  active: boolean("active").notNull().default(true),
  isDefault: boolean("is_default").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  seedKey: text("seed_key"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  rateSetsSeedKeyUnique: uniqueIndex("rate_sets_seed_key_idx").on(t.seedKey),
}));

export const largeProjectCostBasisTable = pgTable("large_project_cost_basis", {
  id: serial("id").primaryKey(),
  aircraftId: integer("aircraft_id").notNull(),
  baseYear: integer("base_year").notNull().default(2024),
  hourlyCost: doublePrecision("hourly_cost").notNull(),
  weeklyCost: doublePrecision("weekly_cost").notNull(),
  source: text("source"),
  // Admin-only provenance for the cost basis: the date it reflects and a free
  // note. Both are internal — they are NEVER serialized onto customer-facing
  // line items, the PDF, or the Excel export.
  costBasisAsOf: date("cost_basis_as_of", { mode: "string" }),
  basisNote: text("basis_note"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: integer("updated_by"),
});

export const marginTiersTable = pgTable("margin_tiers", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  margin: doublePrecision("margin").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
});

export const localsTable = pgTable("locals", {
  id: serial("id").primaryKey(),
  localNumber: text("local_number").notNull(),
  name: text("name").notNull(),
  agreement: text("agreement"),
  region: text("region"),
  hourlyWage: doublePrecision("hourly_wage").notNull().default(0),
  // Toggle fringes ($/hr OR % of wages, per the `*Type` enum: "flat" | "pct").
  amfType: text("amf_type").notNull().default("flat"),
  amfAmount: doublePrecision("amf_amount").notNull().default(0),
  uhealthType: text("uhealth_type").notNull().default("flat"),
  uhealthAmount: doublePrecision("uhealth_amount").notNull().default(0),
  neapType: text("neap_type").notNull().default("pct"),
  neapAmount: doublePrecision("neap_amount").notNull().default(0),
  uosheType: text("uoshe_type").notNull().default("flat"),
  uosheAmount: doublePrecision("uoshe_amount").notNull().default(0),
  // Always dollars-per-hour fringes.
  hra: doublePrecision("hra").notNull().default(0),
  lineco: doublePrecision("lineco").notNull().default(0),
  ullmcc: doublePrecision("ullmcc").notNull().default(0),
  nlmcc: doublePrecision("nlmcc").notNull().default(0),
  // Always percent-of-wages fringes (stored as percentage numbers, e.g. 3 = 3%).
  uind: doublePrecision("uind").notNull().default(0),
  jatc: doublePrecision("jatc").notNull().default(0),
  nebf: doublePrecision("nebf").notNull().default(3),
  otConfig: jsonb("ot_config").$type<OtConfig>().notNull(),
  verified: boolean("verified").notNull().default(false),
  archived: boolean("archived").notNull().default(false),
  effectiveDate: timestamp("effective_date"),
  source: text("source"),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: integer("updated_by"),
});

export const localRateYearsTable = pgTable("local_rate_years", {
  id: serial("id").primaryKey(),
  localId: integer("local_id").notNull(),
  year: integer("year").notNull(),
  // Toggle fringes ($/hr OR % of wages, per the `*Type` enum: "flat" | "pct").
  amfType: text("amf_type").notNull().default("flat"),
  amfAmount: doublePrecision("amf_amount").notNull().default(0),
  uhealthType: text("uhealth_type").notNull().default("flat"),
  uhealthAmount: doublePrecision("uhealth_amount").notNull().default(0),
  neapType: text("neap_type").notNull().default("pct"),
  neapAmount: doublePrecision("neap_amount").notNull().default(0),
  uosheType: text("uoshe_type").notNull().default("flat"),
  uosheAmount: doublePrecision("uoshe_amount").notNull().default(0),
  // Always dollars-per-hour fringes.
  hra: doublePrecision("hra").notNull().default(0),
  lineco: doublePrecision("lineco").notNull().default(0),
  ullmcc: doublePrecision("ullmcc").notNull().default(0),
  nlmcc: doublePrecision("nlmcc").notNull().default(0),
  // Always percent-of-wages fringes (stored as percentage numbers, e.g. 3 = 3%).
  uind: doublePrecision("uind").notNull().default(0),
  jatc: doublePrecision("jatc").notNull().default(0),
  nebf: doublePrecision("nebf").notNull().default(3),
  otConfig: jsonb("ot_config").$type<OtConfig>().notNull(),
  verified: boolean("verified").notNull().default(false),
  effectiveDate: timestamp("effective_date"),
  source: text("source"),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: integer("updated_by"),
}, (t) => ({
  localDateUnique: uniqueIndex("local_rate_years_local_date_idx").on(
    t.localId,
    sql`(${t.effectiveDate}::date)`,
  ),
}));

export const localRoleWagesTable = pgTable("local_role_wages", {
  id: serial("id").primaryKey(),
  rateYearId: integer("rate_year_id").notNull(),
  classificationId: integer("classification_id").notNull(),
  hourlyWage: doublePrecision("hourly_wage").notNull().default(0),
});

export const burdenConfigTable = pgTable("burden_config", {
  id: serial("id").primaryKey(),
  ficaSs: doublePrecision("fica_ss").notNull().default(0.062),
  ficaSsWageBase: doublePrecision("fica_ss_wage_base").notNull().default(168600),
  ficaMed: doublePrecision("fica_med").notNull().default(0.0145),
  futaEffective: doublePrecision("futa_effective").notNull().default(0.006),
  sutaEffective: doublePrecision("suta_effective").notNull().default(0.02),
  wcRate: doublePrecision("wc_rate").notNull().default(0.08),
  wcBasis: text("wc_basis").notNull().default("straight_time"),
  glPct: doublePrecision("gl_pct").notNull().default(0),
  otherPct: doublePrecision("other_pct").notNull().default(0),
  effectiveDate: timestamp("effective_date").defaultNow(),
  updatedBy: integer("updated_by"),
});

export const classificationsTable = pgTable("classifications", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const signatoriesTable = pgTable("signatories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  title: text("title").notNull().default(""),
  entity: text("entity").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export type AircraftRow = typeof aircraftTable.$inferSelect;
export type RateScheduleRow = typeof rateSchedulesTable.$inferSelect;
export type RateScheduleItemRow = typeof rateScheduleItemsTable.$inferSelect;
export type RateScheduleValueRow = typeof rateScheduleValuesTable.$inferSelect;
export type PricingConfigRow = typeof pricingConfigTable.$inferSelect;
export type RateSetRow = typeof rateSetsTable.$inferSelect;
export type LargeProjectCostBasisRow =
  typeof largeProjectCostBasisTable.$inferSelect;
export type MarginTierRow = typeof marginTiersTable.$inferSelect;
export type LocalRow = typeof localsTable.$inferSelect;
export type LocalRateYearRow = typeof localRateYearsTable.$inferSelect;
export type LocalRoleWageRow = typeof localRoleWagesTable.$inferSelect;
export type BurdenConfigRow = typeof burdenConfigTable.$inferSelect;
export type ClassificationRow = typeof classificationsTable.$inferSelect;
export type SignatoryRow = typeof signatoriesTable.$inferSelect;
