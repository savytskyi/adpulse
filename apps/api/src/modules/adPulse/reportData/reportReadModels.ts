import { withKnownRevenue } from './attributedRevenue';
import { areReportPeriodsComparable, incomparablePeriodsWarning } from '../reportContract/reportProvenance';
import { usesAudienceGrowthMetric } from '../adMetrics/audienceGrowthMetrics';
import { filterRowsWithActivityInRange } from '../adMetrics/reportActivity';
import { aggregateCampaignRows } from '../adMetrics/reportRowCurrency';
import { mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import type { AdPlatformSlug, CampaignReportRow, DateRange, ReportTrendResponse } from '../types';
import type { ReportDataReader } from './reportDataReader';
import {
  buildViewProvenance,
  resolveReportReadContext,
  resolveViewComparisonRange,
  type ReportComparisonInput,
  type ReportViewInput,
} from './reportReadContext';
import { summarizeDeltaSet, summarizeRows } from './reportSummaries';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

function buildDistribution(rows: CampaignReportRow[]) {
  const spendByPlatform = Array.from(rows.reduce((map, row) => {
    map.set(row.platform, (map.get(row.platform) || 0) + row.spend);
    return map;
  }, new Map<AdPlatformSlug, number>()).entries())
    .map(([platform, value]) => ({ platform, value }))
    .sort((left, right) => right.value - left.value);

  const mapCampaignValue = (valueSelector: (row: CampaignReportRow) => number) => rows.map((row) => ({
    platform: row.platform,
    accountId: row.accountId,
    accountName: row.accountName,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    value: valueSelector(row),
  })).filter((row) => row.value > 0).sort((left, right) => right.value - left.value).slice(0, 10);

  return {
    spendByPlatform,
    spendByCampaign: mapCampaignValue((row) => row.spend),
    revenueByCampaign: mapCampaignValue((row) => row.revenue || 0),
    conversionsByCampaign: mapCampaignValue((row) => row.conversions || 0),
    instagramFollowsByCampaign: mapCampaignValue((row) => row.instagramFollows || 0),
    instagramProfileVisitsByCampaign: mapCampaignValue((row) => row.instagramProfileVisits || 0),
  };
}

export async function getReportTrend(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportViewInput & ReportComparisonInput = {},
): Promise<ReportTrendResponse> {
  const context = await resolveReportReadContext(reader, scope, input, { event: 'report_trend_requested', name: 'trend view' });
  const { accounts, currency, filters, range, readOptions, reconnectMessage, scopeWarnings } = context;
  const comparisonRange = resolveViewComparisonRange(context, input);
  const loadPoints = (dates: DateRange) => reader.loadTrendPointsForRange(accounts, dates, reconnectMessage, currency, filters, readOptions);
  const [current, previous] = await Promise.all([loadPoints(range), comparisonRange ? loadPoints(comparisonRange) : null]);

  const canCompare = !previous || areReportPeriodsComparable(current.warnings, previous.warnings);
  const warnings = mergeReportDataWarnings(
    scopeWarnings, current.warnings, previous?.warnings || [], canCompare ? [] : [incomparablePeriodsWarning],
  );
  const provenance = {
    ...buildViewProvenance(context, mergeReportDataWarnings(scopeWarnings, current.warnings)),
    warnings: warnings.map((warning) => warning.message),
  };
  if (provenance.completeness === 'unavailable') {
    // No account answered. Points or totals here would read as a genuine zero.
    return { provenance, startDate: range.start, endDate: range.end, currency, points: [], warnings, comparison: null };
  }

  const currentRows = filterRowsWithActivityInRange(aggregateCampaignRows(current.points.flatMap((point) => point.rows)));
  const summary = withKnownRevenue(summarizeRows(currentRows), current.attribution);
  const previousSummary = previous && withKnownRevenue(
    summarizeRows(aggregateCampaignRows(previous.points.flatMap((point) => point.rows))), previous.attribution,
  );

  return {
    provenance,
    startDate: range.start,
    endDate: range.end,
    currency,
    points: current.points,
    ...(current.unconvertedActivity.length > 0 ? { unconvertedActivity: current.unconvertedActivity } : {}),
    summary,
    attribution: current.attribution,
    distribution: buildDistribution(currentRows),
    ...(warnings.length > 0 ? { warnings } : {}),
    comparison: comparisonRange && previous && previousSummary && canCompare ? {
      startDate: comparisonRange.start,
      endDate: comparisonRange.end,
      points: previous.points,
      provenance: buildViewProvenance(context, mergeReportDataWarnings(scopeWarnings, previous.warnings), { range: comparisonRange }),
      warnings: previous.warnings,
      summary: previousSummary,
      attribution: previous.attribution,
      deltas: summarizeDeltaSet(summary, previousSummary),
    } : null,
  };
}

export async function getReportSummary(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportViewInput & ReportComparisonInput = {},
) {
  const context = await resolveReportReadContext(reader, scope, input, { event: 'report_summary_requested', name: 'summary view' });
  const { accounts, currency, filters, interpretation, range, readOptions, reconnectMessage, scopeWarnings } = context;
  const comparisonRange = resolveViewComparisonRange(context, input);
  const readsConversions = usesAudienceGrowthMetric(interpretation);
  const loadRows = (dates: DateRange) => reader.loadCampaignRowsForRange(accounts, dates, reconnectMessage, currency, filters, readOptions);
  const loadConversions = (dates: DateRange) => reader.loadConversionBreakdownRowsForRange(accounts, dates, reconnectMessage, currency, filters, readOptions);
  const [current, previous, conversions, previousConversions] = await Promise.all([
    loadRows(range),
    comparisonRange ? loadRows(comparisonRange) : null,
    readsConversions ? loadConversions(range) : null,
    comparisonRange && readsConversions ? loadConversions(comparisonRange) : null,
  ]);
  const summary = withKnownRevenue(summarizeRows(filterRowsWithActivityInRange(current.rows)), current.attribution);
  const previousSummary = previous && withKnownRevenue(summarizeRows(filterRowsWithActivityInRange(previous.rows)), previous.attribution);
  const canCompare = !previous || areReportPeriodsComparable(current.warnings, previous.warnings);
  const warnings = mergeReportDataWarnings(
    scopeWarnings, current.warnings, previous?.warnings || [], conversions?.warnings || [],
    previousConversions?.warnings || [], canCompare ? [] : [incomparablePeriodsWarning],
  );
  const provenance = {
    ...buildViewProvenance(context, mergeReportDataWarnings(scopeWarnings, current.warnings, conversions?.warnings || [])),
    warnings: warnings.map((warning) => warning.message),
  };
  const isUnavailable = provenance.completeness === 'unavailable';

  return {
    provenance,
    startDate: range.start,
    endDate: range.end,
    currency,
    // Null when no account answered. A zero here would read as a genuine zero.
    summary: isUnavailable ? null : summary,
    attribution: current.attribution,
    ...(warnings.length > 0 ? { warnings } : {}),
    comparison: comparisonRange && previous && previousSummary && canCompare && !isUnavailable ? {
      startDate: comparisonRange.start,
      endDate: comparisonRange.end,
      summary: previousSummary,
      attribution: previous.attribution,
      deltas: summarizeDeltaSet(summary, previousSummary),
    } : null,
  };
}

export async function getReportDistribution(reader: ReportDataReader, scope: AdPulseTenantScope, input: ReportViewInput = {}) {
  const context = await resolveReportReadContext(reader, scope, input, { event: 'report_distribution_requested', name: 'distribution view' });
  const { accounts, currency, filters, interpretation, range, readOptions, reconnectMessage, scopeWarnings } = context;
  const [current, conversions] = await Promise.all([
    reader.loadCampaignRowsForRange(accounts, range, reconnectMessage, currency, filters, readOptions),
    usesAudienceGrowthMetric(interpretation)
      ? reader.loadConversionBreakdownRowsForRange(accounts, range, reconnectMessage, currency, filters, readOptions)
      : null,
  ]);
  const warnings = mergeReportDataWarnings(scopeWarnings, current.warnings, conversions?.warnings || []);

  return {
    provenance: buildViewProvenance(context, warnings),
    startDate: range.start,
    endDate: range.end,
    currency,
    ...buildDistribution(filterRowsWithActivityInRange(current.rows)),
    attribution: current.attribution,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
