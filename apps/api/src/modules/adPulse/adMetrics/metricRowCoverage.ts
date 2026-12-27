import { supportsLowerLevelMetricRows, requiresLowerLevelMetricRowsForUpgrade } from './platformCatalog';
import { buildStoredAccountKey } from './metricRows';
import { isCompleteBestEffortCampaignMetricRow, isRetryableMetricEntityType } from './metricRowSemantics';
import { platformDbToSlug } from '../types';

type StoredCampaignAccountRow = {
  platform: keyof typeof platformDbToSlug;
  accountId: string;
};

type StoredMetricCoverageRow = StoredCampaignAccountRow & {
  entityLevel: 'CAMPAIGN' | 'SUBCAMPAIGN';
  entityType?: string | null;
};

type StoredMetricCoverageRun = {
  campaignRows: StoredCampaignAccountRow[];
  metricRows: StoredMetricCoverageRow[];
};

function filterRowsForAccount<T extends StoredCampaignAccountRow>(rows: T[], accountKey: string): T[] {
  return rows.filter((row) => buildStoredAccountKey(row) === accountKey);
}

function accountCanUseCampaignOnlyMetricRows(rows: StoredCampaignAccountRow[]): boolean {
  const platform = rows[0] ? platformDbToSlug[rows[0].platform] : null;

  if (!platform || !supportsLowerLevelMetricRows(platform)) {
    return true;
  }

  return !requiresLowerLevelMetricRowsForUpgrade(platform);
}

export function storedAccountNeedsMetricBackfill(
  reportRun: StoredMetricCoverageRun,
  accountKey: string,
): boolean {
  const campaignRows = filterRowsForAccount(reportRun.campaignRows, accountKey);

  if (campaignRows.length === 0) {
    return false;
  }

  const metricRows = filterRowsForAccount(reportRun.metricRows, accountKey);

  if (metricRows.some((row) => isRetryableMetricEntityType(row.entityType))) {
    return true;
  }

  if (metricRows.length === 0) {
    return true;
  }

  if (metricRows.some((row) => row.entityLevel === 'SUBCAMPAIGN')) {
    return false;
  }

  if (metricRows.every((row) => isCompleteBestEffortCampaignMetricRow(row))) {
    return false;
  }

  return !accountCanUseCampaignOnlyMetricRows(campaignRows);
}

export function buildTargetMetricBackfillAccountKeySet(
  reportRun: StoredMetricCoverageRun,
  options: { accountKeys?: string[]; force?: boolean },
): Set<string> {
  const campaignAccountKeySet = new Set(
    reportRun.campaignRows.map((row) => buildStoredAccountKey(row)),
  );
  const requestedAccountKeys = options.accountKeys?.length
    ? options.accountKeys.filter((key) => campaignAccountKeySet.has(key))
    : Array.from(campaignAccountKeySet);

  return new Set(
    requestedAccountKeys.filter((key) => options.force || storedAccountNeedsMetricBackfill(reportRun, key)),
  );
}
