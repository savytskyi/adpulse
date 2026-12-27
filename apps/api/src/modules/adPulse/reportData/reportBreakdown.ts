import { usesAudienceGrowthMetric } from '../adMetrics/audienceGrowthMetrics';
import { filterRowsWithActivityInRange } from '../adMetrics/reportActivity';
import { mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import type { ReportBreakdownResponse } from '../types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { aggregateRowsForRequestedBreakdownLevel, mapPerformanceRowToBreakdownRow } from './breakdownRows';
import type { ReportDataReader } from './reportDataReader';
import { buildViewProvenance, resolveReportReadContext, type ReportBreakdownInput } from './reportReadContext';

export async function getReportBreakdown(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportBreakdownInput = {},
): Promise<ReportBreakdownResponse> {
  const context = await resolveReportReadContext(reader, scope, input, {
    event: 'report_breakdown_requested',
    name: 'focused entity breakdown',
    logFields: { campaignId: input.campaignId || null, entityLevel: input.entityLevel || null },
  });
  const { accounts, currency, filters, interpretation, range, readOptions, reconnectMessage, scopeWarnings, userId } = context;
  const [metrics, conversions] = await Promise.all([
    reader.loadMetricRowsForRange(userId, accounts, range, reconnectMessage, currency, filters, readOptions),
    usesAudienceGrowthMetric(interpretation)
      ? reader.loadConversionBreakdownRowsForRange(accounts, range, reconnectMessage, currency, filters, readOptions)
      : null,
  ]);
  const rows = filterRowsWithActivityInRange(aggregateRowsForRequestedBreakdownLevel(metrics.rows, filters.entityLevel));
  const warnings = mergeReportDataWarnings(scopeWarnings, metrics.warnings, conversions?.warnings || []);

  return {
    provenance: buildViewProvenance(context, warnings),
    startDate: range.start,
    endDate: range.end,
    currency,
    rows: rows.map(mapPerformanceRowToBreakdownRow),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
