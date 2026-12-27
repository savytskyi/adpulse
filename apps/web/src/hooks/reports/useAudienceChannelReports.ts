import { useMemo } from 'react';
import type { DateRangeValue } from '../../lib/dateRanges';
import {
  buildOrganicSocialReportSourceKey,
  isOrganicSocialSourceFilterValue,
  organicSocialReportProviderSet,
  parseOrganicSocialSourceFilterValue,
} from '../../lib/organicSocialSources';
import type { AudienceConnectionsOverview, OrganicSocialProvider, OrganicSocialReportResponse } from '../../lib/types';
import { useOrganicSocialReport } from '../useOrganicSocialReport';

function buildEmptyOrganicSocialReport(dateFrom: string, dateTo: string, providers: OrganicSocialProvider[]): OrganicSocialReportResponse {
  return {
    dateFrom,
    dateTo,
    providers,
    rows: [],
    totals: {
      postsPublished: 0,
      repliesSent: 0,
      repliesReceived: 0,
      followerDelta: 0,
      followerCountEndOfPeriod: null,
      impressions: 0,
      views: 0,
      profileViews: 0,
      reach: 0,
      engagements: 0,
    },
  };
}

/** Turns the audience filters into channel sources and loads those channels for the range and its comparison. */
export function useAudienceChannelReports({
  active,
  audienceConnections,
  comparisonRange,
  endDate,
  selectedAudienceProviders,
  selectedAudienceSourceIds,
  startDate,
  token,
  workspaceId,
}: {
  active: boolean;
  audienceConnections: AudienceConnectionsOverview | null;
  comparisonRange: DateRangeValue | null;
  endDate: string;
  selectedAudienceProviders: string[];
  selectedAudienceSourceIds: string[];
  startDate: string;
  token: string | null;
  workspaceId: string | null;
}) {
  const selectedOrganicSocialProviders = useMemo(() => selectedAudienceProviders.filter((provider): provider is OrganicSocialProvider => organicSocialReportProviderSet.has(provider as OrganicSocialProvider)), [selectedAudienceProviders]);
  const organicSocialSourceSelection = useMemo(() => {
    if (selectedAudienceSourceIds.length === 0) {
      return {
        isPending: false,
        providers: undefined,
        sourceKeys: undefined,
        sourceIds: undefined,
        sourceFilterExcludesOrganicSocial: false,
      };
    }

    const hasSelectedAudienceSource = selectedAudienceSourceIds.some((sourceId) => !isOrganicSocialSourceFilterValue(sourceId));
    if (hasSelectedAudienceSource && !audienceConnections) {
      return {
        isPending: true,
        providers: undefined,
        sourceKeys: undefined,
        sourceIds: undefined,
        sourceFilterExcludesOrganicSocial: false,
      };
    }

    const selectedSourceIdSet = new Set(selectedAudienceSourceIds);
    const selectedOrganicSources = (audienceConnections?.sources || [])
      .filter((source) => selectedSourceIdSet.has(source.id) && organicSocialReportProviderSet.has(source.provider as OrganicSocialProvider));
    const selectedDirectOrganicSources = selectedAudienceSourceIds
      .map(parseOrganicSocialSourceFilterValue)
      .filter((source): source is { provider: OrganicSocialProvider; sourceId: string } => Boolean(source));
    const sourceIds = [
      ...selectedOrganicSources.map((source) => source.sourceId),
      ...selectedDirectOrganicSources.map((source) => source.sourceId),
    ];
    const sourceKeys = [
      ...selectedOrganicSources.map((source) => buildOrganicSocialReportSourceKey(source.provider as OrganicSocialProvider, source.sourceId)),
      ...selectedDirectOrganicSources.map((source) => buildOrganicSocialReportSourceKey(source.provider, source.sourceId)),
    ];
    const providers = Array.from(new Set([
      ...selectedOrganicSources.map((source) => source.provider as OrganicSocialProvider),
      ...selectedDirectOrganicSources.map((source) => source.provider),
    ]));

    return {
      isPending: false,
      providers: providers.length > 0 ? providers : undefined,
      sourceKeys: sourceKeys.length > 0 ? sourceKeys : undefined,
      sourceIds: sourceIds.length > 0 ? sourceIds : undefined,
      sourceFilterExcludesOrganicSocial: sourceIds.length === 0,
    };
  }, [audienceConnections, selectedAudienceSourceIds]);
  const organicSocialReportProviders = selectedAudienceProviders.length > 0
    ? selectedOrganicSocialProviders
    : organicSocialSourceSelection.providers;
  const organicSocialProviderFilterExcludesOrganicSocial = selectedAudienceProviders.length > 0 && selectedOrganicSocialProviders.length === 0;
  const organicSocialFiltersExcludeOrganicSocial = organicSocialProviderFilterExcludesOrganicSocial || organicSocialSourceSelection.sourceFilterExcludesOrganicSocial;
  const shouldLoadOrganicSocialReport = active
    && !organicSocialSourceSelection.isPending
    && !organicSocialFiltersExcludeOrganicSocial;
  const { error: organicSocialError, loading: organicSocialLoading, response: organicSocialResponse } = useOrganicSocialReport({
    enabled: shouldLoadOrganicSocialReport,
    endDate,
    providers: organicSocialReportProviders,
    sourceKeys: organicSocialSourceSelection.sourceKeys,
    sourceIds: organicSocialSourceSelection.sourceIds,
    startDate,
    token,
    workspaceId,
  });
  const { loading: organicSocialComparisonLoading, response: organicSocialComparisonResponse } = useOrganicSocialReport({
    enabled: shouldLoadOrganicSocialReport && Boolean(comparisonRange),
    endDate: comparisonRange?.endDate || endDate,
    providers: organicSocialReportProviders,
    sourceKeys: organicSocialSourceSelection.sourceKeys,
    sourceIds: organicSocialSourceSelection.sourceIds,
    startDate: comparisonRange?.startDate || startDate,
    token,
    workspaceId,
  });
  const organicSocialDisplayResponse = organicSocialFiltersExcludeOrganicSocial
    ? buildEmptyOrganicSocialReport(startDate, endDate, organicSocialReportProviders || [])
    : organicSocialResponse;
  const organicSocialComparisonDisplayResponse = organicSocialFiltersExcludeOrganicSocial || !comparisonRange
    ? null
    : organicSocialComparisonResponse;
  const organicSocialDisplayLoading = organicSocialSourceSelection.isPending || organicSocialLoading || organicSocialComparisonLoading;
  const organicSocialDisplayError = organicSocialFiltersExcludeOrganicSocial ? null : organicSocialError;

  return {
    comparisonResponse: organicSocialComparisonDisplayResponse,
    error: organicSocialDisplayError,
    loading: organicSocialDisplayLoading,
    response: organicSocialDisplayResponse,
  };
}
