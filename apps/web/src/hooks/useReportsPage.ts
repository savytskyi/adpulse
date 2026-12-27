import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTopNavAudienceCalculationControl, useTopNavDateRangeControl, useTopNavReportAccountFilterControl, type TopNavReportFilterOption } from '../context/TopNavContext';
import { useMobileAttributionReport } from './useMobileAttributionReport';
import { useCoreFunnelDashboard } from './useCoreFunnelDashboard';
import { useDomainRatingReport } from './useDomainRatingReport';
import { useAudienceChannelReports } from './reports/useAudienceChannelReports';
import { useSalesReport } from './reports/useSalesReport';
import { useReportChangeMarkers } from './useReportChangeMarkers';
import { buildReportAnalyticsOptions, useReportAnalytics } from './useReportAnalytics';
import { useReportBreakdown } from './useReportBreakdown';
import { useReportKeyMetricsTrend } from './useReportKeyMetricsTrend';
import { useReportRowsModel } from './useReportRowsModel';
import { useReportSectionStates } from './useReportSectionStates';
import { useReportsPageData } from './useReportsPageData';
import { useReportsPageModel } from './useReportsPageModel';
import { useTelegramTrackingReport } from './useTelegramTrackingReport';
import { useFunnelImpactData } from './reports/useFunnelImpactData';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';
import { buildEmptyFunnelImpactResponse } from '../services/reports/emptyFunnelImpact';
import { buildOrganicSocialSourceFilterValue, directOrganicSocialReportProviderSet, isOrganicSocialSourceFilterValue } from '../lib/organicSocialSources';
import { reportTabDatasets } from '../lib/reportTabData';
import { type ReportAttributionModel } from '../lib/reportAttribution';
import { resolveReportTabFromPathname, resolveReportTabFromSearchParams } from '../lib/reportTabs';
import { getDefaultChangeDateForRange, getDefaultLastTwoWeeksDateRange, writeStoredSharedDateRange } from '../lib/dateRanges';
import { writeStoredAudienceCalculationMode } from '../lib/audienceCalculationPreference';
import { writeStoredJson } from '../lib/localStorage';
import { getKeyMetricsTrendWindow } from '../lib/reportKeyMetricsTrend';
import { getComparisonDateRange } from '../lib/reportComparison';
import { filterReportTrendPoints } from '../lib/reportRowsModel';
import { buildFallbackReportAccountOptions, buildReportAccountOptionsFromRows, parseReportAccountSelection } from '../lib/reportAccounts';
import { groupTrendPoints, type ReportBreakdownMode, type ReportBubbleMetric, type ReportGrouping, type ReportMetricKey, type ReportScatterYAxis } from '../lib/reportsDashboard';
import { formatRelativeDate } from '../lib/formatters';
import { buildConversionMetricCopy } from '../lib/conversionOutcomeInterpretation';
import { getDefaultCampaignSortDirection, getPlatformLabel, type CampaignSortColumn, type CampaignTriageFilter } from '../lib/reportTable';
import { type ReportSectionKey, type ReportViewState, loadStoredReportViewState, readInitialReportQueryState, shouldIgnoreStoredReportViewState, REPORT_VIEW_STORAGE_KEY } from '../lib/reportViewState';
import type { OrganicSocialProvider, WorkspaceSummary } from '../lib/types';

const kpiMetricKeys: Array<'spend' | 'revenue' | 'roas' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit' | 'cpc' | 'ctr' | 'impressions' | 'clicks'> = ['spend', 'revenue', 'roas', 'conversions', 'instagramFollows', 'instagramProfileVisits', 'cpa', 'costPerInstagramFollow', 'costPerInstagramProfileVisit', 'cpc', 'ctr', 'impressions', 'clicks'];

const spendProviderByReportPlatform = {
  google: 'google_ads',
  linkedin: 'linkedin_ads',
  meta: 'meta_ads',
  reddit: 'reddit_ads',
  tiktok: 'tiktok_ads',
} as const;

const emptyDateRange = { startDate: '', endDate: '' };

const connectedAccountStatuses = new Set(['CONNECTED', 'RECONNECT_REQUIRED']);
function getSpendProviderForReportPlatform(platform: string | null) {
  return platform && platform in spendProviderByReportPlatform
    ? spendProviderByReportPlatform[platform as keyof typeof spendProviderByReportPlatform]
    : null;
}

function buildTopNavOptions(options: Array<{ groupLabel?: string; groupValue?: string; label: string; value: string; description?: string }>): TopNavReportFilterOption[] {
  return options
    .map((option) => ({
      description: option.description,
      groupLabel: option.groupLabel,
      groupValue: option.groupValue,
      label: option.label,
      value: option.value,
    }))
    .sort((left, right) => (left.groupLabel || '').localeCompare(right.groupLabel || '') || left.label.localeCompare(right.label));
}

export function useReportsPage(selectedWorkspace: WorkspaceSummary | null) {
  const { token: accessToken, user } = useAuth();
  const selectedWorkspaceId = selectedWorkspace?.id ?? null;
  const token = selectedWorkspaceId ? accessToken : null;
  const location = useLocation();
  const [initialQueryState] = useState(() => readInitialReportQueryState(getDefaultLastTwoWeeksDateRange()));
  const [viewState, setViewState] = useState(() => {
    const { selectedAccountId, ...preferences } = loadStoredReportViewState(
      initialQueryState.viewStateOverrides, shouldIgnoreStoredReportViewState(initialQueryState),
    );
    return { ...preferences, accountIds: selectedAccountId === 'all' ? [] : [selectedAccountId] };
  });
  const hasInitialDateSelection = initialQueryState.hasDateOverride || initialQueryState.runId !== null;
  const [dateRange, setDateRange] = useState(() => initialQueryState.hasDateOverride
    ? { startDate: initialQueryState.startDate, endDate: initialQueryState.endDate } : null);
  const selectedDateRange = dateRange ?? emptyDateRange;
  const { startDate, endDate } = selectedDateRange;
  const [requestedChartMetric, setChartMetric] = useState<ReportMetricKey>('spend');
  const [chartGrouping, setChartGrouping] = useState<ReportGrouping>('day');
  const [chartBreakdown, setChartBreakdown] = useState<ReportBreakdownMode>('total');
  const [comparisonRequested, setCompareWithPrevious] = useState(true);
  const [topCampaignCount, setTopCampaignCount] = useState(5);
  const [requestedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);
  const [audienceSourceIds, setAudienceSourceIds] = useState<string[]>([]);
  const [paymentProviders, setPaymentProviders] = useState<string[]>([]);
  const [audienceCalculationMode, setAudienceCalculationMode] = useState<AudienceCalculationMode>(initialQueryState.audienceCalculationMode);
  const [scatterYAxis, setScatterYAxis] = useState<ReportScatterYAxis>('roas');
  const [requestedBubbleMetric, setBubbleMetric] = useState<ReportBubbleMetric>('conversions');
  const [searchQuery, setSearchQuery] = useState(initialQueryState.searchQuery);
  const reportFocus = initialQueryState.focus;
  const [selectedCampaignTriage, setSelectedCampaignTriage] = useState<CampaignTriageFilter>('all');
  const [selectedAttributionModel, setSelectedAttributionModel] = useState<ReportAttributionModel>(initialQueryState.attributionModel);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const activeReportTab = useMemo(
    () => resolveReportTabFromPathname(location.pathname) || resolveReportTabFromSearchParams(new URLSearchParams(location.search)),
    [location.pathname, location.search],
  );
  const datasets = reportTabDatasets[activeReportTab];
  const { collapsedSections, selectedPlatform: preferredPlatform, accountIds, selectedStatus } = viewState;
  const isWorkspaceReadOnly = selectedWorkspace ? !selectedWorkspace.canWrite : false;
  const workspaceReadOnlyMessage = 'Only the workspace owner can log or edit report changes. Guests can view reports.';
  const { actionError, actionMessage, adStatus, audienceConnections, deliveryChannels, handleExport, handleOpenRun, handlePreview, handleSendNow, integrations, loadNotices, loadingRunId, organicSocialConnections, paymentConnections, reportActionState, reportConfig, reportsLoaded, runs, runsLoading, selectedRun, accountScope } = useReportsPageData({
    audienceCalculationMode, canWrite: !isWorkspaceReadOnly, datasets, endDate, initialQueryState, reportFocus, searchQuery, selectedAttributionModel, selectedPlatform: preferredPlatform, selectedReportAdAccountIds: accountIds, selectedStatus, setDateRange, startDate, token, workspaceId: selectedWorkspaceId,
  });
  const directOrganicSocialReportSourceOptions = useMemo(() => (organicSocialConnections?.connections || [])
    .filter((connection) => directOrganicSocialReportProviderSet.has(connection.provider) && connectedAccountStatuses.has(connection.status))
    .map((connection) => ({
      description: connection.status === 'RECONNECT_REQUIRED' ? 'Reconnect required' : connection.externalAccountId,
      groupValue: connection.provider,
      groupLabel: connection.providerLabel,
      label: connection.externalAccountName,
      value: buildOrganicSocialSourceFilterValue(connection.provider, connection.externalAccountId),
    })), [organicSocialConnections]);
  const reportFilterAudienceSourceOptions = useMemo(() => buildTopNavOptions(
    [
      ...(audienceConnections?.sources || [])
        .filter((source) => connectedAccountStatuses.has(source.status))
        .map((source) => ({
          description: source.sourceId,
          groupValue: source.provider,
          groupLabel: source.providerLabel,
          label: source.sourceName,
          value: source.id,
        })),
      ...directOrganicSocialReportSourceOptions,
    ],
  ), [audienceConnections, directOrganicSocialReportSourceOptions]);
  const reportFilterPaymentProviderOptions = useMemo(() => buildTopNavOptions(
    (paymentConnections?.statuses || [])
      .filter((status) => status.isConfigured && connectedAccountStatuses.has(status.status))
      .map((status) => ({
        description: status.accountName || undefined,
        groupValue: status.provider,
        groupLabel: status.label,
        label: status.label,
        value: status.provider,
      })),
  ), [paymentConnections]);
  const selectedAudienceOptions = useMemo(
    () => reportFilterAudienceSourceOptions.filter((option) => audienceSourceIds.includes(option.value)),
    [audienceSourceIds, reportFilterAudienceSourceOptions],
  );
  const selectedAudienceSourceIds = useMemo(() => selectedAudienceOptions.map((option) => option.value), [selectedAudienceOptions]);
  const selectedAudienceProviders = [...new Set(selectedAudienceOptions.flatMap((option) => option.groupValue ?? []))];
  const selectedAudienceScopeMode = selectedAudienceSourceIds.length > 0 ? 'custom' : 'all';
  const selectedFunnelAudienceProviders = selectedAudienceProviders.filter((provider) => !directOrganicSocialReportProviderSet.has(provider as OrganicSocialProvider));
  const selectedFunnelAudienceSourceIds = selectedAudienceSourceIds.filter((sourceId) => !isOrganicSocialSourceFilterValue(sourceId));
  const funnelAudienceFilterExcludesFunnelData = selectedAudienceSourceIds.length > 0 && selectedFunnelAudienceSourceIds.length === 0;
  const selectedTelegramChatIds = selectedAudienceOptions.filter((source) => source.groupValue === 'telegram').map((source) => source.value);
  const selectedPaymentProviders = useMemo(() => paymentConnections
    ? paymentProviders.filter((provider) => reportFilterPaymentProviderOptions.some((option) => option.value === provider))
    : paymentProviders, [paymentConnections, paymentProviders, reportFilterPaymentProviderOptions]);
  const reportingTimezone = reportConfig?.timezone || 'UTC';
  const waitingForLinkedRange = Boolean(initialQueryState.runId && !initialQueryState.hasDateOverride && loadingRunId && !selectedRun);
  const scopedAnalyticsReady = reportsLoaded && !waitingForLinkedRange;
  const { selectedAccountId, selectedPlatform, selectedReportAdAccountIds, request: selectedReportAccountRequest } = accountScope;
  const selectedReportAdAccountSelectionsForRequest = selectedReportAdAccountIds.length ? selectedReportAdAccountIds : undefined;
  const effectiveSelectedAccountFilter = selectedReportAdAccountSelectionsForRequest ?? selectedAccountId;
  const comparisonMode = reportConfig?.comparisonMode ?? 'previousPeriod';
  const compareWithPrevious = comparisonMode !== 'none' && comparisonRequested;
  const spendScope = useMemo(() => {
    const selections = selectedReportAdAccountIds.map(parseReportAccountSelection);
    const providers = selections.flatMap(({ platform }) => getSpendProviderForReportPlatform(platform || selectedPlatform) ?? []);
    const adAccountIds = selections.flatMap(({ platform, accountId }) => integrations
      .filter((integration) => integration.platform === (platform || selectedPlatform))
      .flatMap((integration) => integration.accounts.filter((account) => account.externalAccountId === accountId).map((account) => account.id)));
    return { spendProviders: [...new Set(providers)], adAccountIds: [...new Set(adAccountIds)] };
  }, [integrations, selectedPlatform, selectedReportAdAccountIds]);

  const { activeMarkerDraft, activeMarkerId, beginMarkerEdit, changeMarkerCampaigns, closeMarkerDialog, editingMarker, handleDeleteMarker, handleMarkerGroupSelect, handleSaveMarker, markerActionError, markerActionLoading, markerActionMessage, markerFormState, markerRefreshKey, openMarkerComposer, pendingMarkerDate, setActiveMarkerId, setMarkerFormState } = useReportChangeMarkers({ canWrite: !isWorkspaceReadOnly, preloadCampaigns: datasets.has('adAnalytics'), selectedAccountId, selectedPlatform, token, workspaceId: selectedWorkspaceId, topNavDate: getDefaultChangeDateForRange(selectedDateRange, reportingTimezone) });

  function isSectionCollapsed(sectionKey: ReportSectionKey) {
    return collapsedSections.includes(sectionKey);
  }

  function toggleSection(sectionKey: ReportSectionKey) {
    setViewState((current) => ({
      ...current,
      collapsedSections: current.collapsedSections.includes(sectionKey)
        ? current.collapsedSections.filter((section) => section !== sectionKey)
        : [...current.collapsedSections, sectionKey],
    }));
  }

  const { analyticsSource, changeMarkers, changeMarkersError, chartError, comparisonError, conversionBreakdownError, conversionBreakdownLoading, conversionBreakdownResponse, currentTrend, distributionError, distributionLoading, distributionResponse, hourlyBreakdown, hourlyError, hourlyLoading, previousTrend, selectedRunMatchesSelectedRange, summaryError, summaryLoading, summaryResponse, trendLoading } = useReportAnalytics({
    attributionModel: selectedAttributionModel, comparisonMode, enabled: scopedAnalyticsReady && datasets.has('adAnalytics'), endDate, includeComparison: compareWithPrevious, integrations, loadConversionBreakdown: datasets.has('conversionBreakdown'), loadHourly: datasets.has('hourly'), markerRefreshKey, selectedAccount: selectedAccountId, selectedAccountSelections: selectedReportAdAccountSelectionsForRequest, selectedPlatform, selectedRun, selectedStatus, startDate, token, workspaceId: selectedWorkspaceId,
  });
  const hasLowerLevelFocus = (reportFocus.entityLevel === 'adset' || reportFocus.entityLevel === 'ad') && Boolean(reportFocus.entityId);
  const { breakdownError, breakdownLoading, breakdownResponse } = useReportBreakdown({
    attributionModel: selectedAttributionModel, campaignId: reportFocus.campaignId, enabled: !waitingForLinkedRange && activeReportTab === 'ads' && hasLowerLevelFocus, entityLevel: hasLowerLevelFocus ? reportFocus.entityLevel : null, endDate, selectedAccount: selectedAccountId, selectedPlatform, selectedStatus, startDate, token, workspaceId: selectedWorkspaceId,
  });
  const { comparisonUnavailable: funnelImpactComparisonUnavailable, comparisonSignalsResponse: funnelImpactComparisonSignalsResponse, errorMessages: funnelImpactErrorMessages, loading: funnelImpactLoading, paymentsResponse: funnelImpactPaymentsResponse, response: funnelImpactResponse, signalsResponse: funnelImpactSignalsResponse } = useFunnelImpactData({
    comparisonMode, enabled: scopedAnalyticsReady && !funnelAudienceFilterExcludesFunnelData && datasets.has('funnelImpact'), endDate, fallbackCurrency: user?.preferredCurrency, filters: { ...spendScope, aggregateAudience: true, aggregateSpend: true, audienceMetric: 'growth', audienceScopeMode: selectedAudienceScopeMode, audienceProviders: selectedFunnelAudienceProviders, audienceSourceIds: selectedFunnelAudienceSourceIds, campaignIds: [], paymentProviders: selectedPaymentProviders }, includeComparison: compareWithPrevious, includeTrendWindow: activeReportTab === 'business', startDate, token, workspaceId: selectedWorkspaceId,
  });
  const coreFunnelFilters = {
    ...selectedReportAccountRequest,
    audienceProviders: selectedFunnelAudienceProviders,
    audienceSourceIds: selectedFunnelAudienceSourceIds,
    paymentProviders: selectedPaymentProviders,
  };
  const { error: coreFunnelError, loading: coreFunnelLoading, response: coreFunnelResponse } = useCoreFunnelDashboard({ ...coreFunnelFilters, comparisonMode, enabled: scopedAnalyticsReady && !funnelAudienceFilterExcludesFunnelData && datasets.has('coreFunnel'), endDate, startDate, token, workspaceId: selectedWorkspaceId });
  const { error: mobileAttributionError, loading: mobileAttributionLoading, response: mobileAttributionResponse } = useMobileAttributionReport({ enabled: !waitingForLinkedRange && datasets.has('mobileAttribution'), endDate, providers: ['appsflyer'], startDate, token, workspaceId: selectedWorkspaceId });
  const audienceChannels = useAudienceChannelReports({
    active: scopedAnalyticsReady && datasets.has('audienceChannels'), audienceConnections, comparisonRange: compareWithPrevious ? getComparisonDateRange(startDate, endDate, comparisonMode) : null, endDate, selectedAudienceProviders, selectedAudienceSourceIds, startDate, token, workspaceId: selectedWorkspaceId,
  });
  const sales = useSalesReport({
    enabled: !waitingForLinkedRange && datasets.has('payments') && activeReportTab === 'sales',
    includeAdsPayers: !waitingForLinkedRange && datasets.has('payments') && activeReportTab === 'ads' && !funnelAudienceFilterExcludesFunnelData,
    startDate, endDate, paymentProviders: selectedPaymentProviders, paymentConnections, token, workspaceId: selectedWorkspaceId,
  });
  const { error: domainRatingError, loading: domainRatingLoading, response: domainRatingResponse } = useDomainRatingReport({ enabled: !waitingForLinkedRange && datasets.has('domainRating') && Boolean(selectedWorkspace?.domainRatingTarget), endDate, startDate, token, workspaceId: selectedWorkspaceId });
  const { error: telegramTrackingError, loading: telegramTrackingLoading, response: telegramTrackingResponse } = useTelegramTrackingReport({
    aggregateChats: true, adPlatforms: [], chatConnectionIds: selectedTelegramChatIds, enabled: !waitingForLinkedRange && datasets.has('telegram'), endDate, sources: [], startDate, token, workspaceId: selectedWorkspaceId,
  });

  useEffect(() => {
    const { accountIds, ...preferences } = viewState;
    writeStoredJson(REPORT_VIEW_STORAGE_KEY, { ...preferences, selectedAccountId: accountIds.length === 1 ? accountIds[0] : 'all' } satisfies ReportViewState);
  }, [viewState]);

  useEffect(() => {
    writeStoredAudienceCalculationMode(audienceCalculationMode);
  }, [audienceCalculationMode]);

  const { accountOptions, analyticsRowsBase, availableScatterAxes, campaignActiveDays, campaignContextLabels, canUseLiveDistributionResponse, canUseLiveSummaryResponse, chartLabels, chartSeries, conversionBreakdownSummary, currentSummary, displayMetricDeltas, displaySummary, distributionCampaignContextLabels, executiveSummary, filteredCurrentTrendPoints, filteredHourlyCells, filteredPreviousTrendPoints, filteredRows, groupedCurrentTrend, groupedPreviousTrend, hasInstagramFollowData, hasInstagramProfileVisitData, hasScopedCampaignFocus, insightCards, movers, platformOptions, reportAttribution, reportCurrency, reportFocusResolution, reportInterpretation, reportOutcomeInterpretation, resolvedScatterYAxis, chartMetric, selectedCampaignIds, sortColumn, sortDirection, searchedRows, shouldUseRowDerivedSummary, sortedRows, triageBenchmarks, triageCounts, triageLabelContext, triageOptions, triageRangeDays, triageSummary } = useReportRowsModel({
    analyticsSource, breakdownResponse, chartBreakdown, chartGrouping, chartMetric: requestedChartMetric, compareWithPrevious, conversionBreakdownResponse, currentTrend, deferredSearchQuery, distributionResponse, hourlyBreakdown, integrations, previousTrend, reportConfig, reportFocus, scatterYAxis, selectedAccountId: effectiveSelectedAccountFilter, selectedCampaignIds: requestedCampaignIds, selectedCampaignTriage, selectedPlatform, selectedRun, selectedStatus, sortColumn: viewState.sortColumn, sortDirection: viewState.sortDirection, summaryResponse, topCampaignCount, userPreferredCurrency: user?.preferredCurrency,
  });
  const keyMetricsTrendWindow = useMemo(() => getKeyMetricsTrendWindow(startDate, endDate), [endDate, startDate]);
  const keyMetricsTrendRequestOptions = useMemo(
    () => buildReportAnalyticsOptions(keyMetricsTrendWindow.startDate, keyMetricsTrendWindow.endDate, selectedPlatform, selectedAccountId, selectedStatus, selectedAttributionModel, selectedReportAdAccountSelectionsForRequest),
    [keyMetricsTrendWindow.endDate, keyMetricsTrendWindow.startDate, selectedAccountId, selectedAttributionModel, selectedPlatform, selectedReportAdAccountSelectionsForRequest, selectedStatus],
  );
  const keyMetricsTrend = useReportKeyMetricsTrend({
    comparisonMode,
    coreFunnelFilters,
    enabled: scopedAnalyticsReady && datasets.has('keyMetricsTrend') && !funnelAudienceFilterExcludesFunnelData,
    requestOptions: keyMetricsTrendRequestOptions,
    token,
    trendWindow: keyMetricsTrendWindow,
    workspaceId: selectedWorkspaceId,
  });
  const keyMetricsFetchedTrendPoints = useMemo(() => {
    if (!keyMetricsTrend.trendResponse) {
      return [];
    }

    return filterReportTrendPoints({
      hasScopedCampaignFocus,
      points: keyMetricsTrend.trendResponse.points,
      reportFocusSelectionIds: reportFocusResolution.campaignSelectionIds,
      selectedAccountId: effectiveSelectedAccountFilter,
      selectedPlatform,
      selectedStatus,
    });
  }, [effectiveSelectedAccountFilter, hasScopedCampaignFocus, keyMetricsTrend.trendResponse, reportFocusResolution.campaignSelectionIds, selectedPlatform, selectedStatus]);
  const keyMetricsGroupedCurrentTrend = useMemo(
    () => groupTrendPoints(
      keyMetricsTrendWindow.mode === 'lastMonth' && keyMetricsFetchedTrendPoints.length > 0
        ? keyMetricsFetchedTrendPoints
        : filteredCurrentTrendPoints,
      'day',
    ),
    [filteredCurrentTrendPoints, keyMetricsFetchedTrendPoints, keyMetricsTrendWindow.mode],
  );
  const keyMetricsGroupedPreviousTrend = useMemo(
    () => keyMetricsTrendWindow.includeComparison ? groupTrendPoints(filteredPreviousTrendPoints, 'day') : [],
    [filteredPreviousTrendPoints, keyMetricsTrendWindow.includeComparison],
  );
  const keyMetricsCoreFunnelResponse = keyMetricsTrendWindow.mode === 'lastMonth'
    ? keyMetricsTrend.coreFunnelResponse || coreFunnelResponse
    : coreFunnelResponse;
  const reportFilterAdAccountOptions = useMemo(() => {
    const options = Array.from(new Map([
      ...buildFallbackReportAccountOptions(integrations, 'all'),
      ...buildReportAccountOptionsFromRows(analyticsRowsBase, 'all'),
    ].map((option) => [option.value, option])).values());

    return buildTopNavOptions(options.map((option) => ({
      description: option.accountId,
      groupValue: option.platform,
      groupLabel: getPlatformLabel(option.platform),
      label: option.name,
      value: option.value,
    })));
  }, [analyticsRowsBase, integrations]);
  const reportFilterAdAccountScopeValues = useMemo(() => {
    if (selectedReportAdAccountIds.length > 0) {
      return selectedReportAdAccountIds;
    }

    if (selectedPlatform === 'all') {
      return [];
    }

    return reportFilterAdAccountOptions
      .filter((option) => option.groupValue === selectedPlatform)
      .map((option) => option.value);
  }, [reportFilterAdAccountOptions, selectedPlatform, selectedReportAdAccountIds]);
  const bubbleMetric = (requestedBubbleMetric === 'instagramFollows' && !hasInstagramFollowData)
    || (requestedBubbleMetric === 'instagramProfileVisits' && !hasInstagramProfileVisitData) ? 'conversions' : requestedBubbleMetric;
  const { activeMarker, activeMarkerScopeSummary, canMarkExactChartDate, chartMarkerGroupsWithTooltips, chartScopeLabel, conversionRanking, instagramFollowRanking, instagramProfileVisitRanking, markerCampaignOptions, platformDistribution, reportOutcomeMetricSelection, revenueRanking, scatterGuide, scatterPoints, selectedMarkerPeers, spendRanking } = useReportsPageModel({
    accountOptions, activeMarkerDraft, activeMarkerId, bubbleMetric, campaignContextLabels, canUseLiveDistributionResponse, changeMarkerCampaigns, changeMarkers, chartBreakdown, chartGrouping, collapsedChartCampaignSelectionCount: filteredRows.length, conversionBreakdownSummary, distributionCampaignContextLabels, distributionResponse, filteredRows, groupedCurrentTrend, hasScopedCampaignFocus, reportConfig, resolvedScatterYAxis, selectedAccountId, selectedCampaignIds, selectedPlatform, selectedStatus,
  });
  const displayKpiMetricKeys = useMemo<Array<typeof kpiMetricKeys[number]>>(() => {
    const baseKeys = reportInterpretation.audienceBuildingMode ? kpiMetricKeys.filter((metricKey) => metricKey !== 'roas') : kpiMetricKeys;
    return baseKeys.filter((metricKey) => {
      if (!hasInstagramFollowData && ['instagramFollows', 'costPerInstagramFollow'].includes(metricKey)) return false;
      if (!hasInstagramProfileVisitData && ['instagramProfileVisits', 'costPerInstagramProfileVisit'].includes(metricKey)) return false;
      return true;
    });
  }, [hasInstagramFollowData, hasInstagramProfileVisitData, reportInterpretation.audienceBuildingMode]);
  const conversionMetricCopy = useMemo(() => buildConversionMetricCopy(reportOutcomeInterpretation), [reportOutcomeInterpretation]);
  const { analyticsWarnings, comparisonAvailable, comparisonLegendLabel, comparisonModeLabel, comparisonRangeLabel, declinersContent, deliveryPreviewNote, distributionSectionState, gainersContent, heatmapNarrative, hourlySectionState, hourlyTemporaryFailureMessage, hourlyUnexpectedDetail, hourlyUnsupportedMessage, rangeValidationMessage, reportDataSourceLabel, reportFreshnessLabel, rowSectionState, trendSectionState } = useReportSectionStates({
    analyticsRowsBase, analyticsSource, breakdownResponse, canUseLiveDistributionResponse, canUseLiveSummaryResponse, compareWithPrevious, comparisonMode, conversionBreakdownResponse, currentSummary, currentTrend, distributionLoading, distributionResponse, endDate, filteredHourlyCells, filteredRows, groupedCurrentTrend, hourlyBreakdown, hourlyError, hourlyLoading, movers, platformDistribution, previousTrend, reportCurrency, reportOutcomeMetricSelection, selectedAccountId, selectedPlatform, selectedRun, selectedRunMatchesSelectedRange, shouldUseRowDerivedSummary, startDate, summaryLoading, summaryResponse, trendLoading,
  });

  function handleSortChange(column: CampaignSortColumn) {
    const nextDirection = sortColumn === column
      ? sortDirection === 'asc' ? 'desc' : 'asc'
      : getDefaultCampaignSortDirection(column);
    setViewState((current) => ({
      ...current,
      sortColumn: column,
      sortDirection: nextDirection,
    }));
  }

  function handleDateRangeApply(nextRange: typeof selectedDateRange) {
    writeStoredSharedDateRange(nextRange, reportingTimezone);
    setDateRange(nextRange);
  }

  function handleAccountChange(nextAccountId: string) {
    setViewState((current) => ({ ...current, accountIds: nextAccountId === 'all' ? [] : [nextAccountId] }));
  }

  function handlePlatformChange(nextPlatform: string) {
    setViewState((current) => ({ ...current, selectedPlatform: nextPlatform, accountIds: [] }));
  }

  function handleReportAdAccountChange(nextAccountIds: string[]) {
    setViewState((current) => ({
      ...current, accountIds: nextAccountIds,
      selectedPlatform: nextAccountIds.length === 1 ? parseReportAccountSelection(nextAccountIds[0]).platform ?? 'all' : 'all',
    }));
  }

  function handleStatusChange(nextStatus: typeof selectedStatus) {
    setViewState((current) => ({ ...current, selectedStatus: nextStatus }));
  }

  useTopNavDateRangeControl({
    disabled: !reportsLoaded && !hasInitialDateSelection,
    id: 'reports',
    label: 'Global date range',
    onApply: handleDateRangeApply,
    timezone: reportingTimezone,
    value: selectedDateRange,
  });

  useTopNavAudienceCalculationControl({
    id: 'reports',
    onChange: setAudienceCalculationMode,
    value: audienceCalculationMode,
  });

  useTopNavReportAccountFilterControl({
    adAccountOptions: reportFilterAdAccountOptions,
    adAccountScopeValues: reportFilterAdAccountScopeValues,
    adAccountValues: selectedReportAdAccountIds,
    audienceSourceOptions: reportFilterAudienceSourceOptions,
    audienceSourceScopeValues: selectedAudienceSourceIds,
    audienceSourceValues: selectedAudienceSourceIds,
    id: 'reports',
    onAdAccountChange: handleReportAdAccountChange,
    onAudienceSourceChange: setAudienceSourceIds,
    onPaymentProviderChange: setPaymentProviders,
    paymentProviderOptions: reportFilterPaymentProviderOptions,
    paymentProviderValues: selectedPaymentProviders,
  });

  const displayLoadNotices = isWorkspaceReadOnly ? [workspaceReadOnlyMessage, ...loadNotices] : loadNotices;
  const emptyFunnelImpactResponse = useMemo(
    () => buildEmptyFunnelImpactResponse(startDate, endDate, reportCurrency || user?.preferredCurrency),
    [endDate, reportCurrency, startDate, user?.preferredCurrency],
  );
  const displayCoreFunnelError = funnelAudienceFilterExcludesFunnelData ? null : coreFunnelError;
  const displayCoreFunnelLoading = funnelAudienceFilterExcludesFunnelData ? false : coreFunnelLoading;
  const displayCoreFunnelResponse = funnelAudienceFilterExcludesFunnelData ? null : coreFunnelResponse;
  const displayFunnelImpactErrorMessages = funnelAudienceFilterExcludesFunnelData ? [] : funnelImpactErrorMessages;
  const displayFunnelImpactLoading = funnelAudienceFilterExcludesFunnelData ? false : funnelImpactLoading;
  const displayFunnelImpactPaymentsResponse = funnelAudienceFilterExcludesFunnelData ? null : funnelImpactPaymentsResponse;
  const displayFunnelImpactResponse = funnelAudienceFilterExcludesFunnelData ? emptyFunnelImpactResponse : funnelImpactResponse;
  const displayFunnelImpactSignalsResponse = funnelAudienceFilterExcludesFunnelData ? null : funnelImpactSignalsResponse;
  const displayFunnelImpactComparisonSignalsResponse = funnelAudienceFilterExcludesFunnelData ? null : funnelImpactComparisonSignalsResponse;

  const partialFailureNotices = [
    changeMarkersError ? `Change markers could not be loaded: ${changeMarkersError}` : null,
    conversionBreakdownError ? `Conversion details could not be loaded: ${conversionBreakdownError}` : null,
    ...(activeReportTab === 'business' ? [
      displayCoreFunnelError ? `Funnel totals could not be loaded: ${displayCoreFunnelError}` : null,
      ...displayFunnelImpactErrorMessages.map((message) => `Some audience or payment figures could not be loaded: ${message}`),
    ] : []),
    datasets.has('funnelImpact') && !funnelAudienceFilterExcludesFunnelData && funnelImpactComparisonUnavailable
      ? 'The earlier period could not be fully loaded, so some audience and payment changes are missing.' : null,
  ].filter((notice): notice is string => notice !== null);

  return {
    accountOptions,
    actionError,
    actionMessage,
    activeMarker,
    activeMarkerId: activeMarker?.id ?? null,
    activeMarkerScopeSummary,
    analyticsWarnings,
    audienceCalculationMode,
    availableScatterAxes,
    beginMarkerEdit,
    breakdownError,
    breakdownLoading,
    breakdownResponse,
    bubbleMetric,
    campaignActiveDays,
    canMarkExactChartDate: canMarkExactChartDate && !isWorkspaceReadOnly,
    chartBreakdown,
    chartError,
    chartGrouping,
    chartLabels,
    chartMarkerGroupsWithTooltips,
    chartMetric,
    chartScopeLabel,
    chartSeries,
    closeMarkerDialog,
    compareWithPrevious,
    comparisonAvailable,
    comparisonError,
    comparisonLegendLabel,
    comparisonMode,
    comparisonModeLabel,
    comparisonRangeLabel,
    conversionBreakdownLoading,
    conversionBreakdownSummary,
    conversionMetricCopy,
    conversionRanking,
    coreFunnelError: displayCoreFunnelError,
    coreFunnelLoading: displayCoreFunnelLoading,
    coreFunnelResponse: displayCoreFunnelResponse,
    declinersContent,
    deliveryChannels,
    deliveryPreviewNote,
    displayKpiMetricKeys,
    displayMetricDeltas,
    displaySummary,
    distributionError,
    distributionSectionState,
    domainRatingError,
    domainRatingLoading,
    domainRatingResponse,
    editingMarker,
    endDate,
    executiveSummary,
    filteredHourlyCells,
    filteredRows,
    funnelImpactComparisonSignalsResponse: displayFunnelImpactComparisonSignalsResponse,
    funnelImpactErrorMessages: displayFunnelImpactErrorMessages,
    funnelImpactLoading: displayFunnelImpactLoading,
    funnelImpactPaymentsResponse: displayFunnelImpactPaymentsResponse,
    funnelImpactResponse: displayFunnelImpactResponse,
    funnelImpactSignalsResponse: displayFunnelImpactSignalsResponse,
    gainersContent,
    groupedCurrentTrend,
    groupedPreviousTrend,
    handleAccountChange,
    handleDeleteMarker,
    handleExport,
    handleMarkerGroupSelect,
    handleOpenRun,
    handlePreview,
    handlePlatformChange,
    handleSaveMarker,
    handleSendNow,
    handleSortChange,
    handleStatusChange,
    hasInstagramFollowData,
    hasInstagramProfileVisitData,
    hasLowerLevelFocus,
    hasScopedCampaignFocus,
    heatmapNarrative,
    hourlySectionState,
    hourlyTemporaryFailureMessage,
    hourlyUnexpectedDetail,
    hourlyUnsupportedMessage,
    insightCards,
    instagramFollowRanking,
    instagramProfileVisitRanking,
    isSectionCollapsed,
    isWorkspaceReadOnly,
    keyMetricsCoreFunnelResponse,
    keyMetricsGroupedCurrentTrend,
    keyMetricsGroupedPreviousTrend,
    keyMetricsIncludeComparisonTrend: keyMetricsTrendWindow.includeComparison,
    keyMetricsTrendLoading: keyMetricsTrend.trendLoading,
    loadingRunId,
    loadNotices: displayLoadNotices,
    markerActionError,
    markerActionLoading,
    markerActionMessage,
    markerCampaignOptions,
    markerFormState,
    mobileAttributionError,
    mobileAttributionLoading,
    mobileAttributionResponse,
    openMarkerComposer,
    organicSocialComparisonResponse: audienceChannels.comparisonResponse,
    organicSocialError: audienceChannels.error,
    organicSocialLoading: audienceChannels.loading,
    organicSocialResponse: audienceChannels.response,
    partialFailureNotices,
    ...sales,
    paymentsReportLoading: sales.paymentsReportLoading || waitingForLinkedRange || (!reportsLoaded && !hasInitialDateSelection),
    pendingMarkerDate,
    platformDistribution,
    platformOptions,
    rangeValidationMessage: reportsLoaded || hasInitialDateSelection ? rangeValidationMessage : null,
    reportActionState,
    reportAttribution,
    reportCurrency,
    reportDataSourceLabel: adStatus
      ? (adStatus.selectedAccountCount === 0 ? 'No selected ad accounts' : `Selected ad accounts: ${adStatus.selectedAccountCount}`)
      : reportDataSourceLabel,
    reportFocus,
    reportFreshnessLabel: adStatus?.lastSyncedAt ? `Last synced ${formatRelativeDate(adStatus.lastSyncedAt)}` : reportFreshnessLabel,
    reportOutcomeMetricSelection,
    resolvedScatterYAxis,
    revenueRanking,
    rowSectionState,
    runs,
    runsLoading,
    scatterGuide,
    scatterPoints,
    searchedRows,
    searchQuery,
    selectedAccountId,
    selectedAttributionModel,
    selectedCampaignIds,
    selectedCampaignTriage,
    selectedMarkerPeers,
    selectedPlatform,
    selectedRun,
    selectedStatus,
    setActiveMarkerId,
    setBubbleMetric,
    setChartBreakdown,
    setChartGrouping,
    setChartMetric,
    setCompareWithPrevious,
    setMarkerFormState,
    setScatterYAxis,
    setSearchQuery,
    setSelectedAttributionModel,
    setSelectedCampaignIds,
    setSelectedCampaignTriage,
    setTopCampaignCount,
    sortColumn,
    sortDirection,
    sortedRows,
    spendRanking,
    startDate,
    summaryError,
    summaryLoading,
    telegramTrackingError,
    telegramTrackingLoading,
    telegramTrackingResponse,
    toggleSection,
    topCampaignCount,
    trendLoading,
    trendSectionState,
    triageBenchmarks,
    triageCounts,
    triageLabelContext,
    triageOptions,
    triageRangeDays,
    triageSummary,
  };
}

/** Everything the report views can read. Each view names the part it needs with `Pick`. */
export type ReportsPageData = ReturnType<typeof useReportsPage>;
