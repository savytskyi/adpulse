import { normalizePlatformAccountId } from './accountIds';
import { isSupportedAdPlatform } from './platformCatalog';
import type { AdPlatformSlug } from '../types';

export function buildAccountScopeKey(row: { platform: string; accountId: string }): string {
  return `${row.platform}:${normalizePlatformAccountId(row.platform, row.accountId)}`;
}

export function buildCampaignScopeKey(row: { platform: string; accountId: string; campaignId: string }): string {
  return `${buildAccountScopeKey(row)}:${row.campaignId}`;
}

export function buildInsightEntityScopeKey(row: {
  platform: string | null;
  accountId: string | null;
  entityLevel: string;
  entityId: string;
}): string {
  return `${row.platform || 'all'}:${row.accountId || 'all'}:${row.entityLevel}:${row.entityId}`;
}

/** Reads "platform:accountId". Returns null when the value does not name exactly one platform and account. */
export function parseAccountScopeKey(value: string): { platform: AdPlatformSlug; accountId: string } | null {
  const separator = value.indexOf(':');
  const platform = value.slice(0, separator).trim().toLowerCase();
  const accountId = normalizePlatformAccountId(platform, value.slice(separator + 1));
  return separator > 0 && isSupportedAdPlatform(platform) && accountId ? { platform, accountId } : null;
}
