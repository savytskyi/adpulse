import type {
  CampaignRow,
  ReportDistributionResponse,
  ReportHourlyAvailabilityStatus,
  ReportHourlyResponse,
  ReportSummaryResponse,
  ReportTrendResponse,
} from './types';
import { parseReportAccountSelection, type ReportAccountSelection } from './reportAccounts';

export type ReportAnalyticsState = 'loading' | 'unavailable' | 'no_data' | 'ready';
export type ReportHourlySectionState = 'loading' | 'not_supported' | 'no_data' | 'temporary_failure' | 'unexpected_error' | 'ready';

export function resolveSectionState({
  loading,
  available,
  hasData,
}: {
  loading: boolean;
  available: boolean;
  hasData: boolean;
}): ReportAnalyticsState {
  if (loading && !available) {
    return 'loading';
  }

  if (!available) {
    return 'unavailable';
  }

  return hasData ? 'ready' : 'no_data';
}

export function hasLiveAnalyticsResponse({
  distribution,
  hourly,
  summary,
  trend,
}: {
  distribution: ReportDistributionResponse | null;
  hourly: ReportHourlyResponse | null;
  summary: ReportSummaryResponse | null;
  trend: ReportTrendResponse | null;
}) {
  return trend !== null || summary !== null || distribution !== null || hourly !== null;
}

function getVisibleHourlyPlatforms({
  analyticsRows,
  platforms,
  selectedAccount,
  selectedPlatform,
}: {
  analyticsRows: CampaignRow[];
  platforms: CampaignRow['platform'][];
  selectedAccount: ReportAccountSelection;
  selectedPlatform: string;
}): CampaignRow['platform'][] {
  const accountSelection = parseReportAccountSelection(selectedAccount);
  if (accountSelection.platform) {
    return platforms.filter((platform) => platform === accountSelection.platform);
  }

  if (accountSelection.accountId) {
    const accountPlatforms = new Set(
      analyticsRows
        .filter((row) => row.accountId === accountSelection.accountId)
        .map((row) => row.platform),
    );

    return platforms.filter((platform) => accountPlatforms.has(platform));
  }

  return platforms.filter((platform) => selectedPlatform === 'all' || platform === selectedPlatform);
}

export function getVisibleUnsupportedHourlyPlatforms({
  analyticsRows,
  selectedAccount,
  selectedPlatform,
  unsupportedPlatforms,
}: {
  analyticsRows: CampaignRow[];
  selectedAccount: ReportAccountSelection;
  selectedPlatform: string;
  unsupportedPlatforms: CampaignRow['platform'][];
}): CampaignRow['platform'][] {
  return getVisibleHourlyPlatforms({
    analyticsRows,
    platforms: unsupportedPlatforms,
    selectedAccount,
    selectedPlatform,
  });
}

export function getVisibleFailedHourlyPlatforms({
  analyticsRows,
  failedPlatforms,
  selectedAccount,
  selectedPlatform,
}: {
  analyticsRows: CampaignRow[];
  failedPlatforms: CampaignRow['platform'][];
  selectedAccount: ReportAccountSelection;
  selectedPlatform: string;
}): CampaignRow['platform'][] {
  return getVisibleHourlyPlatforms({
    analyticsRows,
    platforms: failedPlatforms,
    selectedAccount,
    selectedPlatform,
  });
}

export function resolveReportHourlyAvailabilityStatus(hourly: ReportHourlyResponse | null): ReportHourlyAvailabilityStatus | null {
  if (!hourly) {
    return null;
  }

  if (hourly.availability?.status) {
    return hourly.availability.status;
  }

  if (hourly.cells.length > 0) {
    return 'available';
  }

  if (hourly.unsupportedPlatforms.length > 0) {
    return 'unsupported';
  }

  return 'no_data';
}

export function getHourlyFailedPlatforms(hourly: ReportHourlyResponse | null): CampaignRow['platform'][] {
  return hourly?.availability?.failedPlatforms || [];
}

export function resolveHourlySectionState({
  availabilityStatus,
  hasData,
  hasHourlyResponse,
  hasUnexpectedError,
  loading,
}: {
  availabilityStatus: ReportHourlyAvailabilityStatus | null;
  hasData: boolean;
  hasHourlyResponse: boolean;
  hasUnexpectedError: boolean;
  loading: boolean;
}): ReportHourlySectionState {
  if (loading && !hasHourlyResponse && !hasUnexpectedError) {
    return 'loading';
  }

  if (hasUnexpectedError) {
    return 'unexpected_error';
  }

  if (!hasHourlyResponse || !availabilityStatus) {
    return 'loading';
  }

  if (availabilityStatus === 'temporary_failure') {
    return 'temporary_failure';
  }

  if (availabilityStatus === 'unsupported') {
    return 'not_supported';
  }

  if (availabilityStatus === 'no_data' || !hasData) {
    return 'no_data';
  }

  return 'ready';
}
