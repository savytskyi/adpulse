import { BadRequestError } from '../../../middleware/errorHandler';
import { platformAccountIdsMatch } from '../adMetrics/accountIds';
import { buildAccountScopeKey, parseAccountScopeKey } from '../adMetrics/scopeKeys';
import type { AttributionModel } from '../attribution/attributionModels';
import type { AdPlatformSlug } from '../types';

export type ReportRequestFilters = {
  platform?: AdPlatformSlug;
  platforms?: AdPlatformSlug[];
  accountId?: string;
  accountIds?: string[];
  /** Exact "platform:accountId" pairs. Account IDs alone are not unique across platforms. */
  accountScopeKeys?: string[];
  campaignIds?: string[];
  status?: 'all' | 'enabled' | 'paused' | 'removed';
  attributionModel?: AttributionModel;
};

export type ReportBreakdownFilters = ReportRequestFilters & {
  campaignId?: string;
  entityLevel?: 'campaign' | 'adset' | 'ad';
};

type ReportAccountFilterTarget = {
  externalAccountId: string;
  platformConnection: {
    platform: string;
  };
};

type ReportRowFilterTarget = {
  accountId: string;
  platform: string;
  status: string;
};

type ReportMetricRowFilterTarget = ReportRowFilterTarget & {
  campaignId: string;
  entityLevel: 'campaign' | 'subcampaign';
  entityType?: string | null;
  adSetId?: string | null;
};

function isAdMetricRow(row: Pick<ReportMetricRowFilterTarget, 'entityLevel' | 'entityType'>) {
  return row.entityLevel === 'subcampaign' && row.entityType === 'meta_ad';
}

const platformLabels: Record<AdPlatformSlug, string> = {
  meta: 'Meta Ads',
  google: 'Google Ads',
  tiktok: 'TikTok Ads',
  linkedin: 'LinkedIn Ads',
  reddit: 'Reddit Ads',
};

const removedStatusWords = new Set(['remove', 'removed', 'delete', 'deleted', 'deletion', 'archive', 'archived']);
const pausedStatusWords = new Set(['pause', 'paused', 'disable', 'disabled', 'inactive', 'deactivated', 'suspended', 'stopped']);
const enabledStatusWords = new Set(['active', 'enable', 'enabled', 'limited']);

/**
 * Compares whole words, because "INACTIVE" contains "active". The frontend has the same rule in lib/reportTable.ts.
 * Anything else, such as COMPLETED, DRAFT or PENDING_REVIEW, is neither running nor paused by someone.
 */
export function normalizeReportCampaignStatus(status: string) {
  const words = status.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.some((word) => removedStatusWords.has(word))) return 'removed';
  if (words.some((word) => pausedStatusWords.has(word))) return 'paused';
  if (words.some((word) => enabledStatusWords.has(word))) return words.includes('not') ? 'paused' : 'enabled';
  return 'unknown';
}

type AccountFilters = Pick<ReportRequestFilters, 'accountId' | 'platform' | 'accountIds' | 'platforms' | 'accountScopeKeys'>;

/** `accountScopeKeys` holds exact platform and account pairs. The other filters narrow the result further. */
function matchesAccountFilters(platform: string, accountId: string, filters: AccountFilters) {
  if (filters.platform && platform !== filters.platform) return false;
  if (filters.platforms?.length && !filters.platforms.includes(platform as AdPlatformSlug)) return false;
  if (filters.accountId && !platformAccountIdsMatch(platform, accountId, filters.accountId)) return false;
  if (filters.accountIds?.length && !filters.accountIds.some((id) => platformAccountIdsMatch(platform, accountId, id))) return false;
  if (!filters.accountScopeKeys) return true;
  const key = buildAccountScopeKey({ platform, accountId });
  return filters.accountScopeKeys.some((value) => {
    const pair = parseAccountScopeKey(value);
    return pair !== null && buildAccountScopeKey(pair) === key;
  });
}

/** True when a filter can leave out campaigns that other revenue may belong to. */
export function isNarrowedReportRequest(filters: ReportBreakdownFilters) {
  return Boolean(
    filters.platform || filters.platforms?.length || filters.accountId || filters.accountIds?.length || filters.accountScopeKeys
    || filters.campaignId || filters.campaignIds?.length || (filters.status && filters.status !== 'all'),
  );
}

export function filterReportingAccountsForRequest<T extends ReportAccountFilterTarget>(accounts: T[], filters: AccountFilters) {
  const platformOf = (account: T) => account.platformConnection.platform.toLowerCase();
  const selected = accounts.filter((account) => matchesAccountFilters(platformOf(account), account.externalAccountId, filters));

  // A bare account ID that exists on several platforms does not say which account was meant.
  if (!filters.accountScopeKeys) {
    const isAmbiguous = [filters.accountId, ...(filters.accountIds || [])].some((id) => id && new Set(selected
      .filter((account) => platformAccountIdsMatch(platformOf(account), account.externalAccountId, id))
      .map(platformOf)).size > 1);
    if (isAmbiguous) {
      throw new BadRequestError('This ad account ID exists on more than one platform. Send accountScopeKeys, for example "google:123".');
    }
  }

  return selected;
}

export function filterReportRowsForRequest<T extends ReportRowFilterTarget>(rows: T[], filters: ReportRequestFilters) {
  return rows.filter((row) => {
    if (!matchesAccountFilters(row.platform, row.accountId, filters)) {
      return false;
    }

    if (filters.status && filters.status !== 'all' && normalizeReportCampaignStatus(row.status) !== filters.status) {
      return false;
    }

    if (filters.campaignIds && filters.campaignIds.length > 0) {
      const rowWithCampaignId = row as T & { campaignId?: string };
      if (!rowWithCampaignId.campaignId || !filters.campaignIds.includes(rowWithCampaignId.campaignId)) {
        return false;
      }
    }

    return true;
  });
}

export function filterReportMetricRowsForRequest<T extends ReportMetricRowFilterTarget>(rows: T[], filters: ReportBreakdownFilters) {
  return rows.filter((row) => {
    if (!matchesAccountFilters(row.platform, row.accountId, filters)) {
      return false;
    }

    if (filters.status && filters.status !== 'all' && normalizeReportCampaignStatus(row.status) !== filters.status) {
      return false;
    }

    if (filters.campaignId && row.campaignId !== filters.campaignId) {
      return false;
    }

    if (filters.campaignIds && filters.campaignIds.length > 0 && !filters.campaignIds.includes(row.campaignId)) {
      return false;
    }

    if (!filters.entityLevel) {
      return true;
    }

    return filters.entityLevel === 'campaign'
      ? row.entityLevel === 'campaign'
      : filters.entityLevel === 'ad'
        ? isAdMetricRow(row)
        : row.entityLevel === 'subcampaign';
  });
}

export function buildMissingReportAccountMessage(filters: AccountFilters) {
  if (filters.accountId) {
    return 'The selected ad account is no longer available for this report view. Clear the account filter and try again.';
  }

  if (filters.accountScopeKeys || (filters.accountIds && filters.accountIds.length > 0)) {
    return 'One or more selected ad accounts are no longer available for this report view. Clear the account filter and try again.';
  }

  if (filters.platform) {
    return `No connected ${platformLabels[filters.platform]} accounts are available for this report view.`;
  }

  if (filters.platforms && filters.platforms.length === 1) {
    return `No connected ${platformLabels[filters.platforms[0]!]} accounts are available for this report view.`;
  }

  return 'No connected ad accounts match the current report filters.';
}
