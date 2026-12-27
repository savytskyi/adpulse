import { attachAudienceGrowthMetricToBreakdownSummary } from '../adMetrics/audienceGrowthMetrics';
import { filterRowsWithActivityInRange } from '../adMetrics/reportActivity';
import { mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import type { ReportConversionBreakdownResponse } from '../types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import type { ReportDataReader } from './reportDataReader';
import { hasMissingAdMetrics, hasNoReadableAccount } from '../reportContract/reportProvenance';
import { buildViewProvenance, resolveReportReadContext, type ReportViewInput } from './reportReadContext';
import { summarizeRows } from './reportSummaries';

export async function getReportConversionBreakdown(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportViewInput = {},
): Promise<ReportConversionBreakdownResponse> {
  const context = await resolveReportReadContext(reader, scope, input, {
    event: 'report_conversion_breakdown_requested', name: 'conversion breakdown view',
  });
  const { accounts, currency, filters, interpretation, range, readOptions, reconnectMessage, scopeWarnings } = context;
  const [campaigns, conversions] = await Promise.all([
    reader.loadCampaignRowsForRange(accounts, range, reconnectMessage, currency, filters, readOptions),
    reader.loadConversionBreakdownRowsForRange(accounts, range, reconnectMessage, currency, filters, readOptions),
  ]);
  const warnings = mergeReportDataWarnings(scopeWarnings, campaigns.warnings, conversions.warnings);
  const adDataUnavailable = accounts.length > 0 && hasNoReadableAccount(accounts, campaigns.warnings);
  const breakdown = attachAudienceGrowthMetricToBreakdownSummary(
    conversions.summary,
    hasMissingAdMetrics(warnings) ? null : campaigns.rows.reduce((sum, row) => sum + row.spend, 0),
    interpretation,
  ) || conversions.summary;

  return {
    provenance: buildViewProvenance(context, warnings),
    startDate: range.start,
    endDate: range.end,
    currency,
    ...breakdown,
    totalConversions: adDataUnavailable ? null : summarizeRows(filterRowsWithActivityInRange(campaigns.rows)).conversions,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
