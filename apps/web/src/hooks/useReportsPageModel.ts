import { useMemo } from 'react';
import {
  buildChangeMarkerGroupTooltip,
  buildChangeMarkerGroups,
  buildChangeMarkerScopeSummary,
} from '../lib/changeMarkers';
import { buildReportAccountSelection, type ReportAccountOption } from '../lib/reportAccounts';
import { buildReportScopeLabel } from '../lib/reportPagePresentation';
import { resolveReportOutcomeMetricSelection } from '../lib/reportMetricModel';
import { getPlatformLabel } from '../lib/reportTable';
import type { CampaignStatusFilter } from '../lib/reportTable';
import {
  buildCampaignRanking,
  buildCampaignSelectionKey,
  buildPlatformDistribution,
  buildScatterGuide,
  buildScatterPoints,
  getCampaignSelectionId,
  getPlatformColor,
  type GroupedTrendBucket,
  type ReportBreakdownMode,
  type ReportBubbleMetric,
  type ReportScatterYAxis,
} from '../lib/reportsDashboard';
import type {
  CampaignRow,
  ChangeMarker,
  ChangeMarkerCampaignOption,
  ConversionBreakdownSummary,
  ReportConfig,
  ReportDistributionResponse,
} from '../lib/types';

interface UseReportsPageModelParams {
  accountOptions: ReportAccountOption[];
  activeMarkerDraft: ChangeMarker | null;
  activeMarkerId: string | null;
  changeMarkerCampaigns: ChangeMarkerCampaignOption[];
  changeMarkers: ChangeMarker[];
  chartBreakdown: ReportBreakdownMode;
  chartGrouping: string;
  collapsedChartCampaignSelectionCount: number;
  filteredRows: CampaignRow[];
  groupedCurrentTrend: GroupedTrendBucket[];
  hasScopedCampaignFocus: boolean;
  campaignContextLabels: Map<string, string>;
  canUseLiveDistributionResponse: boolean;
  conversionBreakdownSummary: ConversionBreakdownSummary | null;
  distributionCampaignContextLabels: Map<string, string>;
  distributionResponse: ReportDistributionResponse | null;
  bubbleMetric: ReportBubbleMetric;
  reportConfig: ReportConfig | null;
  resolvedScatterYAxis: ReportScatterYAxis;
  selectedAccountId: string;
  selectedCampaignIds: string[];
  selectedPlatform: string;
  selectedStatus: CampaignStatusFilter;
}

export function useReportsPageModel({
  accountOptions,
  activeMarkerDraft,
  activeMarkerId,
  changeMarkerCampaigns,
  changeMarkers,
  chartBreakdown,
  chartGrouping,
  collapsedChartCampaignSelectionCount,
  filteredRows,
  groupedCurrentTrend,
  hasScopedCampaignFocus,
  campaignContextLabels,
  canUseLiveDistributionResponse,
  conversionBreakdownSummary,
  distributionCampaignContextLabels,
  distributionResponse,
  bubbleMetric,
  reportConfig,
  resolvedScatterYAxis,
  selectedAccountId,
  selectedCampaignIds,
  selectedPlatform,
  selectedStatus,
}: UseReportsPageModelParams) {
  const accountOptionByValue = useMemo(
    () => new Map(accountOptions.map((account) => [account.value, account] as const)),
    [accountOptions],
  );
  const changeMarkerCampaignBySelectionId = useMemo(
    () => new Map(changeMarkerCampaigns.map((campaign) => [buildCampaignSelectionKey(campaign.platform, campaign.accountId, campaign.campaignId), campaign] as const)),
    [changeMarkerCampaigns],
  );
  const visibleAccountSelectionIds = useMemo(
    () => new Set(filteredRows.map((row) => buildReportAccountSelection(row.platform, row.accountId))),
    [filteredRows],
  );
  const visibleCampaignSelectionIds = useMemo(
    () => new Set(filteredRows.map(getCampaignSelectionId)),
    [filteredRows],
  );
  const visibleChangeMarkers = useMemo(() => {
    const scopedCampaignSelectionIds = chartBreakdown === 'selectedCampaigns' && selectedCampaignIds.length > 0
      ? new Set(selectedCampaignIds)
      : visibleCampaignSelectionIds;

    return changeMarkers.filter((marker) => {
      if (!marker.platform && !marker.accountId && !marker.campaignId && !marker.subcampaignId) {
        return true;
      }

      if (!marker.platform || !marker.accountId) {
        return false;
      }

      if (marker.campaignId) {
        return scopedCampaignSelectionIds.has(buildCampaignSelectionKey(marker.platform, marker.accountId, marker.campaignId));
      }

      return visibleAccountSelectionIds.has(buildReportAccountSelection(marker.platform, marker.accountId));
    });
  }, [changeMarkers, chartBreakdown, selectedCampaignIds, visibleAccountSelectionIds, visibleCampaignSelectionIds]);
  const chartMarkerGroups = useMemo(
    () => buildChangeMarkerGroups(visibleChangeMarkers, groupedCurrentTrend),
    [groupedCurrentTrend, visibleChangeMarkers],
  );
  const markerScopeSummaryMap = useMemo(() => new Map(
    visibleChangeMarkers.map((marker) => {
      const campaignOption = marker.platform && marker.accountId && marker.campaignId
        ? changeMarkerCampaignBySelectionId.get(buildCampaignSelectionKey(marker.platform, marker.accountId, marker.campaignId)) || null
        : null;
      const accountSelection = marker.platform && marker.accountId ? buildReportAccountSelection(marker.platform, marker.accountId) : null;
      const accountLabel = campaignOption?.accountName
        || (accountSelection ? accountOptionByValue.get(accountSelection)?.name || marker.accountId : marker.accountId);
      const campaignLabel = marker.platform && marker.campaignId
        ? campaignOption?.campaignName
          || campaignContextLabels.get(buildCampaignSelectionKey(marker.platform, marker.accountId || '', marker.campaignId))
          || marker.campaignId
        : null;

      return [
        marker.id,
        buildChangeMarkerScopeSummary(marker, {
          accountLabel,
          campaignLabel,
          subcampaignLabel: marker.subcampaignId || null,
        }),
      ] as const;
    }),
  ), [accountOptionByValue, campaignContextLabels, changeMarkerCampaignBySelectionId, visibleChangeMarkers]);
  const chartMarkerGroupsWithTooltips = useMemo(
    () => chartMarkerGroups.map((group) => ({
      ...group,
      title: buildChangeMarkerGroupTooltip(group.markers, (marker) => markerScopeSummaryMap.get(marker.id) || null),
    })),
    [chartMarkerGroups, markerScopeSummaryMap],
  );
  const activeMarkerGroup = useMemo(
    () => chartMarkerGroupsWithTooltips.find((group) => group.markers.some((marker) => marker.id === activeMarkerId)) || null,
    [activeMarkerId, chartMarkerGroupsWithTooltips],
  );
  const activeMarker = useMemo(
    () => activeMarkerGroup?.markers.find((marker) => marker.id === activeMarkerId) || (activeMarkerDraft?.id === activeMarkerId ? activeMarkerDraft : null),
    [activeMarkerDraft, activeMarkerGroup, activeMarkerId],
  );
  const reportScopeLabel = buildReportScopeLabel({
    hasCampaignFocus: hasScopedCampaignFocus,
    selectedAccountId,
    selectedPlatform,
    selectedStatus,
  });
  const hasCustomChartCampaignSelection = chartBreakdown === 'selectedCampaigns'
    && selectedCampaignIds.length > 0
    && selectedCampaignIds.length < collapsedChartCampaignSelectionCount;
  const chartScopeLabel = hasCustomChartCampaignSelection
    ? 'Selected campaigns'
    : reportScopeLabel;
  const chartScopeNote = hasCustomChartCampaignSelection
    ? 'This chart is narrowed to selected campaigns. Summary cards, diagnostics, delivery preview, and campaign performance still use the current report scope.'
    : null;
  const markerCampaignOptions = useMemo(() => changeMarkerCampaigns.map((campaign) => ({
    id: buildCampaignSelectionKey(campaign.platform, campaign.accountId, campaign.campaignId),
    label: `${campaign.campaignName} · ${getPlatformLabel(campaign.platform)} · ${campaign.accountName}${campaign.status ? ` · ${campaign.status}` : ''}`,
  })), [changeMarkerCampaigns]);
  const platformDistribution = useMemo(() => canUseLiveDistributionResponse && distributionResponse
    ? distributionResponse.spendByPlatform.map((item) => ({
        id: item.platform,
        label: getPlatformLabel(item.platform),
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildPlatformDistribution(filteredRows), [canUseLiveDistributionResponse, distributionResponse, filteredRows]);
  const spendRanking = useMemo(() => canUseLiveDistributionResponse && distributionResponse
    ? distributionResponse.spendByCampaign.slice(0, 6).map((item) => ({
        id: buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        label: distributionCampaignContextLabels.get(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId)) || item.campaignName,
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildCampaignRanking(filteredRows, 'spend', 6), [canUseLiveDistributionResponse, distributionCampaignContextLabels, distributionResponse, filteredRows]);
  const revenueRanking = useMemo(() => canUseLiveDistributionResponse && distributionResponse
    ? distributionResponse.revenueByCampaign.slice(0, 6).map((item) => ({
        id: buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        label: distributionCampaignContextLabels.get(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId)) || item.campaignName,
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildCampaignRanking(filteredRows, 'revenue', 6), [canUseLiveDistributionResponse, distributionCampaignContextLabels, distributionResponse, filteredRows]);
  const reportOutcomeMetricSelection = useMemo(
    () => resolveReportOutcomeMetricSelection({
      audienceGrowthMetric: conversionBreakdownSummary?.audienceGrowthMetric || null,
      interpretationInput: reportConfig,
      rows: filteredRows,
    }),
    [conversionBreakdownSummary?.audienceGrowthMetric, filteredRows, reportConfig],
  );
  const conversionRanking = useMemo(() => canUseLiveDistributionResponse && distributionResponse
    ? distributionResponse.conversionsByCampaign.slice(0, 6).map((item) => ({
        id: buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        label: distributionCampaignContextLabels.get(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId)) || item.campaignName,
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildCampaignRanking(filteredRows, 'conversions', 6), [canUseLiveDistributionResponse, distributionCampaignContextLabels, distributionResponse, filteredRows]);
  const instagramFollowRanking = useMemo(() => canUseLiveDistributionResponse && distributionResponse?.instagramFollowsByCampaign
    ? distributionResponse.instagramFollowsByCampaign.slice(0, 6).map((item) => ({
        id: buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        label: distributionCampaignContextLabels.get(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId)) || item.campaignName,
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildCampaignRanking(filteredRows, 'instagramFollows', 6), [canUseLiveDistributionResponse, distributionCampaignContextLabels, distributionResponse, filteredRows]);
  const instagramProfileVisitRanking = useMemo(() => canUseLiveDistributionResponse && distributionResponse?.instagramProfileVisitsByCampaign
    ? distributionResponse.instagramProfileVisitsByCampaign.slice(0, 6).map((item) => ({
        id: buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId),
        label: distributionCampaignContextLabels.get(buildCampaignSelectionKey(item.platform, item.accountId, item.campaignId)) || item.campaignName,
        value: item.value,
        color: getPlatformColor(item.platform),
        platform: item.platform,
      }))
    : buildCampaignRanking(filteredRows, 'instagramProfileVisits', 6), [canUseLiveDistributionResponse, distributionCampaignContextLabels, distributionResponse, filteredRows]);
  const scatterPoints = useMemo(() => buildScatterPoints(filteredRows, resolvedScatterYAxis, bubbleMetric), [bubbleMetric, filteredRows, resolvedScatterYAxis]);
  const scatterGuide = useMemo(() => buildScatterGuide(scatterPoints, resolvedScatterYAxis), [resolvedScatterYAxis, scatterPoints]);

  return {
    activeMarker,
    activeMarkerScopeSummary: activeMarker ? markerScopeSummaryMap.get(activeMarker.id) || null : null,
    canMarkExactChartDate: chartGrouping === 'day' && accountOptions.length > 0,
    chartMarkerGroups,
    chartMarkerGroupsWithTooltips,
    chartScopeLabel,
    chartScopeNote,
    markerCampaignOptions,
    markerHint: chartGrouping !== 'day'
      ? 'Switch to day view to log a dated change directly on the chart.'
      : 'Tap, hover, or focus any day to inspect it, then use "Log change" in the date summary to save what changed there.',
      selectedMarkerPeers: activeMarkerGroup?.markers || (activeMarker ? [activeMarker] : []),
    visibleChangeMarkers,
    conversionRanking,
    instagramFollowRanking,
    instagramProfileVisitRanking,
    platformDistribution,
    reportOutcomeMetricSelection,
    revenueRanking,
    scatterGuide,
    scatterPoints,
    spendRanking,
  };
}
