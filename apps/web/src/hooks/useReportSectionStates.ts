import { createElement, useMemo, type ReactNode } from 'react';
import {
  getHourlyFailedPlatforms,
  getVisibleFailedHourlyPlatforms,
  getVisibleUnsupportedHourlyPlatforms,
  hasLiveAnalyticsResponse,
  resolveHourlySectionState,
  resolveReportHourlyAvailabilityStatus,
  resolveSectionState,
} from '../lib/reportAvailability';
import {
  getComparisonDateRange,
  getComparisonLegendLabel,
  getComparisonModeLabel,
  type ReportComparisonMode,
} from '../lib/reportComparison';
import { formatRelativeDate } from '../lib/formatters';
import { formatReportDateRange, validateReportDateRange } from '../lib/reportDateRange';
import { hasSummaryData } from '../lib/reportPagePresentation';
import { isUnavailableResult } from '../lib/reportDerivedAnalytics';
import { describeReportDataSource } from '../lib/reportDataSource';
import { collectReportWarningMessages } from '../lib/reportWarnings';
import { getPlatformLabel } from '../lib/reportTable';
import {
  buildDistributionNarrative,
  buildHeatmapNarrative,
  formatReportMoverDelta,
  type ReportDistributionItem,
  type GroupedTrendBucket,
  type ReportMetricSummary,
  type ReportMover,
} from '../lib/reportsDashboard';
import type { ReportAnalyticsSource } from './useReportAnalytics';
import type { ReportOutcomeMetricSelection } from '../lib/reportMetricModel';
import type {
  CampaignRow,
  LatestReport,
  ReportBreakdownResponse,
  ReportConversionBreakdownResponse,
  ReportDistributionResponse,
  ReportHourlyCell,
  ReportHourlyResponse,
  ReportSummaryResponse,
  ReportTrendResponse,
} from '../lib/types';
import { buildDeliveryPreviewNote } from '../lib/reportPagePresentation';

interface UseReportSectionStatesParams {
  analyticsRowsBase: CampaignRow[];
  analyticsSource: ReportAnalyticsSource;
  breakdownResponse: ReportBreakdownResponse | null;
  canUseLiveDistributionResponse: boolean;
  canUseLiveSummaryResponse: boolean;
  compareWithPrevious: boolean;
  comparisonMode: ReportComparisonMode;
  conversionBreakdownResponse: ReportConversionBreakdownResponse | null;
  currentSummary: ReportMetricSummary;
  currentTrend: ReportTrendResponse | null;
  distributionResponse: ReportDistributionResponse | null;
  endDate: string;
  filteredHourlyCells: ReportHourlyCell[] | null;
  filteredRows: CampaignRow[];
  groupedCurrentTrend: GroupedTrendBucket[];
  hourlyBreakdown: ReportHourlyResponse | null;
  hourlyError: string | null;
  hourlyLoading: boolean;
  movers: {
    gainers: ReportMover[];
    decliners: ReportMover[];
  };
  platformDistribution: ReportDistributionItem[];
  previousTrend: ReportTrendResponse | null;
  reportCurrency?: string;
  reportOutcomeMetricSelection: ReportOutcomeMetricSelection;
  selectedAccountId: string;
  selectedPlatform: string;
  selectedRun: LatestReport | null;
  selectedRunMatchesSelectedRange: boolean;
  shouldUseRowDerivedSummary: boolean;
  startDate: string;
  summaryLoading: boolean;
  summaryResponse: ReportSummaryResponse | null;
  trendLoading: boolean;
  distributionLoading: boolean;
}

export function useReportSectionStates({
  analyticsRowsBase,
  analyticsSource,
  breakdownResponse,
  canUseLiveDistributionResponse,
  canUseLiveSummaryResponse,
  compareWithPrevious,
  comparisonMode,
  conversionBreakdownResponse,
  currentSummary,
  currentTrend,
  distributionLoading,
  distributionResponse,
  endDate,
  filteredHourlyCells,
  filteredRows,
  groupedCurrentTrend,
  hourlyBreakdown,
  hourlyError,
  hourlyLoading,
  movers,
  platformDistribution,
  previousTrend,
  reportCurrency,
  reportOutcomeMetricSelection,
  selectedAccountId,
  selectedPlatform,
  selectedRun,
  selectedRunMatchesSelectedRange,
  shouldUseRowDerivedSummary,
  startDate,
  summaryLoading,
  summaryResponse,
  trendLoading,
}: UseReportSectionStatesParams) {
  const comparisonRange = useMemo(
    () => getComparisonDateRange(startDate, endDate, comparisonMode),
    [comparisonMode, endDate, startDate],
  );
  const comparisonModeLabel = getComparisonModeLabel(comparisonMode, { startDate, endDate });
  const comparisonLegendLabel = getComparisonLegendLabel(comparisonMode, { startDate, endDate });
  const comparisonRangeLabel = comparisonRange ? formatReportDateRange(comparisonRange.startDate, comparisonRange.endDate) : 'Disabled in report settings';
  const comparisonAvailable = previousTrend !== null;
  const rangeValidationMessage = useMemo(() => validateReportDateRange(startDate, endDate), [endDate, startDate]);

  const rowSectionState = resolveSectionState({
    loading: trendLoading && analyticsSource === 'none',
    available: analyticsSource !== 'none',
    hasData: filteredRows.length > 0,
  });
  const summarySectionState = resolveSectionState({
    loading: summaryLoading && !shouldUseRowDerivedSummary,
    available: shouldUseRowDerivedSummary
      ? true
      : canUseLiveSummaryResponse
        ? Boolean(summaryResponse?.summary)
        : analyticsSource !== 'none',
    hasData: shouldUseRowDerivedSummary
      ? hasSummaryData(currentSummary)
      : canUseLiveSummaryResponse && summaryResponse?.summary
        ? hasSummaryData(summaryResponse.summary)
        : filteredRows.length > 0,
  });
  const distributionSectionState = resolveSectionState({
    loading: distributionLoading && analyticsSource === 'none',
    available: canUseLiveDistributionResponse ? Boolean(distributionResponse) || analyticsSource !== 'none' : analyticsSource !== 'none',
    hasData: canUseLiveDistributionResponse && distributionResponse
      ? distributionResponse.spendByPlatform.length > 0
        || distributionResponse.spendByCampaign.length > 0
        || distributionResponse.revenueByCampaign.length > 0
        || distributionResponse.conversionsByCampaign.length > 0
        || (distributionResponse.instagramFollowsByCampaign?.length || 0) > 0
        || (distributionResponse.instagramProfileVisitsByCampaign?.length || 0) > 0
      : filteredRows.length > 0,
  });
  const trendSectionState = resolveSectionState({
    loading: trendLoading,
    available: currentTrend !== null && !isUnavailableResult(currentTrend),
    hasData: groupedCurrentTrend.length > 0,
  });

  const visibleUnsupportedPlatforms = useMemo(
    () => getVisibleUnsupportedHourlyPlatforms({
      analyticsRows: analyticsRowsBase,
      selectedAccount: selectedAccountId,
      selectedPlatform,
      unsupportedPlatforms: hourlyBreakdown?.unsupportedPlatforms || [],
    }),
    [analyticsRowsBase, hourlyBreakdown, selectedAccountId, selectedPlatform],
  );
  const hourlyAvailabilityStatus = useMemo(
    () => resolveReportHourlyAvailabilityStatus(hourlyBreakdown),
    [hourlyBreakdown],
  );
  const visibleFailedPlatforms = useMemo(
    () => getVisibleFailedHourlyPlatforms({
      analyticsRows: analyticsRowsBase,
      failedPlatforms: getHourlyFailedPlatforms(hourlyBreakdown),
      selectedAccount: selectedAccountId,
      selectedPlatform,
    }),
    [analyticsRowsBase, hourlyBreakdown, selectedAccountId, selectedPlatform],
  );
  const hourlyUnsupportedMessage = visibleUnsupportedPlatforms.length
    ? `Hourly data is not supported yet for: ${visibleUnsupportedPlatforms.map((platform) => getPlatformLabel(platform)).join(', ')}.`
    : null;
  const hourlyTemporaryFailureMessage = visibleFailedPlatforms.length
    ? hourlyAvailabilityStatus === 'available'
      ? `Some hourly data could not be loaded from: ${visibleFailedPlatforms.map((platform) => getPlatformLabel(platform)).join(', ')}. The heatmap reflects the remaining sources.`
      : `Hourly data could not be loaded right now from: ${visibleFailedPlatforms.map((platform) => getPlatformLabel(platform)).join(', ')}.`
    : null;
  const hourlyUnexpectedDetail = hourlyError && hourlyError !== 'Internal server error' && hourlyError !== 'Request failed'
    ? /[.!?]$/.test(hourlyError) ? hourlyError : `${hourlyError}.`
    : null;
  const hourlySectionState = resolveHourlySectionState({
    availabilityStatus: hourlyAvailabilityStatus,
    loading: hourlyLoading,
    hasHourlyResponse: hourlyBreakdown !== null,
    hasData: (filteredHourlyCells?.length || 0) > 0,
    hasUnexpectedError: Boolean(hourlyError),
  });
  const canRenderCampaignNarratives = rowSectionState !== 'loading' && rowSectionState !== 'unavailable' && rowSectionState !== 'no_data';
  const distributionNarrative = useMemo(() => buildDistributionNarrative(platformDistribution), [platformDistribution]);
  const heatmapNarrative = useMemo(
    () => buildHeatmapNarrative(filteredHourlyCells || [], currentSummary, reportCurrency, {
      costMetric: reportOutcomeMetricSelection.costMetric,
      costMetricLabel: reportOutcomeMetricSelection.costLabel,
      prioritizeCostMetric: reportOutcomeMetricSelection.usesInstagramFollows || reportOutcomeMetricSelection.usesInstagramProfileVisits,
    }),
    [currentSummary, filteredHourlyCells, reportCurrency, reportOutcomeMetricSelection.costLabel, reportOutcomeMetricSelection.costMetric, reportOutcomeMetricSelection.usesInstagramFollows, reportOutcomeMetricSelection.usesInstagramProfileVisits],
  );
  const hasLiveAnalytics = hasLiveAnalyticsResponse({
    trend: isUnavailableResult(currentTrend) ? null : currentTrend,
    summary: summaryResponse?.summary ? summaryResponse : null,
    distribution: distributionResponse,
    hourly: hourlyBreakdown,
  });
  const liveProvenance = currentTrend?.provenance || hourlyBreakdown?.provenance;
  const reportFreshnessLabel = hasLiveAnalytics && liveProvenance
    ? `Calculated ${formatRelativeDate(liveProvenance.generatedAt, liveProvenance.timezone)} (${liveProvenance.timezone})`
    : selectedRunMatchesSelectedRange && selectedRun
      ? `Saved snapshot ${formatRelativeDate(selectedRun.provenance?.generatedAt || selectedRun.createdAt)}`
      : `Viewing ${formatReportDateRange(startDate, endDate)}`;
  const reportSourceLabel = hasLiveAnalytics ? 'Live analytics' : analyticsSource === 'run' ? 'Saved snapshot' : isUnavailableResult(currentTrend) ? 'No ad data available' : 'Waiting for data';
  const reportDataSourceLabel = describeReportDataSource(analyticsSource === 'run' ? selectedRun?.provenance : currentTrend?.provenance);
  const reportTrustNote = !selectedRun
    ? hasLiveAnalytics
      ? 'You are viewing live analytics for the selected range. Generate a preview when you want a saved snapshot you can resend or export.'
      : 'Generate a preview when you want the first saved snapshot for this range.'
    : selectedRunMatchesSelectedRange && hasLiveAnalytics
      ? 'The charts below use live analytics for this range. The saved report above is the latest snapshot you can resend or export.'
      : selectedRunMatchesSelectedRange
        ? 'This view is using the latest saved snapshot for the selected range.'
        : hasLiveAnalytics
          ? 'The saved report above is the latest saved snapshot. The charts below reflect the date range and filters currently on screen.'
          : 'The saved report above is the latest snapshot available right now.';
  const deliveryPreviewNote = buildDeliveryPreviewNote({
    selectedRun,
    selectedRunMatchesSelectedRange,
  });
  const analyticsWarnings = useMemo(
    () => collectReportWarningMessages(analyticsSource === 'run'
      ? [selectedRun, isUnavailableResult(currentTrend) ? currentTrend : null]
      : [currentTrend, summaryResponse, distributionResponse, conversionBreakdownResponse, hourlyBreakdown, breakdownResponse]),
    [analyticsSource, breakdownResponse, conversionBreakdownResponse, currentTrend, distributionResponse, hourlyBreakdown, selectedRun, summaryResponse],
  );
  const gainersContent = buildMoversContent({
    comparisonAvailable,
    comparisonLegendLabel,
    compareWithPrevious,
    emptyMessage: 'No gainers were detected in the available comparison data.',
    items: movers.gainers,
    reportCurrency,
    unavailableSuffix: 'gainers',
    variant: 'positive',
  });
  const declinersContent = buildMoversContent({
    comparisonAvailable,
    comparisonLegendLabel,
    compareWithPrevious,
    emptyMessage: 'No decliners were detected in the available comparison data.',
    items: movers.decliners,
    reportCurrency,
    unavailableSuffix: 'decliners',
    variant: 'negative',
  });

  return {
    analyticsWarnings,
    canRenderCampaignNarratives,
    comparisonAvailable,
    comparisonLegendLabel,
    comparisonModeLabel,
    comparisonRange,
    comparisonRangeLabel,
    declinersContent,
    deliveryPreviewNote,
    distributionNarrative,
    distributionSectionState,
    gainersContent,
    hasLiveAnalytics,
    heatmapNarrative,
    hourlySectionState,
    hourlyTemporaryFailureMessage,
    hourlyUnexpectedDetail,
    hourlyUnsupportedMessage,
    rangeValidationMessage,
    reportDataSourceLabel,
    reportFreshnessLabel,
    reportSourceLabel,
    reportTrustNote,
    rowSectionState,
    summarySectionState,
    trendSectionState,
  };
}

function buildMoversContent({
  comparisonAvailable,
  comparisonLegendLabel,
  compareWithPrevious,
  emptyMessage,
  items,
  reportCurrency,
  unavailableSuffix,
  variant,
}: {
  comparisonAvailable: boolean;
  comparisonLegendLabel: string;
  compareWithPrevious: boolean;
  emptyMessage: string;
  items: ReportMover[];
  reportCurrency?: string;
  unavailableSuffix: string;
  variant: 'positive' | 'negative';
}): ReactNode {
  if (!compareWithPrevious) {
    return createElement('p', { className: 'muted-text' }, `Turn comparison on to rank ${unavailableSuffix}.`);
  }

  if (!comparisonAvailable) {
    return createElement('p', { className: 'muted-text' }, `${comparisonLegendLabel} ${unavailableSuffix} are unavailable until comparison trend data is available.`);
  }

  if (items.length === 0) {
    return createElement('p', { className: 'muted-text' }, emptyMessage);
  }

  return items.map((item) => createElement(
    'div',
    { className: 'report-movers-list__row', key: item.id },
    createElement(
      'div',
      null,
      createElement('strong', null, item.campaignName),
      createElement('div', { className: 'table-secondary' }, getPlatformLabel(item.platform)),
    ),
    createElement(
      'span',
      { className: `report-movers-list__delta report-movers-list__delta--${variant}` },
      formatReportMoverDelta(item, reportCurrency),
    ),
  ));
}
