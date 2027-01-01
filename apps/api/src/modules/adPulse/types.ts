import type { SavedPaymentReport } from './payments/paymentTypes';
import type { CoverageMetric } from './reportMetricPolicy';
import type {
  NotificationChannelType,
  PlatformConnectionStatus,
  ReportComparisonMode,
  ReportPeriod,
} from '../../generated/prisma/client';

export type AudienceGrowthMetricKind = 'exact' | 'proxy';
export type AudienceGrowthMetricFamily = 'followers' | 'pageLikes' | 'messagingConversations' | 'engagedUsers' | 'engagement';

export interface AudienceGrowthMetricSummary {
  kind: AudienceGrowthMetricKind;
  family: AudienceGrowthMetricFamily;
  resultSingular: string;
  resultPlural: string;
  costMetricLabel: string;
  sourceSummary: string;
  explanation: string;
  selectedEventLabels: string[];
  count: number;
  costPerResult: number | null;
}

export type AdPlatformSlug = 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit';
export type AdPlatformDb = 'META' | 'GOOGLE' | 'TIKTOK' | 'LINKEDIN' | 'REDDIT';
export type DeliveryChannelSlug = 'email' | 'telegram' | 'slack';
export type OperatorMinimumSeverity = 'critical' | 'high' | 'medium' | 'low';
export type ComparisonModeSlug = 'none' | 'previousPeriod' | 'previousDay';
export type DeliveryCadenceSlug = 'daily' | 'weekly';
export type DeliveryCadenceDb = 'DAILY' | 'WEEKLY';
export type ReportPeriodSlug = 'yesterday' | 'last3Days' | 'last7Days';

export interface DateRange {
  start: string;
  end: string;
}

export interface CampaignReportRow {
  partialMetrics?: CoverageMetric[];
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
  objective?: string | null;
  campaignType?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  budgetAmount?: number | null;
  budgetType?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  attributionWindow?: string | null;
  landingPageUrl?: string | null;
  finalUrl?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  conversionRate?: number | null;
  cpa: number | null;
  instagramFollows: number | null;
  costPerInstagramFollow: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  /** Gross campaign-attributed revenue on the conversion day. Null means attribution is unavailable. */
  revenue: number | null;
  roas: number | null;
  /** Conversion value the ad platform reported. Never mixed into revenue or ROAS. */
  providerConversionValue?: number | null;
  rawPayload?: Record<string, unknown> | null;
  dataQualityFlags?: string[];
  deltas: {
    spend?: number;
    revenue?: number;
    ctr?: number | null;
    cpc?: number | null;
    cpm?: number | null;
    cpa?: number;
    roas?: number;
    impressions?: number;
    clicks?: number;
    conversions?: number;
    instagramFollows?: number;
    costPerInstagramFollow?: number;
    instagramProfileVisits?: number;
    costPerInstagramProfileVisit?: number;
  };
}

export type CampaignMetadataFields = Pick<CampaignReportRow,
  | 'objective'
  | 'campaignType'
  | 'optimizationGoal'
  | 'bidStrategy'
  | 'budgetAmount'
  | 'budgetType'
  | 'dailyBudgetMinor'
  | 'lifetimeBudgetMinor'
  | 'attributionWindow'
  | 'landingPageUrl'
  | 'finalUrl'
  | 'utmSource'
  | 'utmMedium'
  | 'utmCampaign'
  | 'utmContent'
  | 'utmTerm'
  | 'startDate'
  | 'endDate'
>;

export type MetricEntityLevelSlug = 'campaign' | 'subcampaign';

export interface PerformanceMetricRow {
  partialMetrics?: CoverageMetric[];
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  entityLevel: MetricEntityLevelSlug;
  entityId: string;
  entityName: string;
  entityType?: string | null;
  adSetId?: string | null;
  adSetName?: string | null;
  campaignId: string;
  campaignName: string;
  status: string;
  objective?: string | null;
  campaignType?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  budgetAmount?: number | null;
  budgetType?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  attributionWindow?: string | null;
  landingPageUrl?: string | null;
  finalUrl?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  cpa: number | null;
  instagramFollows: number | null;
  costPerInstagramFollow: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  revenue: number | null;
  roas: number | null;
  providerConversionValue?: number | null;
  dataQualityFlags?: string[];
}

export interface ProviderConnectionContext {
  userId: string;
  platform: AdPlatformSlug;
  connectionId: string;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  metadata: Record<string, unknown> | null;
  externalUserId?: string | null;
}

export interface ProviderConnectInput {
  code: string;
  redirectUri: string;
}

export interface ProviderConnectResult {
  externalUserId?: string;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  metadata: Record<string, unknown> | null;
  mode: 'live';
}

export interface ProviderRefreshResult {
  /** Set only when the connection did not know it before. */
  externalUserId?: string;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  metadata: Record<string, unknown> | null;
}

export interface ProviderAdAccount {
  accountId: string;
  accountName: string;
  currency?: string | null;
  timezone?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface CampaignReportTimelinePoint {
  date: string;
  rows: CampaignReportRow[];
}

export interface CampaignReportHourlyPoint {
  date: string;
  dayOfWeek: number;
  hour: number;
  rows: CampaignReportRow[];
}

export type ConversionBreakdownAvailability = 'available' | 'partial' | 'unavailable';
export type ConversionBreakdownRowAvailability = 'full' | 'partial';
export type ConversionQualityTier = 'purchase' | 'paid_subscription' | 'trial' | 'lead' | 'signup' | 'audience_join' | 'profile_visit' | 'engagement' | 'traffic_click' | 'unknown';
export type ConversionStrength = 'hard' | 'medium' | 'soft' | 'diagnostic';

export interface ConversionBreakdownRow {
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  entityLevel?: 'campaign' | 'adset' | 'ad';
  entityId?: string | null;
  entityName?: string | null;
  adSetId?: string | null;
  adSetName?: string | null;
  status: string;
  conversionKey: string;
  conversionLabel: string;
  sourceLabel: string | null;
  count: number;
  value: number | null;
  attributedCostPerConversion?: number | null;
  conversionQualityTier?: ConversionQualityTier;
  conversionStrength?: ConversionStrength;
  availability: ConversionBreakdownRowAvailability;
  metadata?: Record<string, unknown> | null;
  dataQualityFlags?: string[];
}

export interface ConversionBreakdownSummary {
  retrievalCompleteness?: ProviderCompleteness;
  totalConversions: number | null;
  totalConversionValue: number | null;
  audienceGrowthMetric?: AudienceGrowthMetricSummary | null;
  breakdownAvailability: ConversionBreakdownAvailability;
  breakdownNotes: string[];
  unsupportedPlatforms: AdPlatformSlug[];
  partialPlatforms: AdPlatformSlug[];
  rows: ConversionBreakdownRow[];
}

// An empty collection is authoritative only after complete retrieval.
export type ProviderCompleteness = 'complete' | 'partial' | 'failed';

export interface ProviderConversionBreakdownResult {
  /** Retrieval coverage. Availability can describe provider feature limits even when retrieval completes. */
  completeness?: Exclude<ProviderCompleteness, 'failed'>;
  availability: Exclude<ConversionBreakdownAvailability, 'unavailable'>;
  notes?: string[];
  rows: ConversionBreakdownRow[];
}

export interface PerformanceMetricTimelinePoint {
  date: string;
  rows: PerformanceMetricRow[];
}

export interface AdsProvider {
  connect(input: ProviderConnectInput): Promise<ProviderConnectResult>;
  refreshToken(connection: ProviderConnectionContext): Promise<ProviderRefreshResult>;
  /** Resolve only after validating the full listing. An empty array confirms no accessible accounts. */
  listAdAccounts(connection: ProviderConnectionContext): Promise<ProviderAdAccount[]>;
  fetchConversionBreakdown?(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<ProviderConversionBreakdownResult>;
  fetchPerformanceRows?(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricRow[]>;
  /** The same rows as one fetchPerformanceRows call per day, read with one ranged report. */
  fetchPerformanceRowsTimeline?(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricTimelinePoint[]>;
  fetchCampaignInsights(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportRow[]>;
  fetchCampaignInsightsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportTimelinePoint[]>;
  fetchCampaignInsightsHourly?(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportHourlyPoint[]>;
  fetchCampaignInsightsWithComparison(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
    comparisonRange: DateRange,
  ): Promise<CampaignReportRow[]>;
}

export interface ReportSummary {
  partialMetrics?: CoverageMetric[];
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm?: number | null;
  conversions: number | null;
  conversionRate: number | null;
  cpa: number | null;
  instagramFollows: number | null;
  costPerInstagramFollow: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  newAudience?: number | null;
  costPerNewAudience?: number | null;
  audienceLoss?: number | null;
  audienceLeakRate?: number | null;
  audienceRevenue?: number | null;
  audiencePaybackRatio?: number | null;
  revenue: number | null;
  roas: number | null;
  providerConversionValue?: number | null;
}

export interface CampaignIssue {
  type: 'bestRoas' | 'worstRoas' | 'highSpendZeroConversions';
  label: string;
  campaignId: string;
  /** Campaign IDs repeat across accounts. Runs saved before attribution v2 have no account here. */
  accountId?: string;
  platform?: AdPlatformSlug;
}

export interface ReportDataWarningAccount {
  accountId: string;
  accountName: string;
  platform: AdPlatformSlug;
  reason: 'reconnect_required' | 'provider_unavailable' | 'missing_currency' | 'missing_timezone' | 'unknown_provider_status' | 'different_calendar' | 'incomplete_retrieval' | 'account_unavailable';
}

export interface ReportDataWarning {
  code: 'partial_live_data' | 'scope_unavailable' | 'comparison_unavailable' | 'missing_fx_rate' | 'provisional_fx_rate' | 'incomplete_provider_data' | 'operational_anomaly' | 'provider_calendar' | 'attribution_incomplete';
  message: string;
  affectedAccounts: ReportDataWarningAccount[];
  /** Set when only sales are affected and ad spend is whole. */
  affects?: 'revenue';
}

export type ReportingFinality = 'open' | 'settled';

/** complete: everything requested was read. partial: some of it. unavailable: none of it. unknown: not recorded. */
export type ReportingCompleteness = 'complete' | 'partial' | 'unavailable' | 'unknown';

/** synthetic: demo data that no provider reported. */
export type ReportingDataSource = 'live_provider' | 'saved_report_runs' | 'synthetic';

export type ReportRunKindSlug = 'preview' | 'daily_snapshot' | 'manual_delivery' | 'scheduled_delivery';

export interface ReportingProvenance {
  workspaceId: string;
  /** Accounts the report was asked for and could name. */
  accountScopeKeys: string[];
  accountIds?: string[];
  statusFilter?: string;
  attributionModel?: string;
  attributionModelVersion?: string;
  /** Version of the money and metric rules in docs/financial-reporting-contract.md. */
  financialDefinitions?: string;
  kind?: 'live' | ReportRunKindSlug;
  source?: ReportingDataSource;
  /** Accounts in the scope that returned no data. */
  unavailableAccountScopeKeys?: string[];
  range: DateRange;
  currency: string | null;
  timezone: string;
  /** When the source was read. */
  generatedAt: string;
  completeness: ReportingCompleteness;
  /**
   * open: providers, late sales or exchange rates can still change the figures. settled: the period was read after the
   * last scheduled refresh, with final rates. This is separate from completeness. Absent in older runs.
   */
  finality?: ReportingFinality;
  /** Insights only: the oldest reading among the days shown. */
  sourceCheckedAt?: string;
  warnings: string[];
}

export interface ReportBriefMetadata {
  cash?: SavedPaymentReport;
  reportRunId?: string;
  provenance: ReportingProvenance;
  warnings: ReportDataWarning[];
}

/** Reconciles campaign rows with the conversions credited in the same period. See docs/financial-reporting-contract.md. */
export interface AttributedRevenueReconciliation {
  status: 'available' | 'unavailable';
  dateBasis: 'conversion_day';
  attributionModel: string;
  /** Absent in runs saved with v1. */
  attributionModelVersion?: string;
  /** Converted revenue assigned to campaigns. */
  assigned: number | null;
  /** True when assigned revenue is a subtotal due to missing exchange rates. */
  assignedIncomplete?: boolean;
  /** Credited revenue with no campaign row. Null when a filter makes its owner unknowable. */
  unassigned: number | null;
  /** assigned + unassigned. Null whenever unassigned is null. */
  total: number | null;
  unassignedByReason: UnassignedRevenueByReason | null;
}

export interface UnassignedRevenueByReason {
  /** Direct sales and touches without an ad campaign. */
  noCampaign: number;
  /** The credited campaign has no row anywhere in the period. */
  campaignNotInReport: number;
  /** The campaign ID exists in more than one account of the workspace, and the touch does not name one. */
  ambiguousCampaign: number;
  /** Payments without a result from the current attribution version. Absent in runs saved with v1. */
  notAttributed?: number;
}

export interface GeneratedReport {
  cash?: SavedPaymentReport;
  provenance?: ReportingProvenance;
  attribution?: AttributedRevenueReconciliation;
  brief?: ReportBriefMetadata;
  timezone?: string;
  rows: CampaignReportRow[];
  summary: ReportSummary;
  currency?: string | null;
  conversionBreakdown?: ConversionBreakdownSummary;
  topCampaigns: CampaignReportRow[];
  issues: CampaignIssue[];
  warnings?: ReportDataWarning[];
  message: string;
  periodLabel: string;
  deliveryChannels: DeliveryChannelSlug[];
  currentRange: DateRange;
  comparisonRange: DateRange | null;
  /** Totals of the comparison period. Absent without a comparison, or when the two periods cannot be compared. */
  comparisonSummary?: ReportSummary;
}

export interface OnboardingItem {
  id: string;
  label: string;
  completed: boolean;
}

export interface DashboardOverview {
  subscription: {
    isActive: boolean;
    status: string;
    planName: string | null;
    renewsAt: string | null;
  };
  integrations: Array<{
    platform: AdPlatformSlug;
    status: PlatformConnectionStatus;
    accountCount: number;
    selectedCount: number;
    lastSyncedAt: string | null;
  }>;
  onboarding: OnboardingItem[];
  latestReport: {
    id: string | null;
    generatedAt: string | null;
    summary: ReportSummary | null;
    currency?: string | null;
    preview: string | null;
  };
}

export interface ReportTrendPoint {
  date: string;
  rows: CampaignReportRow[];
  summary: ReportSummary;
  /** Credited revenue that belongs to no campaign row on this day. Null when unavailable. */
  unassignedRevenue?: number | null;
}

/** Counts of a campaign day whose money has no exchange rate. They need no conversion, so they stay valid. */
export interface UnconvertedAdActivity {
  date: string;
  platform: AdPlatformSlug;
  clicks: number;
  conversions: number | null;
  instagramProfileVisits: number | null;
}

export interface ReportTrendResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  points: ReportTrendPoint[];
  /** Activity left out of `points` because its spend has no exchange rate. */
  unconvertedActivity?: UnconvertedAdActivity[];
  warnings?: ReportDataWarning[];
  summary?: ReportSummary;
  attribution?: AttributedRevenueReconciliation;
  distribution?: Omit<ReportDistributionResponse, 'startDate' | 'endDate' | 'currency' | 'warnings' | 'provenance'>;
  comparison: {
    provenance?: ReportingProvenance;
    warnings?: ReportDataWarning[];
    summary?: ReportSummary;
    attribution?: AttributedRevenueReconciliation;
    deltas?: ReportSummaryDeltaSet;
    startDate: string;
    endDate: string;
    points: ReportTrendPoint[];
  } | null;
}

export interface ReportHourlyCell {
  dayOfWeek: number;
  dayLabel: string;
  hour: number;
  rows: CampaignReportRow[];
  summary: ReportSummary;
}

export type ReportHourlyAvailabilityStatus = 'available' | 'unsupported' | 'no_data' | 'temporary_failure';

export interface ReportHourlyAvailability {
  status: ReportHourlyAvailabilityStatus;
  failedPlatforms: AdPlatformSlug[];
}

export interface ReportHourlyResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  cells: ReportHourlyCell[];
  availability: ReportHourlyAvailability;
  unsupportedPlatforms: AdPlatformSlug[];
  warnings?: ReportDataWarning[];
}

export interface ReportSummaryDeltaSet {
  spend?: number;
  revenue?: number;
  roas?: number;
  conversions?: number;
  cpa?: number;
  instagramFollows?: number;
  costPerInstagramFollow?: number;
  instagramProfileVisits?: number;
  costPerInstagramProfileVisit?: number;
  cpc?: number;
  cpm?: number;
  ctr?: number;
  impressions?: number;
  clicks?: number;
}

export interface ReportDistributionRow {
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  value: number;
}

export interface ReportDistributionResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  spendByPlatform: Array<{ platform: AdPlatformSlug; value: number }>;
  spendByCampaign: ReportDistributionRow[];
  revenueByCampaign: ReportDistributionRow[];
  conversionsByCampaign: ReportDistributionRow[];
  instagramFollowsByCampaign?: ReportDistributionRow[];
  instagramProfileVisitsByCampaign?: ReportDistributionRow[];
  attribution?: AttributedRevenueReconciliation;
  warnings?: ReportDataWarning[];
}

export interface ReportConversionBreakdownResponse extends ConversionBreakdownSummary {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  warnings?: ReportDataWarning[];
}

export interface ReportBreakdownRow {
  partialMetrics?: CoverageMetric[];
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  entityLevel: 'campaign' | 'adset' | 'ad';
  entityLabel: string;
  entityId: string;
  entityName: string;
  adSetId?: string | null;
  adSetName?: string | null;
  campaignId: string;
  campaignName: string;
  status: string;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  cpa: number | null;
  instagramFollows: number | null;
  costPerInstagramFollow: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  revenue: number | null;
  roas: number | null;
}

export interface ReportBreakdownResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  rows: ReportBreakdownRow[];
  warnings?: ReportDataWarning[];
}

export interface StoredReportRunDetail {
  cash?: SavedPaymentReport;
  /** Null for runs saved before the kind was recorded. */
  kind?: ReportRunKindSlug | null;
  status?: 'success' | 'partial' | 'failed';
  dataCompleteness?: ReportingCompleteness;
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  brief?: ReportBriefMetadata;
  id: string;
  createdAt: string;
  currency?: string | null;
  summary: ReportSummary;
  conversionBreakdown?: ConversionBreakdownSummary;
  message: string | null;
  rows: CampaignReportRow[];
  issues: CampaignIssue[];
  warnings?: ReportDataWarning[];
  topCampaigns: CampaignReportRow[];
  periodStart: string;
  periodEnd: string;
  comparisonStart: string | null;
  comparisonEnd: string | null;
}

export const platformSlugToDb: Record<AdPlatformSlug, AdPlatformDb> = {
  meta: 'META',
  google: 'GOOGLE',
  tiktok: 'TIKTOK',
  linkedin: 'LINKEDIN',
  reddit: 'REDDIT',
};

export const platformDbToSlug: Record<AdPlatformDb, AdPlatformSlug> = {
  META: 'meta',
  GOOGLE: 'google',
  TIKTOK: 'tiktok',
  LINKEDIN: 'linkedin',
  REDDIT: 'reddit',
};

export const deliveryChannelSlugToDb: Record<DeliveryChannelSlug, NotificationChannelType> = {
  email: 'EMAIL',
  telegram: 'TELEGRAM',
  slack: 'SLACK',
};

export const deliveryChannelDbToSlug: Record<NotificationChannelType, DeliveryChannelSlug> = {
  EMAIL: 'email',
  TELEGRAM: 'telegram',
  SLACK: 'slack',
};

export const reportPeriodSlugToDb: Record<ReportPeriodSlug, ReportPeriod> = {
  yesterday: 'YESTERDAY',
  last3Days: 'LAST_3_DAYS',
  last7Days: 'LAST_7_DAYS',
};

export const reportPeriodDbToSlug: Record<ReportPeriod, ReportPeriodSlug> = {
  YESTERDAY: 'yesterday',
  LAST_3_DAYS: 'last3Days',
  LAST_7_DAYS: 'last7Days',
};

export const deliveryCadenceSlugToDb: Record<DeliveryCadenceSlug, DeliveryCadenceDb> = {
  daily: 'DAILY',
  weekly: 'WEEKLY',
};

export const deliveryCadenceDbToSlug: Record<DeliveryCadenceDb, DeliveryCadenceSlug> = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
};

export const comparisonModeSlugToDb: Record<ComparisonModeSlug, ReportComparisonMode> = {
  none: 'NONE',
  previousPeriod: 'PREVIOUS_PERIOD',
  previousDay: 'PREVIOUS_DAY',
};

export const comparisonModeDbToSlug: Record<ReportComparisonMode, ComparisonModeSlug> = {
  NONE: 'none',
  PREVIOUS_PERIOD: 'previousPeriod',
  PREVIOUS_DAY: 'previousDay',
};
