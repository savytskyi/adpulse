import { resolveAudienceMovement, type AudienceMovementStatus } from './audienceMovementPolicy';
import type { PaymentCoverage } from './payments/paymentTypes';
import type { PlatformConnectionStatus, SocialAudienceProvider } from '../../generated/prisma/client';
import type { AdPlatformSlug, ReportDataWarning } from './types';
import type { PaymentSourceMetadata } from './payments/paymentTypes';
import type { CrossFunnelSummary } from './funnel/crossFunnelTypes';
import type { PaybackSignal } from './funnel/paybackSignal';

export type AudienceProviderSlug = 'instagram' | 'facebook_page' | 'telegram' | 'discord' | 'slack' | 'youtube';
export type SpendProviderSlug = 'meta_ads' | 'google_ads' | 'tiktok_ads' | 'linkedin_ads' | 'reddit_ads';
export type AudienceMetricMode = 'growth' | 'total';
export type AudienceScopeMode = 'auto' | 'all' | 'custom';

export const audienceProviderSlugs = ['instagram', 'facebook_page', 'telegram', 'discord', 'slack', 'youtube'] as const satisfies readonly AudienceProviderSlug[];
export const spendProviderSlugs = ['meta_ads', 'google_ads', 'tiktok_ads', 'linkedin_ads', 'reddit_ads'] as const satisfies readonly SpendProviderSlug[];

export const socialAudienceProviderDbToSlug: Record<SocialAudienceProvider, AudienceProviderSlug> = {
  INSTAGRAM: 'instagram',
  FACEBOOK_PAGE: 'facebook_page',
  TELEGRAM: 'telegram',
  DISCORD: 'discord',
  SLACK: 'slack',
  YOUTUBE: 'youtube',
};

export const socialAudienceProviderSlugToDb = {
  instagram: 'INSTAGRAM',
  facebook_page: 'FACEBOOK_PAGE',
  telegram: 'TELEGRAM',
  discord: 'DISCORD',
  slack: 'SLACK',
  youtube: 'YOUTUBE',
} as const satisfies Record<AudienceProviderSlug, SocialAudienceProvider>;

const audienceProviderLabels: Record<AudienceProviderSlug, string> = {
  instagram: 'Instagram',
  facebook_page: 'Facebook Pages',
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  youtube: 'YouTube',
};

const spendProviderLabels: Record<SpendProviderSlug, string> = {
  meta_ads: 'Meta Ads',
  google_ads: 'Google Ads',
  tiktok_ads: 'TikTok Ads',
  linkedin_ads: 'LinkedIn Ads',
  reddit_ads: 'Reddit Ads',
};

export interface DailySpendRow {
  date: string;
  provider: SpendProviderSlug;
  sourceId: string;
  sourceName: string;
  campaignId?: string | null;
  campaignName?: string | null;
  amount: number;
  currency: string;
  profileVisits?: number | null;
}

export interface DailyAudienceRow {
  date: string;
  provider: AudienceProviderSlug;
  sourceId: string;
  sourceName: string;
  audienceCountEndOfDay: number | null;
  netNewAudience: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  movementStatus?: AudienceMovementStatus;
}

export interface AudienceMetricSnapshot {
  date: string;
  audienceCountEndOfDay: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  rawPayload: Record<string, unknown>;
}

export interface AudienceProviderStatusResponse {
  provider: AudienceProviderSlug;
  label: string;
  status: PlatformConnectionStatus;
  isConfigured: boolean;
  availableCount: number;
  selectedCount: number;
  lastSyncedAt: string | null;
}

export interface AudienceSourceItemResponse {
  id: string;
  provider: AudienceProviderSlug;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  isSelected: boolean;
  status: PlatformConnectionStatus;
  lastSyncedAt: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AudienceConnectionsOverviewResponse {
  statuses: AudienceProviderStatusResponse[];
  sources: AudienceSourceItemResponse[];
}

export interface SpendSourceCampaignMetadata {
  campaignSelectionId?: string;
  campaignId: string;
  campaignName: string;
}

export interface SpendSourceMetadata {
  selectionId: string;
  provider: SpendProviderSlug;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  campaigns: SpendSourceCampaignMetadata[];
}

export interface AudienceSourceMetadata {
  selectionId: string;
  provider: AudienceProviderSlug;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  isSelected: boolean;
  status: PlatformConnectionStatus;
  lastSyncedAt?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AudienceGrowthVsSpendSeriesPoint {
  date: string;
  value: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  audienceGrowth?: number | null;
  movementStatus?: AudienceMovementStatus;
  audienceSize?: number | null;
}

export interface AudienceGrowthVsSpendSeries {
  key: string;
  label: string;
  type: 'spend' | 'audience_growth' | 'payments';
  provider?: string | null;
  sourceId?: string | null;
  sourceName?: string | null;
  sourceUsername?: string | null;
  data: AudienceGrowthVsSpendSeriesPoint[];
}

export interface AudienceGrowthVsSpendResponse {
  cashAvailability?: PaymentCoverage;
  /** partial or unavailable: spend is missing for some or all accounts, so it must not be read as zero. */
  spendStatus?: 'complete' | 'partial' | 'unavailable';
  dateFrom: string;
  dateTo: string;
  audienceMetric: AudienceMetricMode;
  currency: string | null;
  series: AudienceGrowthVsSpendSeries[];
  warnings?: ReportDataWarning[];
  crossFunnel?: CrossFunnelSummary;
  paybackSignal?: PaybackSignal;
  sources: {
    spend: SpendSourceMetadata[];
    audience: AudienceSourceMetadata[];
    selectedAudience: AudienceSourceMetadata[];
    payments: PaymentSourceMetadata[];
  };
}

export function getAudienceProviderLabel(provider: AudienceProviderSlug) {
  return audienceProviderLabels[provider] || provider;
}

export function getSpendProviderLabel(provider: SpendProviderSlug) {
  return spendProviderLabels[provider] || provider;
}

export function normalizeSpendProviderFromPlatform(platform: AdPlatformSlug): SpendProviderSlug {
  switch (platform) {
    case 'meta':
      return 'meta_ads';
    case 'google':
      return 'google_ads';
    case 'tiktok':
      return 'tiktok_ads';
    case 'linkedin':
      return 'linkedin_ads';
    default:
      return 'reddit_ads';
  }
}

export function mapSpendProviderToPlatform(provider: SpendProviderSlug): AdPlatformSlug {
  switch (provider) {
    case 'meta_ads':
      return 'meta';
    case 'google_ads':
      return 'google';
    case 'tiktok_ads':
      return 'tiktok';
    case 'linkedin_ads':
      return 'linkedin';
    default:
      return 'reddit';
  }
}

const uuidLikePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Scope campaign selections by the persisted ad account selection id so duplicate provider
// campaign ids do not collide when the audience growth view filters spend rows.
export function buildSpendCampaignSelectionId(selectionId: string, campaignId: string) {
  return `${selectionId}:${encodeURIComponent(campaignId)}`;
}

export function parseSpendCampaignSelectionId(value: string) {
  const separatorIndex = value.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex >= value.length - 1) {
    return null;
  }

  const selectionId = value.slice(0, separatorIndex);
  if (!uuidLikePattern.test(selectionId)) {
    return null;
  }

  return {
    selectionId,
    campaignId: decodeURIComponent(value.slice(separatorIndex + 1)),
  };
}

export function toUtcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function shiftDateString(value: string, days: number): string {
  const date = toUtcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateString(date);
}

export function listDateRangeDays(range: { start: string; end: string }): string[] {
  const days: string[] = [];
  const cursor = toUtcDate(range.start);
  const end = toUtcDate(range.end);

  while (cursor.getTime() <= end.getTime()) {
    days.push(toDateString(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return days;
}

// Audience snapshots are stored per day and refreshed in place, including same-day partial
// snapshots. Net new audience is only calculated when both the current day and the previous
// day have concrete audience counts.
export function buildAudienceDailyMetricRows(
  requestedRange: { start: string; end: string },
  snapshots: AudienceMetricSnapshot[],
): Array<{
  date: string;
  audienceCountEndOfDay: number | null;
  netNewAudience: number | null;
  newAudience: number | null;
  audienceLoss: number | null;
  rawPayload: Record<string, unknown> | null;
}> {
  const snapshotMap = new Map(snapshots.map((snapshot) => [snapshot.date, snapshot]));

  return listDateRangeDays(requestedRange).map((date) => {
    const snapshot = snapshotMap.get(date) || null;
    if (!snapshot) {
      return {
        date,
        audienceCountEndOfDay: null,
        netNewAudience: null,
        newAudience: null,
        audienceLoss: null,
        rawPayload: null,
      };
    }

    const exactNewAudience = snapshot.newAudience ?? null;
    const exactAudienceLoss = snapshot.audienceLoss ?? null;
    const rawPayload = snapshot.rawPayload || {};
    const movementMetricStatus = rawPayload.movementMetricStatus;
    const hasExactMovement = movementMetricStatus !== 'unavailable' && exactNewAudience !== null && exactAudienceLoss !== null;
    const previousSnapshot = snapshotMap.get(shiftDateString(date, -1)) || null;
    const netNewAudience = hasExactMovement
      ? exactNewAudience - exactAudienceLoss
      : previousSnapshot && snapshot.audienceCountEndOfDay !== null && previousSnapshot.audienceCountEndOfDay !== null
        ? snapshot.audienceCountEndOfDay - previousSnapshot.audienceCountEndOfDay
        : null;

    const movement = resolveAudienceMovement({
      deltaValue: netNewAudience, newAudience: exactNewAudience, audienceLoss: exactAudienceLoss,
      movementStatus: movementMetricStatus === 'unavailable' ? 'unavailable' : undefined,
    });
    return {
      date,
      audienceCountEndOfDay: snapshot.audienceCountEndOfDay,
      netNewAudience,
      newAudience: movement.newAudience,
      audienceLoss: movement.audienceLoss,
      rawPayload: hasExactMovement ? {
        ...rawPayload,
        newAudience: exactNewAudience,
        audienceLoss: exactAudienceLoss,
      } : rawPayload,
    };
  });
}
