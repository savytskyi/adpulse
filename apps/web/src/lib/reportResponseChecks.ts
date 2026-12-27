import {
  isRecord, isText, isNullableText, isNumber, isNullableNumber, isArrayOf, optional, oneOf,
  isDate, isTimestamp, isCurrency, isCount, isRange, isDateRange, hasOptionalFields,
} from './responseValues';
import type {
  AudienceGrowthVsSpendResponse,
  CoreFunnelDashboardResponse,
  DomainRatingReportResponse,
  IntegrationAccount,
  MobileAttributionReportResponse,
  OrganicSocialReportResponse,
  PaymentsReportResponse,
  ReportBreakdownResponse,
  ReportConversionBreakdownResponse,
  ReportHourlyResponse,
  ReportRunListItem,
  ReportTrendResponse,
  ReportSummaryResponse,
  TelegramReportResponse,
} from './types';

function isDecimal(value: unknown) {
  return isText(value) && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
}

const adPlatforms = ['meta', 'google', 'tiktok', 'linkedin', 'reddit'];
const spendProviders = ['meta_ads', 'google_ads', 'tiktok_ads', 'linkedin_ads', 'reddit_ads'];
const audienceProviders = ['instagram', 'facebook_page', 'telegram', 'discord', 'slack', 'youtube'];
const organicSocialProviders = ['x', 'threads', 'facebook_page', 'instagram', 'reddit'];
const attributionProviders = ['appsflyer', 'branch', 'adjust', 'singular'];
const entityLevels = ['campaign', 'adset', 'ad'];
const paymentProviders = ['stripe', 'apple_iap', 'google_play', 'wayforpay', 'shopify', 'paddle'];
const movementStates = ['exact', 'inferred', 'partial', 'unavailable'];
const completeness = ['complete', 'partial', 'unavailable'];

function isPaymentCoverage(value: unknown) {
  return isRecord(value)
    && oneOf(value.state, ['no_source', 'never_synced', 'unavailable', 'partial', 'complete', 'verified_zero'])
    && oneOf(value.data, ['available', 'partial', 'unavailable'])
    && ['configuredCount', 'connectedCount', 'measuredMovements', 'excludedMovements'].every((key) => isCount(value[key]))
    && isArrayOf(value.uncoveredProviders, (provider) => oneOf(provider, paymentProviders));
}

export function isReportingWarning(value: unknown) {
  return isRecord(value) && isText(value.message) && optional(value.affects, (affects) => affects === 'revenue')
    && oneOf(value.code, ['partial_live_data', 'scope_unavailable', 'comparison_unavailable', 'missing_fx_rate',
      'provisional_fx_rate', 'incomplete_provider_data', 'operational_anomaly', 'provider_calendar', 'attribution_incomplete'])
    && isArrayOf(value.affectedAccounts, (account) => isRecord(account) && isText(account.accountId) && isText(account.accountName)
      && oneOf(account.platform, adPlatforms)
      && oneOf(account.reason, ['reconnect_required', 'provider_unavailable', 'missing_currency', 'missing_timezone',
        'unknown_provider_status', 'different_calendar', 'incomplete_retrieval', 'account_unavailable']));
}

function isReportProvenance(value: unknown) {
  return isRecord(value) && isText(value.workspaceId) && isDateRange(value.range) && isText(value.timezone)
    && (value.currency === null || isCurrency(value.currency)) && isTimestamp(value.generatedAt)
    && oneOf(value.completeness, [...completeness, 'unknown']) && isArrayOf(value.warnings, isText)
    && isArrayOf(value.accountScopeKeys, isText)
    && hasOptionalFields(value, ['statusFilter', 'attributionModel', 'attributionModelVersion', 'financialDefinitions'], isText)
    && hasOptionalFields(value, ['accountIds', 'unavailableAccountScopeKeys'], (ids) => isArrayOf(ids, isText))
    && optional(value.kind, (kind) => oneOf(kind, ['live', 'preview', 'daily_snapshot', 'manual_delivery', 'scheduled_delivery']))
    && optional(value.source, (source) => oneOf(source, ['live_provider', 'saved_report_runs', 'synthetic']))
    && optional(value.finality, (state) => oneOf(state, ['open', 'settled']))
    && optional(value.sourceCheckedAt, isTimestamp);
}

function isAttributionReconciliation(value: unknown) {
  return isRecord(value) && oneOf(value.status, ['available', 'unavailable']) && value.dateBasis === 'conversion_day'
    && isText(value.attributionModel) && optional(value.attributionModelVersion, isText)
    && hasNullableNumbers(value, ['assigned', 'unassigned', 'total'])
    && optional(value.assignedIncomplete, (incomplete) => typeof incomplete === 'boolean')
    && (value.unassignedByReason === null || (isRecord(value.unassignedByReason)
      && hasNumbers(value.unassignedByReason, ['noCampaign', 'campaignNotInReport', 'ambiguousCampaign'])
      && optional(value.unassignedByReason.notAttributed, isNumber)));
}

function isIntegrationAccount(value: unknown): value is IntegrationAccount {
  return isRecord(value) && isText(value.id) && isText(value.name) && isText(value.externalAccountId)
    && typeof value.isSelected === 'boolean' && isNullableText(value.currency) && isNullableText(value.timezone);
}

export function readIntegrationSelection(value: unknown): IntegrationAccount[] {
  if (!Array.isArray(value) || !value.every(isIntegrationAccount)) {
    throw new Error('Invalid integration selection response');
  }
  return value;
}

function isPaymentSummary(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && hasNumbers(value, ['grossReceived', 'refunds', 'netReceived'])
    && isCount(value.paymentCount) && isCount(value.refundCount)
    && hasOptionalFields(value, ['uniquePayerCount', 'unidentifiedPaymentCount'], isCount)
    && optional(value.exact, (exact) => isRecord(exact)
      && isDecimal(exact.grossReceived) && isDecimal(exact.refunds) && isDecimal(exact.netReceived));
}

function isPaymentBreakdown(value: unknown): value is Record<string, unknown> {
  return isPaymentSummary(value) && isText(value.label) && isNullableText(value.sourceType);
}

function isPaymentComparison(value: unknown) {
  return value === null || (isRecord(value) && isRange(value.startDate, value.endDate)
    && isPaymentSummary(value.summary) && isRecord(value.deltas) && Object.values(value.deltas).every(isNumber));
}

function hasPaymentsReportFields(value: unknown): value is PaymentsReportResponse {
  return isRecord(value) && isRange(value.startDate, value.endDate) && isCurrency(value.currency)
    && optional(value.timezone, isText) && optional(value.omittedSourceCount, isCount)
    && optional(value.availability, isPaymentCoverage)
    && optional(value.comparisonAvailability, (comparison) => comparison === null || (isRecord(comparison)
      && isRange(comparison.startDate, comparison.endDate) && isPaymentCoverage(comparison.availability)
      && (comparison.summary === null || isPaymentSummary(comparison.summary))))
    && optional(value.dayAvailability, (days) => isArrayOf(days, (day) => isRecord(day) && isDate(day.date) && isPaymentCoverage(day.availability)))
    && optional(value.provenance, (provenance) => isRecord(provenance)
      && isText(provenance.workspaceId) && provenance.scope === 'workspace' && isTimestamp(provenance.generatedAt)
      && optional(provenance.readRevision, (revision) => isText(revision) && /^[0-9a-f]{64}$/.test(revision))
      && oneOf(provenance.completeness, completeness) && isArrayOf(provenance.warnings, isText)
      && isArrayOf(provenance.paymentProviders, (provider) => oneOf(provider, paymentProviders)))
    && (value.summary === null || isPaymentSummary(value.summary)) && isPaymentComparison(value.comparison)
    && isArrayOf(value.points, (point) => isPaymentSummary(point) && isDate(point.date) && optional(point.availability, isPaymentCoverage))
    && isArrayOf(value.providerBreakdown, isPaymentBreakdown) && isArrayOf(value.sourceBreakdown, isPaymentBreakdown)
    && optional(value.sourceContributionPoints, (points) => isArrayOf(points, (point) => isPaymentBreakdown(point) && isDate(point.date)))
    && isArrayOf(value.insights, (insight) => isRecord(insight) && isText(insight.title) && isText(insight.description)
      && oneOf(insight.tone, ['positive', 'warning'])
      && oneOf(insight.type, ['payment_growth', 'payment_drop', 'refund_spike', 'fx_rate_missing', 'fx_rate_provisional', 'payment_coverage']));
}

export function readPaymentsReport(value: unknown): PaymentsReportResponse {
  if (!hasPaymentsReportFields(value)) throw new Error('Invalid payments report response');
  return value;
}

function isReportSource(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isText(value.sourceId) && isText(value.sourceName)
    && isText(value.provider) && isText(value.providerLabel);
}

function isAudienceSource(value: unknown) {
  return isReportSource(value) && oneOf(value.provider, audienceProviders) && isText(value.selectionId)
    && oneOf(value.status, ['CONNECTED', 'RECONNECT_REQUIRED', 'DISCONNECTED', 'UNKNOWN'])
    && typeof value.isSelected === 'boolean' && optional(value.lastSyncedAt, isNullableText)
    && optional(value.metadata, isNullableRecord);
}

function isAudienceSeries(value: unknown) {
  return isRecord(value) && hasTexts(value, ['key', 'label'])
    && oneOf(value.type, ['spend', 'audience_growth', 'payments'])
    && hasOptionalFields(value, ['provider', 'sourceId', 'sourceName', 'sourceUsername'], isNullableText)
    && isArrayOf(value.data, (point) => isRecord(point) && isDate(point.date) && isNullableNumber(point.value)
      && hasOptionalFields(point, ['newAudience', 'audienceLoss', 'audienceGrowth', 'audienceSize'], isNullableNumber)
      && optional(point.movementStatus, (status) => oneOf(status, movementStates)));
}

function hasAudienceGrowthFields(value: unknown): value is AudienceGrowthVsSpendResponse {
  return isRecord(value) && isRange(value.dateFrom, value.dateTo) && isNullableText(value.currency)
    && oneOf(value.audienceMetric, ['growth', 'total'])
    && optional(value.cashAvailability, isPaymentCoverage)
    && optional(value.spendStatus, (status) => oneOf(status, completeness))
    && optional(value.warnings, (warnings) => isArrayOf(warnings, isReportingWarning))
    && optional(value.crossFunnel, isCrossFunnel) && optional(value.paybackSignal, isPaybackSignal)
    && isRecord(value.sources)
    && isArrayOf(value.sources.spend, (source) => isReportSource(source) && oneOf(source.provider, spendProviders)
      && isText(source.selectionId)
      && isArrayOf(source.campaigns, (campaign) => isRecord(campaign) && hasTexts(campaign, ['campaignId', 'campaignName'])
        && optional(campaign.campaignSelectionId, isText)))
    && isArrayOf(value.sources.audience, isAudienceSource)
    && isArrayOf(value.sources.payments, (source) => isReportSource(source) && oneOf(source.provider, paymentProviders))
    && optional(value.sources.selectedAudience, (sources) => isArrayOf(sources, isAudienceSource))
    && isArrayOf(value.series, isAudienceSeries);
}

export function readAudienceGrowthReport(value: unknown): AudienceGrowthVsSpendResponse {
  if (!hasAudienceGrowthFields(value)) throw new Error('Invalid audience growth report response');
  return value;
}

function hasTexts(value: Record<string, unknown>, keys: string[]) {
  return keys.every((key) => isText(value[key]));
}

function isNullableRecord(value: unknown) {
  return value === null || isRecord(value);
}

function isAdPlatformList(value: unknown) {
  return isArrayOf(value, (platform) => oneOf(platform, adPlatforms));
}

function hasNumbers(value: Record<string, unknown>, keys: string[]) {
  return keys.every((key) => isNumber(value[key]));
}

function hasNullableNumbers(value: Record<string, unknown>, keys: string[]) {
  return keys.every((key) => isNullableNumber(value[key]));
}

function isMetricDeltas(value: unknown) {
  return isRecord(value) && Object.values(value).every(isNumber);
}

// Conversions, revenue and their ratios are null when the source could not be read. Zero is a known zero.
function isMetricSummary(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && hasNumbers(value, ['spend', 'impressions', 'clicks'])
    && hasNullableNumbers(value, ['ctr', 'cpc', 'conversions', 'cpa', 'revenue', 'roas'])
    && hasOptionalFields(value, ['cpm', 'conversionRate', 'instagramFollows', 'costPerInstagramFollow',
      'instagramProfileVisits', 'costPerInstagramProfileVisit', 'newAudience', 'costPerNewAudience', 'audienceLoss',
      'audienceLeakRate', 'audienceRevenue', 'audiencePaybackRatio', 'providerConversionValue'], isNullableNumber)
    && optional(value.partialMetrics, (metrics) => isArrayOf(metrics, (metric) => oneOf(metric,
      ['conversions', 'instagramFollows', 'instagramProfileVisits', 'revenue', 'providerConversionValue'])));
}

function isEntityRow(value: unknown): value is Record<string, unknown> {
  return isMetricSummary(value) && hasNullableNumbers(value, ['cpm']) && isText(value.platform) && isText(value.accountId)
    && isText(value.accountName) && isText(value.campaignId) && isText(value.campaignName) && isText(value.status);
}

function isCampaignRow(value: unknown) {
  return isEntityRow(value) && oneOf(value.platform, adPlatforms) && isMetricDeltas(value.deltas)
    && hasOptionalFields(value, ['objective', 'optimizationGoal', 'bidStrategy'], isNullableText)
    && hasOptionalFields(value, ['startDate', 'endDate'], (date) => date === null || isDate(date) || isTimestamp(date))
    && hasOptionalFields(value, ['dailyBudgetMinor', 'lifetimeBudgetMinor'], isNullableNumber);
}

function hasReportScope(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isRange(value.startDate, value.endDate)
    && optional(value.currency, (currency) => currency === null || isCurrency(currency))
    && optional(value.provenance, isReportProvenance)
    && optional(value.warnings, (warnings) => isArrayOf(warnings, isReportingWarning));
}

function hasFinancialReportScope(value: unknown): value is Record<string, unknown> {
  return hasReportScope(value) && optional(value.attribution, isAttributionReconciliation);
}

function hasReportSummaryFields(value: unknown): value is ReportSummaryResponse {
  return hasFinancialReportScope(value)
    && (value.summary === null || isMetricSummary(value.summary))
    && (value.comparison === null || (isRecord(value.comparison) && isRange(value.comparison.startDate, value.comparison.endDate)
      && isMetricSummary(value.comparison.summary) && isMetricDeltas(value.comparison.deltas)));
}

export function readReportSummary(value: unknown): ReportSummaryResponse {
  if (!hasReportSummaryFields(value)) throw new Error('Invalid report summary response');
  return value;
}

function isReportRunListItem(value: unknown): value is ReportRunListItem {
  return isRecord(value) && isText(value.id) && isText(value.status) && isTimestamp(value.createdAt)
    && (value.currency === null || isCurrency(value.currency))
    && hasOptionalFields(value, ['periodStart', 'periodEnd'], isTimestamp)
    && optional(value.kind, (kind) => kind === null || oneOf(kind, ['preview', 'daily_snapshot', 'manual_delivery', 'scheduled_delivery']))
    && optional(value.dataCompleteness, (status) => status === null || oneOf(status, [...completeness, 'unknown']))
    && isRecord(value.summary) && isNumber(value.summary.spend) && hasNullableNumbers(value.summary, ['roas', 'cpa'])
    && optional(value.summary.costPerInstagramFollow, isNullableNumber)
    && optional(value.conversionBreakdown, (breakdown) => isRecord(breakdown)
      && optional(breakdown.audienceGrowthMetric, (metric) => metric === null || (isRecord(metric)
        && oneOf(metric.family, ['followers', 'pageLikes', 'messagingConversations', 'engagedUsers', 'engagement'])
        && oneOf(metric.kind, ['exact', 'proxy']) && isText(metric.costMetricLabel))));
}

export function readReportRunList(value: unknown): ReportRunListItem[] {
  if (!Array.isArray(value) || !value.every(isReportRunListItem)) throw new Error('Invalid saved report list response');
  return value;
}

function hasTrendPoints(value: Record<string, unknown>) {
  return isArrayOf(value.points, (point) => isRecord(point) && isDate(point.date)
    && optional(point.unassignedRevenue, isNullableNumber) && isMetricSummary(point.summary) && isArrayOf(point.rows, isCampaignRow));
}

function isCampaignDistribution(items: unknown) {
  return isArrayOf(items, (item) => isRecord(item) && oneOf(item.platform, adPlatforms)
    && isText(item.accountId) && isText(item.accountName) && isText(item.campaignId) && isText(item.campaignName) && isNumber(item.value));
}

function isTrendDistribution(value: unknown) {
  return isRecord(value)
    && optional(value.attribution, isAttributionReconciliation)
    && isArrayOf(value.spendByPlatform, (item) => isRecord(item) && oneOf(item.platform, adPlatforms) && isNumber(item.value))
    && ['spendByCampaign', 'revenueByCampaign', 'conversionsByCampaign'].every((key) => isCampaignDistribution(value[key]))
    && hasOptionalFields(value, ['instagramFollowsByCampaign', 'instagramProfileVisitsByCampaign'], isCampaignDistribution);
}

function hasReportTrendFields(value: unknown): value is ReportTrendResponse {
  return hasFinancialReportScope(value) && hasTrendPoints(value) && optional(value.summary, isMetricSummary)
    && optional(value.distribution, isTrendDistribution)
    && (value.comparison === null || (hasFinancialReportScope(value.comparison) && hasTrendPoints(value.comparison)
      && optional(value.comparison.summary, isMetricSummary) && optional(value.comparison.deltas, isMetricDeltas)));
}

export function readReportTrend(value: unknown): ReportTrendResponse {
  if (!hasReportTrendFields(value)) throw new Error('Invalid report trend response');
  return value;
}

function hasReportHourlyFields(value: unknown): value is ReportHourlyResponse {
  return hasReportScope(value) && isAdPlatformList(value.unsupportedPlatforms)
    && optional(value.availability, (availability) => isRecord(availability)
      && oneOf(availability.status, ['available', 'unsupported', 'no_data', 'temporary_failure'])
      && isAdPlatformList(availability.failedPlatforms))
    && isArrayOf(value.cells, (cell) => isRecord(cell) && isText(cell.dayLabel)
      && isCount(cell.dayOfWeek) && cell.dayOfWeek <= 6 && isCount(cell.hour) && cell.hour <= 23
      && isMetricSummary(cell.summary) && isArrayOf(cell.rows, isCampaignRow));
}

export function readReportHourly(value: unknown): ReportHourlyResponse {
  if (!hasReportHourlyFields(value)) throw new Error('Invalid hourly report response');
  return value;
}

function hasReportBreakdownFields(value: unknown): value is ReportBreakdownResponse {
  return hasReportScope(value)
    && isArrayOf(value.rows, (row) => isEntityRow(row) && oneOf(row.platform, adPlatforms)
      && oneOf(row.entityLevel, entityLevels) && hasTexts(row, ['entityId', 'entityName', 'entityLabel'])
      && hasOptionalFields(row, ['adSetId', 'adSetName'], isNullableText));
}

export function readReportBreakdown(value: unknown): ReportBreakdownResponse {
  if (!hasReportBreakdownFields(value)) throw new Error('Invalid report breakdown response');
  return value;
}

function isAudienceGrowthMetric(value: unknown) {
  return isRecord(value) && oneOf(value.kind, ['exact', 'proxy'])
    && oneOf(value.family, ['followers', 'pageLikes', 'messagingConversations', 'engagedUsers', 'engagement'])
    && hasTexts(value, ['resultSingular', 'resultPlural', 'costMetricLabel', 'sourceSummary', 'explanation'])
    && isArrayOf(value.selectedEventLabels, isText) && isNumber(value.count) && isNullableNumber(value.costPerResult);
}

function hasConversionBreakdownFields(value: unknown): value is ReportConversionBreakdownResponse {
  return hasReportScope(value) && hasNullableNumbers(value, ['totalConversions', 'totalConversionValue'])
    && optional(value.retrievalCompleteness, (status) => oneOf(status, ['complete', 'partial', 'failed']))
    && optional(value.audienceGrowthMetric, (metric) => metric === null || isAudienceGrowthMetric(metric))
    && oneOf(value.breakdownAvailability, ['available', 'partial', 'unavailable']) && isArrayOf(value.breakdownNotes, isText)
    && isAdPlatformList(value.unsupportedPlatforms) && isAdPlatformList(value.partialPlatforms)
    && isArrayOf(value.rows, (row) => isRecord(row) && oneOf(row.platform, adPlatforms)
      && hasTexts(row, ['accountId', 'accountName', 'campaignId', 'campaignName', 'status', 'conversionKey', 'conversionLabel'])
      && isNullableText(row.sourceLabel) && isNumber(row.count) && isNullableNumber(row.value)
      && oneOf(row.availability, ['full', 'partial'])
      && optional(row.entityLevel, (level) => oneOf(level, entityLevels))
      && hasOptionalFields(row, ['entityId', 'entityName', 'adSetId', 'adSetName'], isNullableText)
      && optional(row.attributedCostPerConversion, isNullableNumber) && optional(row.metadata, isNullableRecord)
      && optional(row.conversionQualityTier, (tier) => oneOf(tier, ['purchase', 'paid_subscription', 'trial',
        'lead', 'signup', 'audience_join', 'profile_visit', 'engagement', 'traffic_click', 'unknown']))
      && optional(row.conversionStrength, (strength) => oneOf(strength, ['hard', 'medium', 'soft', 'diagnostic'])));
}

export function readConversionBreakdown(value: unknown): ReportConversionBreakdownResponse {
  if (!hasConversionBreakdownFields(value)) throw new Error('Invalid conversion breakdown response');
  return value;
}

function isFunnelRatios(value: unknown) {
  return isRecord(value) && hasOptionalFields(value, ['costPerIntentSignal', 'costPerNetAudienceGrowth',
    'netCashPerIntentSignal', 'cashToSpend', 'netAudienceGrowthPerIntentSignal', 'netCashPerNetAudienceGrowth'], isNullableNumber);
}

function isCrossFunnel(value: unknown) {
  const confidence = ['direct', 'probable', 'directional', 'unknown'];
  return isRecord(value) && oneOf(value.confidence, confidence) && oneOf(value.attributionConfidence, confidence)
    && hasNumbers(value, ['audienceMemberCount', 'payingAudienceMemberCount', 'paymentIdentityMatchCount', 'directPaymentCount',
      'directGrossRevenue', 'directRefunds', 'directNetRevenue', 'probableAttributedPaymentCount',
      'probableAttributedRevenue', 'blendedPaymentCount', 'blendedNetRevenue', 'excludedMockRowCount'])
    && hasNullableNumbers(value, ['audiencePaymentRate', 'directRevenuePerAudienceMember', 'averageDaysFromJoinToPayment']);
}

function isPaybackSignal(value: unknown) {
  return isRecord(value) && oneOf(value.paybackStatus, ['not_enough_data', 'not_visible_yet', 'visible_after_growth', 'leakage_risk'])
    && oneOf(value.confidence, ['none', 'weak', 'directional', 'moderate', 'strong'])
    && isText(value.explanation) && typeof value.directionalOnly === 'boolean'
    && optional(value.audienceMovementStatus, (status) => oneOf(status, movementStates))
    && ['missingData', 'supportingSignals', 'caveats'].every((key) => isArrayOf(value[key], isText))
    && isRecord(value.metrics) && hasNullableNumbers(value.metrics, ['totalSpend', 'newAudience', 'audienceLoss',
      'netAudienceChange', 'paymentsCount', 'netRevenue', 'costPerProfileVisit', 'costPerNewAudienceMember',
      'audienceChurnRate', 'directionalRevenuePerAudienceMember', 'paybackRatio'])
    && optional(value.metrics.audienceLeakageRate, isNullableNumber)
    && (value.metrics.delayedPaymentSignal === null || (isRecord(value.metrics.delayedPaymentSignal)
      && oneOf(value.metrics.delayedPaymentSignal.targetMetric, ['netRevenue', 'paymentsCount'])
      && hasNumbers(value.metrics.delayedPaymentSignal, ['lagDays', 'afterGrowthAverage', 'baselineAverage', 'growthDayCount', 'targetActiveDays'])));
}

function isFunnelPoint(point: unknown) {
  return isRecord(point) && isDate(point.date) && hasNullableNumbers(point, ['spend', 'intentSignals', 'audience', 'payments'])
    && optional(point.netCashPerIntentSignal, isNullableNumber);
}

function hasCoreFunnelFields(value: unknown): value is CoreFunnelDashboardResponse {
  const stages = ['spend', 'intentSignals', 'audience', 'payments'];
  const adStates = [...completeness, 'not_connected'];
  return isRecord(value) && isCurrency(value.currency) && isDateRange(value.dateRange)
    && (value.comparisonRange === null || isDateRange(value.comparisonRange))
    && isFunnelRatios(value.ratios) && optional(value.comparisonRatios, (ratios) => ratios === null || isFunnelRatios(ratios))
    && optional(value.cashAvailability, (cash) => isRecord(cash) && isPaymentCoverage(cash.current)
      && (cash.comparison === null || isPaymentCoverage(cash.comparison)))
    && optional(value.adData, (ads) => isRecord(ads) && oneOf(ads.current, adStates)
      && (ads.comparison === null || oneOf(ads.comparison, adStates))
      && hasOptionalFields(ads, ['provenance', 'comparisonProvenance'], isReportProvenance))
    && isArrayOf(value.stages, (stage) => isRecord(stage) && oneOf(stage.key, stages) && isText(stage.label)
      && stage.type === (stage.key === 'spend' || stage.key === 'payments' ? 'money' : 'count')
      && optional(stage.status, (status) => oneOf(status, completeness))
      && hasNullableNumbers(stage, ['value', 'previousValue', 'changePercent']) && typeof stage.hasData === 'boolean'
      && isArrayOf(stage.breakdown, (item) => isRecord(item) && isText(item.source) && isNumber(item.value)))
    && isArrayOf(value.timeseries, isFunnelPoint) && optional(value.comparisonTimeseries, (points) => isArrayOf(points, isFunnelPoint))
    && optional(value.flowLinks, (links) => isArrayOf(links, (link) => isRecord(link) && isText(link.source) && isText(link.target)
      && oneOf(link.sourceStage, stages) && oneOf(link.targetStage, stages) && isNumber(link.value)))
    && optional(value.populations, (populations) => isRecord(populations) && typeof populations.adsMatchCash === 'boolean'
      && typeof populations.adsMatchAudience === 'boolean' && typeof populations.cashMatchesAudience === 'boolean')
    && optional(value.audienceMovement, (movement) => isRecord(movement) && oneOf(movement.status, movementStates)
      && hasNullableNumbers(movement, ['newAudience', 'audienceLoss', 'netAudienceChange', 'openingAudience', 'endingAudience']))
    && optional(value.crossFunnel, isCrossFunnel) && optional(value.paybackSignal, isPaybackSignal)
    && optional(value.warnings, (warnings) => isArrayOf(warnings, isReportingWarning))
    && isArrayOf(value.insights, (insight) => isRecord(insight) && isText(insight.message) && oneOf(insight.type, ['positive', 'warning']));
}

export function readCoreFunnelDashboard(value: unknown): CoreFunnelDashboardResponse {
  if (!hasCoreFunnelFields(value)) throw new Error('Invalid core funnel response');
  return value;
}

function hasOrganicSocialFields(value: unknown): value is OrganicSocialReportResponse {
  return isRecord(value) && isRange(value.dateFrom, value.dateTo)
    && isArrayOf(value.providers, (provider) => oneOf(provider, organicSocialProviders))
    && isArrayOf(value.rows, (row) => isRecord(row) && isDate(row.date) && oneOf(row.provider, organicSocialProviders)
      && hasTexts(row, ['externalAccountId', 'providerLabel'])
      && [row.sourceName, row.sourceUsername, row.timezone].every(isNullableText)
      && hasNullableNumbers(row, ['postsPublished', 'repliesSent', 'repliesReceived', 'followerCount', 'followerDelta',
        'impressions', 'views', 'profileViews', 'reach', 'engagements'])
      && isNullableRecord(row.rawMetrics) && isNullableRecord(row.rawPayload))
    && isRecord(value.totals) && isNullableNumber(value.totals.followerCountEndOfPeriod)
    && hasNumbers(value.totals, ['postsPublished', 'repliesSent', 'repliesReceived', 'followerDelta', 'impressions', 'views', 'profileViews', 'reach', 'engagements']);
}

export function readOrganicSocialReport(value: unknown): OrganicSocialReportResponse {
  if (!hasOrganicSocialFields(value)) throw new Error('Invalid audience channel response');
  return value;
}

function hasDomainRatingFields(value: unknown): value is DomainRatingReportResponse {
  return isRecord(value) && typeof value.configured === 'boolean' && isNullableText(value.target)
    && (value.latest === null || (isRecord(value.latest) && isDate(value.latest.date)
      && isTimestamp(value.latest.fetchedAt) && isNumber(value.latest.rating)))
    && (value.change === null || (isRecord(value.change) && isRange(value.change.fromDate, value.change.toDate)
      && oneOf(value.change.direction, ['up', 'down', 'flat'])
      && hasNumbers(value.change, ['absolute', 'fromRating', 'toRating'])))
    && isArrayOf(value.points, (point) => isRecord(point) && isDate(point.date) && isNumber(point.rating));
}

export function readDomainRatingReport(value: unknown): DomainRatingReportResponse {
  if (!hasDomainRatingFields(value)) throw new Error('Invalid domain rating response');
  return value;
}

function hasMobileAttributionFields(value: unknown): value is MobileAttributionReportResponse {
  return hasReportScope(value) && isCurrency(value.currency) && isRecord(value.summary)
    && hasNumbers(value.summary, ['installs', 'appRevenue', 'directMatchedInstalls', 'weakMatchedInstalls', 'unmatchedInstalls'])
    && hasNullableNumbers(value.summary, ['cpi', 'installToPurchaseRate', 'roas'])
    && isArrayOf(value.timeline, (point) => isRecord(point) && isDate(point.date)
      && hasNumbers(point, ['spend', 'installs', 'revenue']))
    && isArrayOf(value.campaigns, (row) => isRecord(row) && oneOf(row.provider, attributionProviders)
      && [row.mediaSource, row.campaignId, row.campaignName].every(isNullableText)
      && hasNumbers(row, ['installs', 'sessions', 'purchases', 'subscriptions', 'revenue', 'matchedSpend'])
      && hasNullableNumbers(row, ['cpi', 'roas', 'installToPurchaseRate'])
      && oneOf(row.matchStrength, ['direct', 'weak', 'unmatched']))
    && isArrayOf(value.mediaSources, (row) => isRecord(row) && isNullableText(row.mediaSource)
      && hasNumbers(row, ['installs', 'purchases', 'revenue', 'matchedSpend']) && hasNullableNumbers(row, ['cpi', 'roas']))
    && isArrayOf(value.cohorts, (row) => isRecord(row) && isDate(row.cohortDate) && isCount(row.retentionDay)
      && [row.mediaSource, row.campaignId, row.campaignName].every(isNullableText)
      && hasNumbers(row, ['installs', 'purchasers']) && hasNullableNumbers(row, ['revenue', 'retentionRate', 'ltv']))
    && isArrayOf(value.insights, (item) => isRecord(item)
      && oneOf(item.type, ['low_quality_traffic', 'scale_candidate', 'delayed_conversions', 'organic_brand_lift'])
      && oneOf(item.tone, ['positive', 'warning', 'neutral']) && hasTexts(item, ['title', 'description'])
      && isRecord(item.evidence));
}

export function readMobileAttributionReport(value: unknown): MobileAttributionReportResponse {
  if (!hasMobileAttributionFields(value)) throw new Error('Invalid mobile attribution response');
  return value;
}

function hasTelegramFields(value: unknown): value is TelegramReportResponse {
  const activityMetrics = ['newUsers', 'newChannelSubscribers', 'newBotUsers', 'memberCountDelta'];
  return isRecord(value) && isRange(value.dateFrom, value.dateTo) && isNullableText(value.currency)
    && isRecord(value.summary) && hasNumbers(value.summary, activityMetrics)
    && isArrayOf(value.points, (point) => isRecord(point) && isDate(point.date)
      && isNumber(point.spend) && hasNumbers(point, activityMetrics))
    && isArrayOf(value.series, isAudienceSeries)
    && isRecord(value.filters) && isArrayOf(value.filters.chats, (chat) => isRecord(chat)
      && hasTexts(chat, ['id', 'label']) && oneOf(chat.chatType, ['channel', 'supergroup', 'bot']))
    && isArrayOf(value.filters.sources, isText) && isArrayOf(value.filters.adPlatforms, isText);
}

export function readTelegramReport(value: unknown): TelegramReportResponse {
  if (!hasTelegramFields(value)) throw new Error('Invalid Telegram report response');
  return value;
}
