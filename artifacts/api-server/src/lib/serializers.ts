import type {
  UserRow,
  AircraftRow,
  RateScheduleRow,
  RateScheduleItemRow,
  RateScheduleValueRow,
  PricingConfigRow,
  RateSetRow,
  LargeProjectCostBasisRow,
  MarginTierRow,
  LocalRow,
  LocalRateYearRow,
  LocalRoleWageRow,
  BurdenConfigRow,
  ClassificationRow,
  SignatoryRow,
  QuoteRow,
  QuoteLineItemRow,
  QuoteAircraftRow,
  QuoteLinemanDetailRow,
  QuoteDocumentRow,
  AuditLogRow,
} from "@workspace/db";

const iso = (d: Date | null | undefined): string | null =>
  d ? new Date(d).toISOString() : null;

export const mapUser = (r: UserRow) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  active: r.active,
  mustChangePassword: r.mustChangePassword,
  createdAt: iso(r.createdAt),
});

export const mapAircraft = (r: AircraftRow) => ({
  id: r.id,
  name: r.name,
  active: r.active,
});

export const mapSignatory = (r: SignatoryRow) => ({
  id: r.id,
  name: r.name,
  title: r.title,
  entity: r.entity,
  sortOrder: r.sortOrder,
  active: r.active,
});

export const mapRateSchedule = (r: RateScheduleRow) => ({
  id: r.id,
  name: r.name,
  description: r.description ?? null,
  isDefault: r.isDefault,
  active: r.active,
  createdAt: iso(r.createdAt),
});

export const mapRateValue = (r: RateScheduleValueRow) => ({
  id: r.id,
  scheduleItemId: r.scheduleItemId,
  year: r.year,
  rate: r.rate,
});

export const mapRateItem = (
  r: RateScheduleItemRow,
  values: RateScheduleValueRow[],
) => ({
  id: r.id,
  scheduleId: r.scheduleId,
  itemKey: r.itemKey,
  label: r.label,
  section: r.section,
  unit: r.unit,
  minNote: r.minNote ?? null,
  sortOrder: r.sortOrder,
  derivedRule: r.derivedRule ?? null,
  derivedFromKey: r.derivedFromKey ?? null,
  derivedOp: r.derivedOp ?? null,
  derivedFactor: r.derivedFactor ?? null,
  escalator: r.escalator ?? null,
  values: values.map(mapRateValue),
});

export const mapRateScheduleDetail = (
  schedule: RateScheduleRow,
  items: RateScheduleItemRow[],
  valuesByItem: Map<number, RateScheduleValueRow[]>,
) => {
  const yearSet = new Set<number>();
  for (const vals of valuesByItem.values()) {
    for (const v of vals) yearSet.add(v.year);
  }
  return {
    id: schedule.id,
    name: schedule.name,
    description: schedule.description ?? null,
    isDefault: schedule.isDefault,
    active: schedule.active,
    years: [...yearSet].sort((a, b) => a - b),
    items: items.map((it) => mapRateItem(it, valuesByItem.get(it.id) ?? [])),
  };
};

export const mapPricingConfig = (r: PricingConfigRow) => ({
  id: r.id,
  annualInflation: r.annualInflation,
  perDiemDirectbillThreshold: r.perDiemDirectbillThreshold,
  weeklyPerDiemEnabled: r.weeklyPerDiemEnabled,
  weeklyPerDiemDays: r.weeklyPerDiemDays,
  effectiveDate: iso(r.effectiveDate),
});

export const mapRateSet = (r: RateSetRow) => ({
  id: r.id,
  name: r.name,
  description: r.description ?? null,
  method: r.method,
  pricingPath: r.pricingPath,
  scheduleId: r.scheduleId ?? null,
  baseYear: r.baseYear ?? null,
  annualRate: r.annualRate ?? null,
  appliesMargin: r.appliesMargin,
  active: r.active,
  isDefault: r.isDefault,
  sortOrder: r.sortOrder,
  seedKey: r.seedKey ?? null,
  updatedAt: iso(r.updatedAt),
});

export const mapCostBasis = (r: LargeProjectCostBasisRow, aircraftName: string) => ({
  id: r.id,
  aircraftId: r.aircraftId,
  aircraftName,
  baseYear: r.baseYear,
  hourlyCost: r.hourlyCost,
  weeklyCost: r.weeklyCost,
  source: r.source ?? null,
  costBasisAsOf: r.costBasisAsOf ?? null,
  basisNote: r.basisNote ?? null,
});

export const mapMarginTier = (r: MarginTierRow) => ({
  id: r.id,
  label: r.label,
  margin: r.margin,
  isDefault: r.isDefault,
});

export const mapLocal = (
  r: LocalRow,
  summary?: { latestRateYear: number | null; latestJourneymanWage: number | null },
) => ({
  id: r.id,
  localNumber: r.localNumber,
  name: r.name,
  agreement: r.agreement ?? null,
  region: r.region ?? null,
  hourlyWage: r.hourlyWage,
  amfType: r.amfType,
  amfAmount: r.amfAmount,
  uhealthType: r.uhealthType,
  uhealthAmount: r.uhealthAmount,
  neapType: r.neapType,
  neapAmount: r.neapAmount,
  uosheType: r.uosheType,
  uosheAmount: r.uosheAmount,
  hra: r.hra,
  lineco: r.lineco,
  ullmcc: r.ullmcc,
  nlmcc: r.nlmcc,
  uind: r.uind,
  jatc: r.jatc,
  nebf: r.nebf,
  otConfig: r.otConfig,
  verified: r.verified,
  archived: r.archived,
  effectiveDate: iso(r.effectiveDate),
  source: r.source ?? null,
  notes: r.notes ?? null,
  latestRateYear: summary?.latestRateYear ?? null,
  latestJourneymanWage: summary?.latestJourneymanWage ?? null,
});

export const mapLocalRateYear = (
  r: LocalRateYearRow,
  roleWages: LocalRoleWageRow[],
) => ({
  id: r.id,
  localId: r.localId,
  year: r.year,
  amfType: r.amfType,
  amfAmount: r.amfAmount,
  uhealthType: r.uhealthType,
  uhealthAmount: r.uhealthAmount,
  neapType: r.neapType,
  neapAmount: r.neapAmount,
  uosheType: r.uosheType,
  uosheAmount: r.uosheAmount,
  hra: r.hra,
  lineco: r.lineco,
  ullmcc: r.ullmcc,
  nlmcc: r.nlmcc,
  uind: r.uind,
  jatc: r.jatc,
  nebf: r.nebf,
  otConfig: r.otConfig,
  verified: r.verified,
  effectiveDate: iso(r.effectiveDate),
  source: r.source ?? null,
  notes: r.notes ?? null,
  roleWages: roleWages.map((w) => ({
    classificationId: w.classificationId,
    hourlyWage: w.hourlyWage,
  })),
});

export const mapBurden = (r: BurdenConfigRow) => ({
  id: r.id,
  ficaSs: r.ficaSs,
  ficaSsWageBase: r.ficaSsWageBase,
  ficaMed: r.ficaMed,
  futaEffective: r.futaEffective,
  sutaEffective: r.sutaEffective,
  wcRate: r.wcRate,
  wcBasis: r.wcBasis,
  glPct: r.glPct,
  otherPct: r.otherPct,
  effectiveDate: iso(r.effectiveDate),
});

export const mapClassification = (r: ClassificationRow) => ({
  id: r.id,
  label: r.label,
  sortOrder: r.sortOrder,
  active: r.active,
});

export const mapQuote = (r: QuoteRow) => ({
  id: r.id,
  quoteNumber: r.quoteNumber,
  customer: r.customer,
  contactName: r.contactName ?? null,
  contactEmail: r.contactEmail ?? null,
  contactPhone: r.contactPhone ?? null,
  customerLogoPath: r.customerLogoPath ?? null,
  project: r.project,
  owner: r.owner ?? null,
  aircraftRequested: r.aircraftRequested ?? null,
  dateRange: r.dateRange ?? null,
  duration: r.duration ?? null,
  workProcedure: r.workProcedure ?? null,
  issuedBy: r.issuedBy ?? null,
  wincoContactEmail: r.wincoContactEmail ?? null,
  wincoContactPhone: r.wincoContactPhone ?? null,
  dateIssued: r.dateIssued ?? null,
  startDate: r.startDate ?? null,
  endDate: r.endDate ?? null,
  startYear: r.startYear,
  numYears: r.numYears,
  pricingPath: r.pricingPath,
  euWeeklyRate: r.euWeeklyRate ?? null,
  euHourlyRate: r.euHourlyRate ?? null,
  quoteType: r.quoteType,
  rateSetId: r.rateSetId ?? null,
  rateScheduleId: r.rateScheduleId ?? null,
  marginTierId: r.marginTierId ?? null,
  weeksOnProject: r.weeksOnProject ?? null,
  crewSize: r.crewSize,
  linemanCount: r.linemanCount,
  truckCount: r.truckCount,
  mobTruckMiles: r.mobTruckMiles ?? null,
  mobPerDiemDays: r.mobPerDiemDays ?? null,
  mobLinemanHours: r.mobLinemanHours ?? null,
  daysPerWeek: r.daysPerWeek,
  useDailyRate: r.useDailyRate,
  dailyQuote: r.dailyQuote,
  billableDays: r.billableDays,
  trailerCount: r.trailerCount,
  largeProjectExtras: r.largeProjectExtras ?? undefined,
  pageBreaks: r.pageBreaks ?? [],
  hoursPerDay: r.hoursPerDay ?? null,
  showProjectTotal: r.showProjectTotal,
  excludeAircraft: r.excludeAircraft,
  status: r.status,
  rateVersionNote: r.rateVersionNote ?? null,
  signatoryName: r.signatoryName ?? null,
  signatoryTitle: r.signatoryTitle ?? null,
  signatoryEntity: r.signatoryEntity ?? null,
  signatoryLabel: r.signatoryLabel ?? null,
  signatory2Name: r.signatory2Name ?? null,
  signatory2Title: r.signatory2Title ?? null,
  signatory2Entity: r.signatory2Entity ?? null,
  signatory2Label: r.signatory2Label ?? null,
  updatedAt: iso(r.updatedAt),
  lineItemsGeneratedAt: r.lineItemsGeneratedAt ? iso(r.lineItemsGeneratedAt) : null,
  pricingInputsUpdatedAt: r.pricingInputsUpdatedAt
    ? iso(r.pricingInputsUpdatedAt)
    : null,
  // The preview is "behind" when line items were never generated, or when a
  // pricing-relevant input changed after the last generation.
  previewStale:
    r.lineItemsGeneratedAt == null ||
    (r.pricingInputsUpdatedAt != null &&
      r.pricingInputsUpdatedAt.getTime() > r.lineItemsGeneratedAt.getTime()),
});

export const mapLineItem = (r: QuoteLineItemRow) => ({
  id: r.id,
  quoteId: r.quoteId,
  year: r.year,
  section: r.section,
  label: r.label,
  timeDistance: r.timeDistance,
  units: r.units,
  rate: r.rate,
  extension: r.extension,
  sourceNote: r.sourceNote ?? null,
  sortOrder: r.sortOrder,
  isCustom: r.isCustom,
  weeksApplied: r.weeksApplied,
  weeks: r.weeks,
  unit: r.unit ?? null,
  noun: r.noun ?? null,
});

export const mapQuoteAircraft = (r: QuoteAircraftRow) => ({
  id: r.id,
  quoteId: r.quoteId,
  aircraftId: r.aircraftId ?? null,
  aircraftName: r.aircraftName,
  weeksOnProject: r.weeksOnProject,
  avgHoursPerWeek: r.avgHoursPerWeek,
  dailyFlightHours: r.dailyFlightHours,
  dailyMobHours: r.dailyMobHours,
  dailyDemobHours: r.dailyDemobHours,
  sortOrder: r.sortOrder,
});

export const mapLinemanDetail = (
  r: QuoteLinemanDetailRow,
  localName: string | null,
  classificationLabel: string | null,
) => ({
  id: r.id,
  quoteId: r.quoteId,
  localId: r.localId,
  localName,
  classificationId: r.classificationId,
  classificationLabel,
  qty: r.qty,
  costPerHr: r.costPerHr,
  sellPerHr: r.sellPerHr,
  weeklyCost: r.weeklyCost,
  weeklySell: r.weeklySell,
  realizedMargin: r.realizedMargin,
  scheduleSnapshot: r.scheduleSnapshot ?? null,
});

export const mapDocument = (r: QuoteDocumentRow) => ({
  id: r.id,
  quoteId: r.quoteId,
  type: r.type,
  filePath: r.filePath,
  downloadUrl: `/api/documents/${r.id}/download`,
  generatedAt: iso(r.generatedAt),
});

export const mapAuditLog = (r: AuditLogRow) => ({
  id: r.id,
  timestamp: iso(r.timestamp),
  userId: r.userId ?? null,
  userName: r.userName ?? null,
  action: r.action,
  tableName: r.tableName,
  recordId: r.recordId ?? null,
  fieldName: r.fieldName ?? null,
  previousValue: r.previousValue ?? null,
  newValue: r.newValue ?? null,
});
