import { logger } from '../../../lib/logger';
import type {
  CoreFunnelFilters,
  CoreFunnelMetricLoadOptions,
  CoreFunnelMetricReader,
  DateRange,
  MetricAggregateResult,
  MetricAggregateRow,
} from './coreFunnelDashboardService';
import { hasMissingAdMetrics } from '../reportContract/reportProvenance';
import type { AdPlatformSlug, ReportTrendPoint, ReportTrendResponse } from '../types';
import { type AdPulseTenantScope } from '../workspace/workspaceTenant';

type ReportTrendLoader = {
  getReportTrend(scope: AdPulseTenantScope, input?: {
    accountId?: string;
    accountIds?: string[];
    accountScopeKeys?: string[];
    allowReadMaintenance?: boolean;
    createConfigIfMissing?: boolean;
    endDate?: string;
    includeComparison?: boolean;
    platform?: AdPlatformSlug;
    platforms?: AdPlatformSlug[];
    startDate?: string;
  }): Promise<ReportTrendResponse>;
};

function finiteOrZero(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function hasMetricActivity(row: MetricAggregateRow) {
  return Boolean(row.spend) || row.linkClicks !== 0 || Boolean(row.intentSignals) || row.instagramProfileVisits !== 0;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The scope has no readable account. Cash and audience can still be shown, and ad figures become unavailable. */
export function isMissingAdAccountError(error: unknown) {
  const message = getErrorMessage(error);

  return message.startsWith('Select at least one connected live ad account')
    || message.startsWith('Reconnect your ad platform accounts')
    || message.startsWith('The selected ad account is no longer available')
    || message.startsWith('One or more selected ad accounts are no longer available')
    || message.startsWith('No connected') && message.includes('accounts');
}

export function buildMetricAggregateRowsFromReportTrendPoint(point: ReportTrendPoint): MetricAggregateRow[] {
  const rowsByPlatform = new Map<string, MetricAggregateRow>();

  point.rows.forEach((row) => {
    const current = rowsByPlatform.get(row.platform) || {
      date: point.date,
      source: row.platform,
      spend: 0,
      linkClicks: 0,
      intentSignals: null,
      instagramProfileVisits: 0,
    };

    current.spend = (current.spend ?? 0) + finiteOrZero(row.spend);
    current.linkClicks += finiteOrZero(row.clicks);
    if (row.conversions !== null) current.intentSignals = (current.intentSignals ?? 0) + finiteOrZero(row.conversions);
    current.instagramProfileVisits += finiteOrZero(row.instagramProfileVisits);
    rowsByPlatform.set(row.platform, current);
  });

  const platformRows = Array.from(rowsByPlatform.values()).filter(hasMetricActivity);
  if (platformRows.length > 0) {
    return platformRows;
  }

  const summaryRow = {
    date: point.date,
    source: 'ads',
    spend: finiteOrZero(point.summary.spend),
    linkClicks: finiteOrZero(point.summary.clicks),
    intentSignals: point.summary.conversions,
    instagramProfileVisits: finiteOrZero(point.summary.instagramProfileVisits),
  };

  return hasMetricActivity(summaryRow) ? [summaryRow] : [];
}

export class LiveReportMetricReader implements CoreFunnelMetricReader {
  constructor(private readonly reportTrendLoader: ReportTrendLoader) {}

  async loadMetricAggregates(
    scope: AdPulseTenantScope,
    range: DateRange,
    filters: CoreFunnelFilters = {},
    options: CoreFunnelMetricLoadOptions = {},
  ): Promise<MetricAggregateResult> {
    try {
      const trend = await this.reportTrendLoader.getReportTrend(scope, {
        startDate: range.start,
        endDate: range.end,
        includeComparison: false,
        ...(filters.platform ? { platform: filters.platform } : {}),
        ...(filters.platforms && filters.platforms.length > 0 ? { platforms: filters.platforms } : {}),
        ...(filters.accountId ? { accountId: filters.accountId } : {}),
        ...(filters.accountIds && filters.accountIds.length > 0 ? { accountIds: filters.accountIds } : {}),
        ...(filters.accountScopeKeys ? { accountScopeKeys: filters.accountScopeKeys } : {}),
        allowReadMaintenance: options.allowReadMaintenance,
        createConfigIfMissing: options.createConfigIfMissing,
      });

      const warnings = trend.warnings || [];
      const rows = trend.points.flatMap((point) => buildMetricAggregateRowsFromReportTrendPoint(point));
      const unconvertedRows = (trend.unconvertedActivity || []).map((activity): MetricAggregateRow => ({
        date: activity.date,
        source: activity.platform,
        spend: null,
        linkClicks: finiteOrZero(activity.clicks),
        intentSignals: activity.conversions,
        instagramProfileVisits: finiteOrZero(activity.instagramProfileVisits),
      }));
      const readCoverage = (relevantWarnings: typeof warnings) => (
        hasMissingAdMetrics(relevantWarnings) ? 'partial' as const : 'complete' as const
      );
      const isUnavailable = trend.provenance?.completeness === 'unavailable';
      return {
        rows: [...rows, ...unconvertedRows],
        // With no converted row at all, zero spend would be a guess.
        status: isUnavailable || (unconvertedRows.length > 0 && rows.length === 0) ? 'unavailable' : readCoverage(warnings),
        countStatus: isUnavailable ? 'unavailable' : readCoverage(warnings.filter(({ code }) => code !== 'missing_fx_rate')),
        warnings,
        ...(trend.provenance ? { provenance: trend.provenance } : {}),
      };
    } catch (error) {
      logger.warn('core_funnel_live_metric_load_failed', {
        stage: 'core_funnel',
        outcome: 'unavailable',
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        startDate: range.start,
        endDate: range.end,
        error,
      });

      if (isMissingAdAccountError(error)) {
        return {
          rows: [],
          status: 'unavailable',
          warnings: [{ code: 'scope_unavailable', message: `Ad spend and intent signals are unavailable. ${getErrorMessage(error)}.`.replace(/\.\.$/, '.'), affectedAccounts: [] }],
        };
      }

      throw error;
    }
  }
}
