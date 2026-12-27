import type { CampaignRow } from './types';
import {
  buildCampaignTriageOptions,
  formatCampaignTriageCountSummary,
  getCappedCampaignTriageStates,
  getCampaignTriageGroupFilter,
  getCampaignTriageState,
  matchesCampaignTriageFilter,
  type CampaignTriageLabelContext,
  type CampaignTriageContext,
  type CampaignTriageFilter,
  type CampaignTriageState,
} from './reportTriage';

export type CampaignStatusFilter = 'all' | 'enabled' | 'paused' | 'removed';
export type CampaignStatusTone = Exclude<CampaignStatusFilter, 'all'> | 'unknown';
export type CampaignSortDirection = 'asc' | 'desc';
export type CampaignSortColumn =
  | 'campaignName'
  | 'platform'
  | 'spend'
  | 'revenue'
  | 'roas'
  | 'impressions'
  | 'clicks'
  | 'ctr'
  | 'cpc'
  | 'cpm'
  | 'conversions'
  | 'instagramFollows'
  | 'instagramProfileVisits'
  | 'cpa'
  | 'costPerInstagramFollow'
  | 'costPerInstagramProfileVisit'
  | 'deltaSpend'
  | 'status';

export {
  buildCampaignTriageOptions,
  formatCampaignTriageCountSummary,
  getCappedCampaignTriageStates,
  getCampaignTriageGroupFilter,
  getCampaignTriageState,
  matchesCampaignTriageFilter,
};
export type {
  CampaignTriageLabelContext,
  CampaignTriageContext,
  CampaignTriageFilter,
  CampaignTriageState,
};

export const visibleCampaignSortColumns: CampaignSortColumn[] = [
  'campaignName',
  'platform',
  'spend',
  'revenue',
  'roas',
  'impressions',
  'clicks',
  'ctr',
  'cpc',
  'conversions',
  'instagramFollows',
  'instagramProfileVisits',
  'cpa',
  'costPerInstagramFollow',
  'costPerInstagramProfileVisit',
];

const platformLabels: Record<string, string> = {
  meta: 'Meta',
  google: 'Google',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  reddit: 'Reddit',
  x: 'X',
  threads: 'Threads',
  instagram: 'Instagram',
  instagram_messaging: 'Instagram Messaging',
  facebook_page: 'Facebook Pages',
  facebook_messenger: 'Facebook Messenger',
  telegram: 'Telegram',
  telegram_messaging: 'Telegram',
  whatsapp: 'WhatsApp',
  whatsapp_business: 'WhatsApp Business',
  whatsapp_business_messaging: 'WhatsApp Business',
  'facebook-pages': 'Facebook Pages',
  discord: 'Discord',
  slack: 'Slack',
  youtube: 'YouTube',
  meta_ads: 'Meta Ads',
  google_ads: 'Google Ads',
  tiktok_ads: 'TikTok Ads',
  linkedin_ads: 'LinkedIn Ads',
  reddit_ads: 'Reddit Ads',
  stripe: 'Stripe',
  apple_iap: 'Apple App Store',
  'apple-iap': 'Apple App Store',
  google_play: 'Google Play',
  'google-play': 'Google Play',
  shopify: 'Shopify',
  paddle: 'Paddle',
  appsflyer: 'AppsFlyer',
};

function compareNullableNumbers(left: number | null | undefined, right: number | null | undefined, direction: CampaignSortDirection) {
  if (left == null && right == null) {
    return 0;
  }

  if (left == null) {
    return 1;
  }

  if (right == null) {
    return -1;
  }

  return direction === 'asc' ? left - right : right - left;
}

function compareStrings(left: string, right: string, direction: CampaignSortDirection) {
  const comparison = left.localeCompare(right, undefined, { sensitivity: 'base' });
  return direction === 'asc' ? comparison : comparison * -1;
}

export function getPlatformLabel(platform: string) {
  return platformLabels[platform] || `${platform.slice(0, 1).toUpperCase()}${platform.slice(1)}`;
}

const removedStatusWords = new Set(['remove', 'removed', 'delete', 'deleted', 'deletion', 'archive', 'archived']);
const pausedStatusWords = new Set(['pause', 'paused', 'disable', 'disabled', 'inactive', 'deactivated', 'suspended', 'stopped']);
const enabledStatusWords = new Set(['active', 'enable', 'enabled', 'limited']);

/** Compares whole words, because "INACTIVE" contains "active". The API has the same rule in reportRequestFilters.ts. */
export function normalizeCampaignStatus(status: string): CampaignStatusTone {
  const words = status.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.some((word) => removedStatusWords.has(word))) return 'removed';
  if (words.some((word) => pausedStatusWords.has(word))) return 'paused';
  if (words.some((word) => enabledStatusWords.has(word))) return words.includes('not') ? 'paused' : 'enabled';
  return 'unknown';
}

export function formatCampaignStatusLabel(status: string) {
  const normalized = status.trim().toLowerCase();
  const tone = normalizeCampaignStatus(status);

  if (tone === 'enabled') {
    if (normalized.includes('limited')) {
      return 'Enabled (limited)';
    }

    if (normalized.includes('enable')) {
      return 'Enabled';
    }

    return 'Active';
  }

  if (tone === 'paused') {
    return 'Paused';
  }

  if (tone === 'removed') {
    return 'Removed';
  }

  if (!normalized) {
    return 'Unknown';
  }

  return status
    .trim()
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

export function matchesCampaignStatusFilter(status: string, filter: CampaignStatusFilter) {
  return filter === 'all' || normalizeCampaignStatus(status) === filter;
}

export function getDefaultCampaignSortDirection(column: CampaignSortColumn): CampaignSortDirection {
  if (column === 'campaignName' || column === 'platform' || column === 'status') {
    return 'asc';
  }

  return 'desc';
}

export function sortCampaignRows(rows: CampaignRow[], column: CampaignSortColumn, direction: CampaignSortDirection) {
  return [...rows].sort((left, right) => {
    let comparison = 0;

    switch (column) {
      case 'campaignName':
        comparison = compareStrings(left.campaignName, right.campaignName, direction);
        break;
      case 'platform':
        comparison = compareStrings(getPlatformLabel(left.platform), getPlatformLabel(right.platform), direction);
        break;
      case 'spend':
        comparison = compareNullableNumbers(left.spend, right.spend, direction);
        break;
      case 'revenue':
        comparison = compareNullableNumbers(left.revenue, right.revenue, direction);
        break;
      case 'roas':
        comparison = compareNullableNumbers(left.roas, right.roas, direction);
        break;
      case 'impressions':
        comparison = compareNullableNumbers(left.impressions, right.impressions, direction);
        break;
      case 'clicks':
        comparison = compareNullableNumbers(left.clicks, right.clicks, direction);
        break;
      case 'ctr':
        comparison = compareNullableNumbers(left.ctr, right.ctr, direction);
        break;
      case 'cpc':
        comparison = compareNullableNumbers(left.cpc, right.cpc, direction);
        break;
      case 'cpm':
        comparison = compareNullableNumbers(left.cpm, right.cpm, direction);
        break;
      case 'conversions':
        comparison = compareNullableNumbers(left.conversions, right.conversions, direction);
        break;
      case 'instagramFollows':
        comparison = compareNullableNumbers(left.instagramFollows, right.instagramFollows, direction);
        break;
      case 'instagramProfileVisits':
        comparison = compareNullableNumbers(left.instagramProfileVisits, right.instagramProfileVisits, direction);
        break;
      case 'cpa':
        comparison = compareNullableNumbers(left.cpa, right.cpa, direction);
        break;
      case 'costPerInstagramFollow':
        comparison = compareNullableNumbers(left.costPerInstagramFollow, right.costPerInstagramFollow, direction);
        break;
      case 'costPerInstagramProfileVisit':
        comparison = compareNullableNumbers(left.costPerInstagramProfileVisit, right.costPerInstagramProfileVisit, direction);
        break;
      case 'deltaSpend':
        comparison = compareNullableNumbers(left.deltas.spend, right.deltas.spend, direction);
        break;
      case 'status':
        comparison = compareStrings(left.status, right.status, direction);
        break;
    }

    if (comparison !== 0) {
      return comparison;
    }

    return left.campaignName.localeCompare(right.campaignName, undefined, { sensitivity: 'base' });
  });
}
