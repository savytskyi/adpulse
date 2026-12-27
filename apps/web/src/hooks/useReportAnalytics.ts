import { useMemo } from 'react';
import { adPulseApi } from '../lib/api';
import { toDateInputValue, validateReportDateRange } from '../lib/reportDateRange';
import { buildReportAccountSelection, parseReportAccountSelection, resolveReportRequestAccountFilters, resolveReportRequestAccountSelection, type ReportAccountSelection } from '../lib/reportAccounts';
import type { ReportComparisonMode } from '../lib/reportComparison';
import { buildReportDistributionResponseFromTrend, buildReportSummaryResponseFromTrend, isUnavailableResult } from '../lib/reportDerivedAnalytics';
import type {
  ChangeMarker,
  IntegrationItem,
  LatestReport,
  ReportConversionBreakdownResponse,
  ReportGenerationOptions,
  ReportHourlyResponse,
  ReportingProvenance,
  ReportTrendResponse,
} from '../lib/types';
import type { CampaignStatusFilter } from '../lib/reportTable';
import { defaultReportAttributionModel, type ReportAttributionModel } from '../lib/reportAttribution';
import { useReportRequest } from './useReportRequest';

export type ReportAnalyticsSource = 'trend' | 'run' | 'none';
const noChangeMarkers: ChangeMarker[] = [];
type ReportAnalyticsPlatform = Exclude<IntegrationItem['platform'], 'telegram'>;

function normalizeReportAccountId(platform: ReportAnalyticsPlatform, accountId: string) {
  const normalized = accountId.trim();
  return platform === 'meta' ? normalized.replace(/^act_/, '') : normalized;
}

function reportAccountIdsMatch(platform: ReportAnalyticsPlatform, left: string, right: string) {
  return normalizeReportAccountId(platform, left) === normalizeReportAccountId(platform, right);
}

function matchesScopeKeys(platform: ReportAnalyticsPlatform, accountId: string, scopeKeys?: string[]) {
  return !scopeKeys || scopeKeys.some((key) => {
    const pair = parseReportAccountSelection(key);
    return pair.platform === platform && pair.accountId !== null && reportAccountIdsMatch(platform, accountId, pair.accountId);
  });
}

export function hasLiveReportAccountForRequest(
  integrations: IntegrationItem[] | undefined,
  requestOptions: Pick<ReportGenerationOptions, 'accountId' | 'accountIds' | 'accountScopeKeys' | 'platform' | 'platforms'>,
) {
  if (!integrations) {
    return true;
  }

  return integrations.some((integration) => {
    const platform = integration.platform;
    if (platform === 'telegram' || integration.status !== 'CONNECTED') {
      return false;
    }

    if (requestOptions.platform && platform !== requestOptions.platform) {
      return false;
    }

    if (requestOptions.platforms && requestOptions.platforms.length > 0 && !requestOptions.platforms.includes(platform as ReportAnalyticsPlatform)) {
      return false;
    }

    const selectedAccountIds = new Set(integration.selectedAccountIds);
    const selectedAccounts = integration.accounts.filter((account) => account.isSelected || selectedAccountIds.has(account.id));

    return selectedAccounts.some((account) => {
      if (!matchesScopeKeys(platform as ReportAnalyticsPlatform, account.externalAccountId, requestOptions.accountScopeKeys)) return false;
      if (requestOptions.accountId) {
        return reportAccountIdsMatch(platform as ReportAnalyticsPlatform, account.externalAccountId, requestOptions.accountId);
      }

      return !requestOptions.accountIds
        || requestOptions.accountIds.length === 0
        || requestOptions.accountIds.some((accountId) => reportAccountIdsMatch(platform as ReportAnalyticsPlatform, account.externalAccountId, accountId));
    });
  });
}

export function buildReportAnalyticsOptions(
  startDate: string,
  endDate: string,
  selectedPlatform: string,
  selectedAccount: ReportAccountSelection,
  selectedStatus: CampaignStatusFilter,
  attributionModel: ReportAttributionModel = defaultReportAttributionModel,
  selectedAccountSelections?: ReportAccountSelection[],
): ReportGenerationOptions {
  const accountSelection = selectedAccountSelections && selectedAccountSelections.length > 0
    ? resolveReportRequestAccountFilters(selectedPlatform, selectedAccountSelections)
    : resolveReportRequestAccountSelection(selectedPlatform, selectedAccount);

  return {
    startDate,
    endDate,
    ...('platform' in accountSelection && accountSelection.platform ? { platform: accountSelection.platform as ReportAnalyticsPlatform } : {}),
    ...('platforms' in accountSelection && accountSelection.platforms ? { platforms: accountSelection.platforms } : {}),
    ...('accountId' in accountSelection && accountSelection.accountId ? { accountId: accountSelection.accountId } : {}),
    ...('accountIds' in accountSelection && accountSelection.accountIds ? { accountIds: accountSelection.accountIds } : {}),
    ...('accountScopeKeys' in accountSelection && accountSelection.accountScopeKeys ? { accountScopeKeys: accountSelection.accountScopeKeys } : {}),
    ...(selectedStatus !== 'all' ? { status: selectedStatus } : {}),
    ...(attributionModel !== defaultReportAttributionModel ? { attributionModel } : {}),
  };
}

function matchesProvenance(left?: ReportingProvenance, right?: ReportingProvenance) {
  return !left || !right || (
    left.workspaceId === right.workspaceId
    && left.range.start === right.range.start && left.range.end === right.range.end
    && left.timezone === right.timezone && left.currency === right.currency
    && JSON.stringify(left.accountScopeKeys) === JSON.stringify(right.accountScopeKeys)
  );
}

export function useReportAnalytics({
  comparisonMode,
  endDate,
  enabled = true,
  includeComparison,
  integrations,
  loadConversionBreakdown = true,
  loadHourly = true,
  selectedAccount,
  selectedAccountSelections,
  selectedPlatform,
  selectedRun,
  selectedStatus,
  startDate,
  attributionModel,
  markerRefreshKey,
  token,
  workspaceId,
}: {
  comparisonMode: ReportComparisonMode;
  endDate: string;
  enabled?: boolean;
  includeComparison: boolean;
  integrations?: IntegrationItem[];
  loadConversionBreakdown?: boolean;
  loadHourly?: boolean;
  selectedAccount: ReportAccountSelection;
  selectedAccountSelections?: ReportAccountSelection[];
  selectedPlatform: string;
  selectedRun: LatestReport | null;
  selectedStatus: CampaignStatusFilter;
  startDate: string;
  attributionModel: ReportAttributionModel;
  markerRefreshKey: number;
  token: string | null;
  workspaceId?: string | null;
}) {
  const shouldLoadComparison = includeComparison && comparisonMode !== 'none';
  const requestOptions = useMemo(
    () => buildReportAnalyticsOptions(startDate, endDate, selectedPlatform, selectedAccount, selectedStatus, attributionModel, selectedAccountSelections),
    [attributionModel, endDate, selectedAccount, selectedAccountSelections, selectedPlatform, selectedStatus, startDate],
  );
  const selectedRunMatchesSelectedRange = Boolean(
    selectedRun
    && toDateInputValue(selectedRun.periodStart) === startDate
    && toDateInputValue(selectedRun.periodEnd) === endDate
    && (!selectedRun.provenance || selectedRun.provenance.workspaceId === workspaceId),
  );
  const runMatchesAdScope = useMemo(() => {
    const provenance = selectedRun?.provenance;
    if (!provenance) return true;
    const accounts = (integrations || []).flatMap((integration) => {
      const platform = integration.platform;
      if (platform === 'telegram' || integration.status !== 'CONNECTED') return [];
      if (requestOptions.platform && platform !== requestOptions.platform) return [];
      if (requestOptions.platforms?.length && !requestOptions.platforms.includes(platform)) return [];
      return integration.accounts.filter((account) => {
        if (!account.isSelected && !integration.selectedAccountIds.includes(account.id)) return false;
        if (!matchesScopeKeys(platform, account.externalAccountId, requestOptions.accountScopeKeys)) return false;
        const requestedIds = requestOptions.accountIds ?? (requestOptions.accountId ? [requestOptions.accountId] : []);
        return requestedIds.length === 0 || requestedIds.some((id) => reportAccountIdsMatch(platform, account.externalAccountId, id));
      }).map((account) => buildReportAccountSelection(platform, normalizeReportAccountId(platform, account.externalAccountId)));
    });
    const requestedScopes = [...new Set(accounts)].sort();
    const storedScopes = [...provenance.accountScopeKeys].sort();
    return selectedStatus === (provenance.statusFilter || 'all')
      && attributionModel === (provenance.attributionModel || defaultReportAttributionModel)
      && JSON.stringify(requestedScopes) === JSON.stringify(storedScopes);
  }, [attributionModel, integrations, requestOptions, selectedRun, selectedStatus]);
  const canLoadLiveReportAnalytics = useMemo(
    () => hasLiveReportAccountForRequest(integrations, requestOptions),
    [integrations, requestOptions],
  );
  const canLoad = enabled && Boolean(token) && !validateReportDateRange(startDate, endDate);
  const queryScope = JSON.stringify([token, workspaceId, requestOptions]);
  const context = { startDate, endDate, filters: requestOptions, workspaceId: workspaceId ?? null };

  const trend = useReportRequest<ReportTrendResponse>({
    key: canLoad && canLoadLiveReportAnalytics
      ? JSON.stringify([queryScope, shouldLoadComparison ? comparisonMode : null, markerRefreshKey]) : null,
    load: (signal) => adPulseApi.getReportTrend(token!, shouldLoadComparison
      ? { ...requestOptions, includeComparison: true, comparisonMode } : requestOptions, workspaceId, signal),
    fallbackError: 'Trend data unavailable',
    context: { area: 'report_trend', ...context },
  });
  const markers = useReportRequest<ChangeMarker[]>({
    key: canLoad ? JSON.stringify([token, workspaceId, startDate, endDate, markerRefreshKey]) : null,
    load: (signal) => adPulseApi.listChangeMarkers(token!, { startDate, endDate, includeEvaluation: true }, workspaceId, signal),
    fallbackError: 'Change markers unavailable',
    context: { area: 'report_change_markers', ...context },
  });
  const conversions = useReportRequest<ReportConversionBreakdownResponse>({
    key: canLoad && loadConversionBreakdown && canLoadLiveReportAnalytics ? queryScope : null,
    load: (signal) => adPulseApi.getReportConversionBreakdown(token!, requestOptions, workspaceId, signal),
    fallbackError: 'Conversion breakdown unavailable',
    context: { area: 'report_conversion_breakdown', ...context },
  });
  const hourly = useReportRequest<ReportHourlyResponse>({
    key: canLoad && loadHourly && canLoadLiveReportAnalytics ? queryScope : null,
    load: (signal) => adPulseApi.getReportHourly(token!, requestOptions, workspaceId, signal),
    fallbackError: 'Hourly breakdown unavailable',
    context: { area: 'report_hourly', ...context },
  });

  const currentTrend = trend.response;
  const previousTrend = useMemo<ReportTrendResponse | null>(() => (currentTrend?.comparison ? {
    startDate: currentTrend.comparison.startDate,
    endDate: currentTrend.comparison.endDate,
    currency: currentTrend.currency,
    provenance: currentTrend.comparison.provenance,
    warnings: currentTrend.comparison.warnings,
    attribution: currentTrend.comparison.attribution,
    summary: currentTrend.comparison.summary,
    points: currentTrend.comparison.points,
    comparison: null,
  } : null), [currentTrend]);
  const comparisonError = !shouldLoadComparison ? null
    : trend.error || (currentTrend && !currentTrend.comparison ? 'Comparison trend data unavailable' : null);
  const conversionBreakdownResponse = matchesProvenance(currentTrend?.provenance, conversions.response?.provenance) ? conversions.response : null;
  const hourlyBreakdown = matchesProvenance(currentTrend?.provenance, hourly.response?.provenance) ? hourly.response : null;

  const summaryResponse = useMemo(
    () => (currentTrend ? buildReportSummaryResponseFromTrend(currentTrend) : null),
    [currentTrend],
  );
  const distributionResponse = useMemo(
    () => (currentTrend && !isUnavailableResult(currentTrend) ? buildReportDistributionResponseFromTrend(currentTrend) : null),
    [currentTrend],
  );

  const analyticsSource: ReportAnalyticsSource = currentTrend && !isUnavailableResult(currentTrend)
    ? 'trend'
    : selectedRunMatchesSelectedRange && runMatchesAdScope && selectedRun?.currency
      ? 'run'
      : 'none';

  return {
    analyticsSource,
    changeMarkers: markers.response ?? noChangeMarkers,
    changeMarkersError: markers.error,
    changeMarkersLoading: markers.loading,
    chartError: trend.error,
    comparisonError,
    conversionBreakdownError: conversions.error,
    conversionBreakdownLoading: conversions.loading,
    conversionBreakdownResponse,
    currentTrend,
    distributionError: null,
    distributionLoading: trend.loading,
    distributionResponse,
    hourlyBreakdown,
    hourlyError: hourly.error,
    hourlyLoading: hourly.loading,
    previousTrend,
    selectedRunMatchesSelectedRange: selectedRunMatchesSelectedRange && runMatchesAdScope,
    summaryError: null,
    summaryLoading: trend.loading,
    summaryResponse,
    trendLoading: trend.loading,
  };
}
