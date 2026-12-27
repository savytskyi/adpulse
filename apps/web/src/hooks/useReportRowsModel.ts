import { useMemo } from 'react';
import {
  buildFallbackReportAccountOptions,
  buildReportAccountOptionsFromRows,
} from '../lib/reportAccounts';
import { hasActivityInRange } from '../lib/reportActivity';
import { syncInstagramFollowMetricsToCampaignRows } from '../lib/audienceGrowthMetrics';
import { buildReportBenchmarks } from '../lib/reportBenchmarks';
import { interpretVisibleCampaignOutcomes } from '../lib/conversionOutcomeInterpretation';
import { filterRowsByReportFilters, retainAvailableIds } from '../lib/reportPageFilters';
import {
  filterRowsByCampaignSelectionIds,
  resolveReportFocus,
  type ReportFocusQueryState,
} from '../lib/reportFocus';
import { hasMetricValue } from '../lib/reportMetricModel';
import { resolveReportInterpretation } from '../lib/reportNarrativeContext';
import { buildCampaignActiveDays, filterReportTrendPoints, getCampaignRowsFromTrend } from '../lib/reportRowsModel';
import {
  aggregateTrendRows,
  buildCampaignLabelMap,
  buildDistributionCampaignLabelMap,
  buildExecutiveSummary,
  buildInsightCards,
  buildMetricDeltas,
  buildTimeSeries,
  buildTopMovers,
  getCampaignSelectionId,
  groupTrendPoints,
  resolveScatterYAxisSelection,
  summarizeCampaignRows,
  type ReportBreakdownMode,
  type ReportGrouping,
  type ReportMetricKey,
  type ReportMetricSummary,
  type ReportScatterYAxis,
} from '../lib/reportsDashboard';
import {
  buildCampaignTriageOptions,
  formatCampaignTriageCountSummary,
  getCampaignTriageGroupFilter,
  getCampaignTriageState,
  getDefaultCampaignSortDirection,
  getPlatformLabel,
  matchesCampaignTriageFilter,
  sortCampaignRows,
  type CampaignSortColumn,
  type CampaignStatusFilter,
  type CampaignTriageFilter,
} from '../lib/reportTable';
import type { ReportAnalyticsSource } from './useReportAnalytics';
import type {
  ConversionBreakdownSummary,
  IntegrationItem,
  LatestReport,
  ReportConfig,
  ReportBreakdownResponse,
  ReportConversionBreakdownResponse,
  ReportDistributionResponse,
  ReportHourlyResponse,
  ReportSummaryResponse,
  ReportTrendResponse,
} from '../lib/types';

interface UseReportRowsModelParams {
  analyticsSource: ReportAnalyticsSource;
  chartBreakdown: ReportBreakdownMode;
  chartGrouping: ReportGrouping;
  chartMetric: ReportMetricKey;
  compareWithPrevious: boolean;
  conversionBreakdownResponse: ReportConversionBreakdownResponse | null;
  currentTrend: ReportTrendResponse | null;
  breakdownResponse: ReportBreakdownResponse | null;
  deferredSearchQuery: string;
  distributionResponse: ReportDistributionResponse | null;
  hourlyBreakdown: ReportHourlyResponse | null;
  integrations: IntegrationItem[];
  previousTrend: ReportTrendResponse | null;
  reportConfig: ReportConfig | null;
  reportFocus: ReportFocusQueryState;
  scatterYAxis: ReportScatterYAxis;
  selectedAccountId: string | string[];
  selectedCampaignIds: string[];
  selectedCampaignTriage: CampaignTriageFilter;
  selectedPlatform: string;
  selectedRun: LatestReport | null;
  selectedStatus: CampaignStatusFilter;
  sortColumn: CampaignSortColumn;
  sortDirection: 'asc' | 'desc';
  summaryResponse: ReportSummaryResponse | null;
  topCampaignCount: number;
  userPreferredCurrency?: string;
}

function hasPositiveMetric(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0;
}

function hasTrendSummaryActivity(summary: ReportMetricSummary) {
  return hasPositiveMetric(summary.spend)
    || hasPositiveMetric(summary.revenue)
    || hasPositiveMetric(summary.impressions)
    || hasPositiveMetric(summary.clicks)
    || hasPositiveMetric(summary.conversions)
    || hasPositiveMetric(summary.instagramFollows)
    || hasPositiveMetric(summary.instagramProfileVisits);
}

function supportsReportMetric(metric: string, hasFollows: boolean, hasProfileVisits: boolean) {
  if (metric === 'instagramFollows' || metric === 'costPerInstagramFollow') return hasFollows;
  if (metric === 'instagramProfileVisits' || metric === 'costPerInstagramProfileVisit') return hasProfileVisits;
  return true;
}

export function useReportRowsModel({
  analyticsSource,
  chartBreakdown,
  chartGrouping,
  chartMetric: requestedChartMetric,
  compareWithPrevious,
  conversionBreakdownResponse,
  currentTrend,
  breakdownResponse,
  deferredSearchQuery,
  distributionResponse,
  hourlyBreakdown,
  integrations,
  previousTrend,
  reportConfig,
  reportFocus,
  scatterYAxis,
  selectedAccountId,
  selectedCampaignIds: requestedCampaignIds,
  selectedCampaignTriage,
  selectedPlatform,
  selectedRun,
  selectedStatus,
  sortColumn: requestedSortColumn,
  sortDirection: requestedSortDirection,
  summaryResponse,
  topCampaignCount,
  userPreferredCurrency,
}: UseReportRowsModelParams) {
  const analyticsRowsBase = useMemo(() => {
    const breakdownSummary = analyticsSource === 'run'
      ? selectedRun?.conversionBreakdown || null
      : conversionBreakdownResponse || null;

    if (analyticsSource === 'trend' && currentTrend) {
      return syncInstagramFollowMetricsToCampaignRows(getCampaignRowsFromTrend(currentTrend), breakdownSummary, reportConfig)
        .filter(hasActivityInRange);
    }

    if (analyticsSource === 'run' && selectedRun) {
      return syncInstagramFollowMetricsToCampaignRows(selectedRun.rows, breakdownSummary, reportConfig)
        .filter(hasActivityInRange);
    }

    return [];
  }, [analyticsSource, conversionBreakdownResponse, currentTrend, reportConfig, selectedRun]);

  const platformOptions = useMemo(() => {
    const options = new Set<string>();

    analyticsRowsBase.forEach((row) => {
      options.add(row.platform);
    });

    integrations
      .filter((integration) => integration.platform !== 'telegram' && integration.status !== 'DISCONNECTED')
      .forEach((integration) => {
        options.add(integration.platform);
      });

    return Array.from(options).sort((left, right) => getPlatformLabel(left).localeCompare(getPlatformLabel(right)));
  }, [analyticsRowsBase, integrations]);

  const previousRows = useMemo(() => {
    return previousTrend ? aggregateTrendRows(previousTrend.points).filter(hasActivityInRange) : null;
  }, [previousTrend]);

  const accountOptions = useMemo(() => {
    return Array.from(new Map([
      ...buildFallbackReportAccountOptions(integrations, selectedPlatform),
      ...buildReportAccountOptionsFromRows(analyticsRowsBase, selectedPlatform),
    ].map((option) => [option.value, option])).values());
  }, [analyticsRowsBase, integrations, selectedPlatform]);

  const reportFocusResolution = useMemo(
    () => resolveReportFocus(analyticsRowsBase, reportFocus),
    [analyticsRowsBase, reportFocus],
  );
  const hasScopedCampaignFocus = reportFocusResolution.campaignSelectionIds.length > 0;

  const filteredRowsBase = useMemo(() => {
    return filterRowsByReportFilters(analyticsRowsBase, selectedPlatform, selectedAccountId, selectedStatus);
  }, [analyticsRowsBase, selectedAccountId, selectedPlatform, selectedStatus]);

  const filteredRows = useMemo(() => {
    return hasScopedCampaignFocus
      ? filterRowsByCampaignSelectionIds(filteredRowsBase, reportFocusResolution.campaignSelectionIds)
      : filteredRowsBase;
  }, [filteredRowsBase, hasScopedCampaignFocus, reportFocusResolution.campaignSelectionIds]);

  const campaignContextLabels = useMemo(() => buildCampaignLabelMap(filteredRows), [filteredRows]);
  const distributionCampaignContextLabels = useMemo(() => {
    if (!distributionResponse) {
      return campaignContextLabels;
    }

    return buildDistributionCampaignLabelMap([
      ...distributionResponse.spendByCampaign,
      ...distributionResponse.revenueByCampaign,
      ...distributionResponse.conversionsByCampaign,
      ...(distributionResponse.instagramFollowsByCampaign || []),
      ...(distributionResponse.instagramProfileVisitsByCampaign || []),
    ]);
  }, [campaignContextLabels, distributionResponse]);

  const filteredPreviousRows = useMemo(() => {
    if (!previousRows) {
      return null;
    }

    const visibleRows = filterRowsByReportFilters(previousRows, selectedPlatform, selectedAccountId, selectedStatus);

    return hasScopedCampaignFocus
      ? filterRowsByCampaignSelectionIds(visibleRows, reportFocusResolution.campaignSelectionIds)
      : visibleRows;
  }, [hasScopedCampaignFocus, previousRows, reportFocusResolution.campaignSelectionIds, selectedAccountId, selectedPlatform, selectedStatus]);

  const currentSummary = useMemo(() => summarizeCampaignRows(filteredRows), [filteredRows]);
  const previousSummary = useMemo(
    () => (filteredPreviousRows ? summarizeCampaignRows(filteredPreviousRows) : null),
    [filteredPreviousRows],
  );
  const canUseLiveSummaryResponse = !hasScopedCampaignFocus;
  const canUseLiveDistributionResponse = !hasScopedCampaignFocus;
  const shouldUseRowDerivedSummary = analyticsSource === 'run' || !canUseLiveSummaryResponse || (analyticsSource === 'trend' && !summaryResponse);
  // Without a readable source there are no totals. Zeros here would look like a period without spend.
  const displaySummary = analyticsSource === 'none' ? null : shouldUseRowDerivedSummary || !canUseLiveSummaryResponse || !summaryResponse
    ? currentSummary
    : summaryResponse.summary;
  const metricDeltas = useMemo(
    () => shouldUseRowDerivedSummary || !canUseLiveSummaryResponse || !summaryResponse?.comparison?.deltas
      ? buildMetricDeltas(currentSummary, previousSummary)
      : summaryResponse.comparison.deltas,
    [canUseLiveSummaryResponse, currentSummary, previousSummary, shouldUseRowDerivedSummary, summaryResponse],
  );
  // Reconciles the whole report scope, so it is dropped as soon as the page narrows a saved run or focuses campaigns.
  const isRunNarrowed = analyticsSource === 'run' && (selectedPlatform !== 'all' || selectedStatus !== 'all'
    || (Array.isArray(selectedAccountId) ? selectedAccountId.length > 0 : selectedAccountId !== 'all'));
  const reportAttribution = hasScopedCampaignFocus || isRunNarrowed
    ? null
    : (analyticsSource === 'run' ? selectedRun?.attribution : summaryResponse?.attribution) ?? null;
  const displayMetricDeltas = compareWithPrevious ? metricDeltas : buildMetricDeltas(currentSummary, null);

  const searchedRows = useMemo(() => {
    const normalizedQuery = deferredSearchQuery.trim().toLowerCase();
    if (!normalizedQuery) {
      return filteredRows;
    }

    return filteredRows.filter((row) => row.campaignName.toLowerCase().includes(normalizedQuery));
  }, [deferredSearchQuery, filteredRows]);

  const { availableAxes: availableScatterAxes, resolvedYAxis: resolvedScatterYAxis } = useMemo(
    () => resolveScatterYAxisSelection(filteredRows, scatterYAxis),
    [filteredRows, scatterYAxis],
  );

  const filteredCurrentTrendPoints = useMemo(() => filterReportTrendPoints({
    hasScopedCampaignFocus,
    points: currentTrend?.points || [],
    reportFocusSelectionIds: reportFocusResolution.campaignSelectionIds,
    selectedAccountId,
    selectedPlatform,
    selectedStatus,
  }), [currentTrend, hasScopedCampaignFocus, reportFocusResolution.campaignSelectionIds, selectedAccountId, selectedPlatform, selectedStatus]);

  const filteredPreviousTrendPoints = useMemo(() => filterReportTrendPoints({
    hasScopedCampaignFocus,
    points: previousTrend?.points || [],
    reportFocusSelectionIds: reportFocusResolution.campaignSelectionIds,
    selectedAccountId,
    selectedPlatform,
    selectedStatus,
  }), [hasScopedCampaignFocus, previousTrend, reportFocusResolution.campaignSelectionIds, selectedAccountId, selectedPlatform, selectedStatus]);

  const reportCurrency = analyticsSource === 'run' ? selectedRun?.currency || undefined
    : summaryResponse?.currency
      || currentTrend?.currency
      || distributionResponse?.currency
      || conversionBreakdownResponse?.currency
      || hourlyBreakdown?.currency
      || breakdownResponse?.currency
      || userPreferredCurrency
      || undefined;
  const conversionBreakdownSummary: ConversionBreakdownSummary | null = analyticsSource === 'run'
    ? selectedRun?.conversionBreakdown || null
    : conversionBreakdownResponse || null;
  const reportOutcomeInterpretation = useMemo(
    () => interpretVisibleCampaignOutcomes(conversionBreakdownSummary, filteredRows),
    [conversionBreakdownSummary, filteredRows],
  );
  const reportInterpretation = useMemo(
    () => resolveReportInterpretation(reportConfig, filteredRows, reportOutcomeInterpretation),
    [filteredRows, reportConfig, reportOutcomeInterpretation],
  );
  const triageLabelContext = useMemo(
    () => ({
      accountInterpretation: reportInterpretation,
      outcomeInterpretation: reportOutcomeInterpretation,
    }),
    [reportInterpretation, reportOutcomeInterpretation],
  );
  const triageOptions = useMemo(() => buildCampaignTriageOptions(triageLabelContext), [triageLabelContext]);
  const triageBenchmarks = useMemo(() => buildReportBenchmarks(filteredRows, reportInterpretation), [filteredRows, reportInterpretation]);
  const triageRangeDays = Math.max(filteredCurrentTrendPoints.length, 1);
  const campaignActiveDays = useMemo(() => buildCampaignActiveDays(filteredCurrentTrendPoints), [filteredCurrentTrendPoints]);
  const triageFilteredRows = useMemo(
    () => searchedRows.filter((row) => matchesCampaignTriageFilter(row, selectedCampaignTriage, triageBenchmarks, {
      ...triageLabelContext,
      activeDays: campaignActiveDays.get(getCampaignSelectionId(row)),
      rangeDays: triageRangeDays,
    })),
    [campaignActiveDays, searchedRows, selectedCampaignTriage, triageBenchmarks, triageLabelContext, triageRangeDays],
  );
  const triageCounts = useMemo(
    () => searchedRows.reduce(
      (counts, row) => {
        const triageState = getCampaignTriageState(row, triageBenchmarks, {
          ...triageLabelContext,
          activeDays: campaignActiveDays.get(getCampaignSelectionId(row)),
          rangeDays: triageRangeDays,
        });
        counts[getCampaignTriageGroupFilter(triageState.key)] += 1;
        return counts;
      },
      {
        fixNow: 0,
        watch: 0,
        scalingCandidates: 0,
        stable: 0,
        unproven: 0,
      } as Record<string, number>,
    ),
    [campaignActiveDays, searchedRows, triageBenchmarks, triageLabelContext, triageRangeDays],
  );
  const triageSummary = useMemo(() => {
    const highlights = [
      formatCampaignTriageCountSummary('fixNow', triageCounts.fixNow, triageLabelContext),
      formatCampaignTriageCountSummary('scalingCandidates', triageCounts.scalingCandidates, triageLabelContext),
      formatCampaignTriageCountSummary('watch', triageCounts.watch, triageLabelContext),
      formatCampaignTriageCountSummary('unproven', triageCounts.unproven, triageLabelContext),
    ].filter(Boolean);

    if (highlights.length > 0) {
      return `${highlights.join(' · ')} after the current page-level filters. Use these as triage hints, then confirm the underlying metrics before acting.`;
    }

    if (triageCounts.unproven > 0) {
      return `${triageCounts.unproven} ${triageCounts.unproven === 1 ? 'campaign still needs' : 'campaigns still need'} more recent signal before a firm call.`;
    }

    if (triageCounts.stable > 0) {
      return `${triageCounts.stable} ${triageCounts.stable === 1 ? 'campaign has' : 'campaigns have'} enough recent signal to look stable after the current page-level filters.`;
    }

    return 'No campaigns match the current page-level filters.';
  }, [triageCounts, triageLabelContext]);
  const hasInstagramFollowData = hasMetricValue(displaySummary?.instagramFollows) || filteredRows.some((row) => hasMetricValue(row.instagramFollows));
  const hasInstagramProfileVisitData = hasMetricValue(displaySummary?.instagramProfileVisits) || filteredRows.some((row) => hasMetricValue(row.instagramProfileVisits));
  const chartMetric = supportsReportMetric(requestedChartMetric, hasInstagramFollowData, hasInstagramProfileVisitData)
    ? requestedChartMetric : 'spend';
  const sortColumn = supportsReportMetric(requestedSortColumn, hasInstagramFollowData, hasInstagramProfileVisitData)
    ? requestedSortColumn : 'spend';
  const sortDirection = sortColumn === requestedSortColumn ? requestedSortDirection : getDefaultCampaignSortDirection(sortColumn);
  const selectedCampaignIds = useMemo(
    () => retainAvailableIds(requestedCampaignIds, new Set(filteredRows.map(getCampaignSelectionId))),
    [filteredRows, requestedCampaignIds],
  );
  const sortedRows = useMemo(
    () => sortCampaignRows(triageFilteredRows, sortColumn, sortDirection),
    [sortColumn, sortDirection, triageFilteredRows],
  );

  const groupedCurrentTrend = useMemo(
    () => groupTrendPoints(filteredCurrentTrendPoints, chartGrouping)
      .map((bucket) => {
        const rows = bucket.rows.filter(hasActivityInRange);
        return {
          ...bucket,
          rows,
        };
      })
      .filter((bucket) => bucket.rows.length > 0 || hasTrendSummaryActivity(bucket.summary)),
    [chartGrouping, filteredCurrentTrendPoints],
  );
  const groupedPreviousTrend = useMemo(
    () => groupTrendPoints(filteredPreviousTrendPoints, chartGrouping)
      .map((bucket) => {
        const rows = bucket.rows.filter(hasActivityInRange);
        return {
          ...bucket,
          rows,
        };
      })
      .filter((bucket) => bucket.rows.length > 0 || hasTrendSummaryActivity(bucket.summary)),
    [chartGrouping, filteredPreviousTrendPoints],
  );
  const chartSeries = useMemo(
    () => buildTimeSeries(groupedCurrentTrend, groupedPreviousTrend, chartMetric, chartBreakdown, selectedCampaignIds, topCampaignCount),
    [chartBreakdown, chartMetric, groupedCurrentTrend, groupedPreviousTrend, selectedCampaignIds, topCampaignCount],
  );
  const chartLabels = groupedCurrentTrend.map((bucket) => bucket.label);

  const effectivePreviousRows = compareWithPrevious ? filteredPreviousRows : null;
  const executiveSummary = useMemo(
    () => buildExecutiveSummary(
      filteredRows,
      effectivePreviousRows,
      reportCurrency,
      conversionBreakdownSummary,
      reportConfig,
      campaignActiveDays,
      triageRangeDays,
    ),
    [campaignActiveDays, conversionBreakdownSummary, effectivePreviousRows, filteredRows, reportConfig, reportCurrency, triageRangeDays],
  );
  const insightCards = useMemo(
    () => buildInsightCards(filteredRows, effectivePreviousRows, reportCurrency, conversionBreakdownSummary, reportConfig),
    [conversionBreakdownSummary, effectivePreviousRows, filteredRows, reportConfig, reportCurrency],
  );
  const movers = useMemo(() => buildTopMovers(filteredRows, effectivePreviousRows), [effectivePreviousRows, filteredRows]);
  const filteredHourlyCells = useMemo(() => {
    if (!hourlyBreakdown) {
      return null;
    }

    return hourlyBreakdown.cells
      .map((cell) => {
        const visibleRows = filterRowsByReportFilters(cell.rows, selectedPlatform, selectedAccountId, selectedStatus)
          .filter(hasActivityInRange);
        const rows = hasScopedCampaignFocus
          ? filterRowsByCampaignSelectionIds(visibleRows, reportFocusResolution.campaignSelectionIds)
          : visibleRows;
        return {
          ...cell,
          rows,
          summary: summarizeCampaignRows(rows),
        };
      })
      .filter((cell) => cell.rows.length > 0);
  }, [hasScopedCampaignFocus, hourlyBreakdown, reportFocusResolution.campaignSelectionIds, selectedAccountId, selectedPlatform, selectedStatus]);

  return {
    chartMetric,
    selectedCampaignIds,
    sortColumn,
    sortDirection,
    accountOptions,
    analyticsRowsBase,
    availableScatterAxes,
    campaignActiveDays,
    campaignContextLabels,
    canUseLiveDistributionResponse,
    canUseLiveSummaryResponse,
    chartLabels,
    chartSeries,
    conversionBreakdownSummary,
    currentSummary,
    displayMetricDeltas,
    displaySummary,
    distributionCampaignContextLabels,
    effectivePreviousRows,
    executiveSummary,
    filteredCurrentTrendPoints,
    filteredHourlyCells,
    filteredPreviousTrendPoints,
    filteredPreviousRows,
    filteredRows,
    groupedCurrentTrend,
    groupedPreviousTrend,
    hasInstagramFollowData,
    hasInstagramProfileVisitData,
    hasScopedCampaignFocus,
    insightCards,
    metricDeltas,
    movers,
    platformOptions,
    previousRows,
    previousSummary,
    reportAttribution,
    reportCurrency,
    reportFocusResolution,
    reportInterpretation,
    reportOutcomeInterpretation,
    resolvedScatterYAxis,
    searchedRows,
    shouldUseRowDerivedSummary,
    sortedRows,
    triageBenchmarks,
    triageCounts,
    triageLabelContext,
    triageOptions,
    triageRangeDays,
    triageSummary,
  };
}
