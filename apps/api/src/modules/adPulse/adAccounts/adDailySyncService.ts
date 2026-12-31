import type { AdPlatform } from '../../../generated/prisma/client';
import { isLinkedInAdsEnabled } from '../../../config/deployment';
import prisma from '../../../lib/database';
import { mapWithConcurrency } from '../../../lib/boundedConcurrency';
import { logger } from '../../../lib/logger';
import type { CollectionRunOptions } from '../history/collectionState';
import { PartialProviderResponseError } from '../../../lib/providerPagination';
import { awaitProviderRequest, getProviderSignal, withProviderSignal, withProviderWorkspace } from '../../../lib/providerRequests';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import { supportedAdPlatformDbValues } from '../adMetrics/platformCatalog';
import { markPlatformReconnectRequired, refreshIfNeeded } from './platformCredentialRefresh';
import { getProviderErrorStatus } from '../providers/providerErrors';
import { fetchCampaignTimelinePoints, fetchPerformanceTimelinePoints } from '../providers/reportProviderTimeline';
import { hasActiveWorkspaceSubscription, reportProviderSyncCompleted, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import {
  platformDbToSlug,
  type CampaignReportRow,
  type ConversionBreakdownRow,
  type DateRange,
  type PerformanceMetricRow,
  type ProviderAdAccount,
} from '../types';
import {
  HISTORY_DEFAULT_ATTRIBUTION_WINDOW,
  HISTORY_ACCOUNT_TOTAL_ENTITY_ID,
  type DailyAdConversionMetricInput,
  type DailyAdMetricInput,
} from '../history/dailyHistoryService';
import { AdHistoryCoverage, completeDay } from './adHistoryCoverage';
import { isSyntheticConnection } from '../syntheticData/syntheticData';

const DEFAULT_HISTORY_INITIAL_BACKFILL_DAYS = 30;
const DEFAULT_HISTORY_SYNC_CONCURRENCY = 4;
const DEFAULT_HISTORY_ROLLING_REFRESH_DAYS = 7;

type HistoryAdAccount = {
  id: string;
  userId: string;
  workspaceId: string;
  externalAccountId: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  metadata: unknown;
  platformConnection: Parameters<typeof refreshIfNeeded>[0];
};

function resolvePositiveDays(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function isTruthyEnv(value: string | undefined) {
  return ['1', 'true', 'yes'].includes(String(value || '').trim().toLowerCase());
}

function readMetadata(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function normalizeText(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized || null;
}

function normalizeFiniteNumber(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function resolveBudget(row: {
  budgetAmount?: number | null;
  budgetType?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
}) {
  const explicitBudget = normalizeFiniteNumber(row.budgetAmount);
  if (explicitBudget !== null) {
    return { budgetAmount: explicitBudget, budgetType: normalizeText(row.budgetType) };
  }

  const dailyBudgetMinor = normalizeFiniteNumber(row.dailyBudgetMinor);
  if (dailyBudgetMinor !== null) {
    return { budgetAmount: dailyBudgetMinor / 100, budgetType: normalizeText(row.budgetType) || 'DAILY' };
  }

  const lifetimeBudgetMinor = normalizeFiniteNumber(row.lifetimeBudgetMinor);
  if (lifetimeBudgetMinor !== null) {
    return { budgetAmount: lifetimeBudgetMinor / 100, budgetType: normalizeText(row.budgetType) || 'LIFETIME' };
  }

  return { budgetAmount: null, budgetType: normalizeText(row.budgetType) };
}

function readUtmFromUrl(url: string | null, key: string) {
  if (!url) {
    return null;
  }

  try {
    return normalizeText(new URL(url).searchParams.get(key));
  } catch {
    return null;
  }
}

function resolveUrlDimensions(row: {
  landingPageUrl?: string | null;
  finalUrl?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
}) {
  const landingPageUrl = normalizeText(row.landingPageUrl);
  const finalUrl = normalizeText(row.finalUrl);
  const urlForUtm = finalUrl || landingPageUrl;

  return {
    landingPageUrl,
    finalUrl,
    utmSource: normalizeText(row.utmSource) || readUtmFromUrl(urlForUtm, 'utm_source'),
    utmMedium: normalizeText(row.utmMedium) || readUtmFromUrl(urlForUtm, 'utm_medium'),
    utmCampaign: normalizeText(row.utmCampaign) || readUtmFromUrl(urlForUtm, 'utm_campaign'),
    utmContent: normalizeText(row.utmContent) || readUtmFromUrl(urlForUtm, 'utm_content'),
    utmTerm: normalizeText(row.utmTerm) || readUtmFromUrl(urlForUtm, 'utm_term'),
  };
}

function resolveAdDimensions(row: CampaignReportRow | PerformanceMetricRow) {
  return {
    campaignType: normalizeText(row.campaignType),
    bidStrategy: normalizeText(row.bidStrategy),
    ...resolveBudget(row),
    optimizationGoal: normalizeText(row.optimizationGoal),
    attributionWindow: normalizeText(row.attributionWindow),
    ...resolveUrlDimensions(row),
  };
}

function normalizeConversionEntityType(row: ConversionBreakdownRow): DailyAdConversionMetricInput['entityType'] {
  if (row.entityLevel === 'adset') return 'adset';
  if (row.entityLevel === 'ad') return 'ad';
  return 'campaign';
}

function readAttributionWindow(metadata: Record<string, unknown> | null | undefined) {
  const value = metadata?.attributionWindow
    || metadata?.attribution_window
    || metadata?.actionAttributionWindow
    || metadata?.action_attribution_window;
  return typeof value === 'string' && value.trim() ? value.trim() : HISTORY_DEFAULT_ATTRIBUTION_WINDOW;
}

function buildRawMetrics(input: {
  row?: Record<string, unknown> | null;
  account: HistoryAdAccount;
  source: string;
  extra?: Record<string, unknown>;
}) {
  const extraFlags = Array.isArray(input.extra?.dataQualityFlags)
    ? input.extra.dataQualityFlags.filter((flag): flag is string => typeof flag === 'string')
    : [];
  const dataQualityFlags = Array.from(new Set([
    input.account.currency ? null : 'missing_currency',
    input.account.timezone ? null : 'missing_timezone',
    ...extraFlags,
  ].filter((flag): flag is string => Boolean(flag))));
  const { dataQualityFlags: _dataQualityFlags, ...extra } = input.extra || {};

  return {
    source: input.source,
    ...extra,
    ...(dataQualityFlags.length > 0 ? { dataQualityFlags } : {}),
    ...(input.row ? { provider: input.row } : {}),
  };
}

function buildProviderAccount(account: HistoryAdAccount): ProviderAdAccount {
  const platform = account.platformConnection.platform;
  return {
    accountId: normalizePlatformAccountId(platform, account.externalAccountId),
    accountName: account.name,
    currency: account.currency,
    timezone: account.timezone,
    metadata: readMetadata(account.metadata),
  };
}

function buildAdAccountScopeId(account: HistoryAdAccount) {
  return normalizePlatformAccountId(account.platformConnection.platform, account.externalAccountId);
}

function toAccountRow(input: {
  account: HistoryAdAccount;
  platform: AdPlatform;
  date: string;
  rows: CampaignReportRow[];
}): DailyAdMetricInput {
  const totals = input.rows.reduce((sum, row) => ({
    spend: sum.spend + row.spend,
    impressions: sum.impressions + row.impressions,
    clicks: sum.clicks + row.clicks,
    conversions: sum.conversions + (row.conversions || 0),
    revenue: sum.revenue + (row.revenue || 0),
    follows: sum.follows + (row.instagramFollows || 0),
    profileVisits: sum.profileVisits + (row.instagramProfileVisits || 0),
  }), {
    spend: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    revenue: 0,
    follows: 0,
    profileVisits: 0,
  });

  return {
    userId: input.account.userId,
    workspaceId: input.account.workspaceId,
    platform: input.platform,
    connectionId: input.account.platformConnection.id,
    adAccountId: buildAdAccountScopeId(input.account),
    externalAccountId: input.account.externalAccountId,
    entityType: 'account',
    entityId: HISTORY_ACCOUNT_TOTAL_ENTITY_ID,
    entityName: input.account.name,
    date: input.date,
    timezone: input.account.timezone,
    currency: input.account.currency,
    status: input.rows.length > 0 ? 'ACTIVE' : 'UNKNOWN',
    spend: totals.spend,
    impressions: totals.impressions,
    clicks: totals.clicks,
    conversions: totals.conversions,
    conversionValue: totals.revenue,
    revenue: totals.revenue,
    follows: totals.follows,
    profileVisits: totals.profileVisits,
    rawMetrics: buildRawMetrics({
      account: input.account,
      source: 'campaign_timeline',
      extra: { rowCount: input.rows.length },
    }),
  };
}

function campaignRowToDailyMetric(input: {
  account: HistoryAdAccount;
  platform: AdPlatform;
  date: string;
  row: CampaignReportRow;
}): DailyAdMetricInput {
  const adDimensions = resolveAdDimensions(input.row);
  return {
    userId: input.account.userId,
    workspaceId: input.account.workspaceId,
    platform: input.platform,
    connectionId: input.account.platformConnection.id,
    adAccountId: buildAdAccountScopeId(input.account),
    externalAccountId: input.account.externalAccountId,
    entityType: 'campaign',
    entityId: input.row.campaignId,
    entityName: input.row.campaignName,
    date: input.date,
    timezone: input.account.timezone,
    currency: input.account.currency,
    status: input.row.status || 'UNKNOWN',
    objective: input.row.objective ?? null,
    campaignType: adDimensions.campaignType,
    bidStrategy: adDimensions.bidStrategy,
    budgetAmount: adDimensions.budgetAmount,
    budgetType: adDimensions.budgetType,
    optimizationGoal: adDimensions.optimizationGoal,
    attributionWindow: adDimensions.attributionWindow,
    landingPageUrl: adDimensions.landingPageUrl,
    finalUrl: adDimensions.finalUrl,
    utmSource: adDimensions.utmSource,
    utmMedium: adDimensions.utmMedium,
    utmCampaign: adDimensions.utmCampaign,
    utmContent: adDimensions.utmContent,
    utmTerm: adDimensions.utmTerm,
    spend: input.row.spend,
    impressions: input.row.impressions,
    clicks: input.row.clicks,
    conversions: input.row.conversions,
    conversionValue: input.row.revenue,
    revenue: input.row.revenue,
    follows: input.row.instagramFollows,
    profileVisits: input.row.instagramProfileVisits,
    rawMetrics: buildRawMetrics({
      account: input.account,
      source: 'campaign_timeline',
      row: input.row.rawPayload || null,
    }),
    rawEntity: {
      campaignId: input.row.campaignId,
      campaignName: input.row.campaignName,
      status: input.row.status || null,
      objective: input.row.objective || null,
      campaignType: input.row.campaignType || null,
      optimizationGoal: input.row.optimizationGoal || null,
      bidStrategy: input.row.bidStrategy || null,
      budgetAmount: adDimensions.budgetAmount,
      budgetType: adDimensions.budgetType,
      dailyBudgetMinor: input.row.dailyBudgetMinor || null,
      lifetimeBudgetMinor: input.row.lifetimeBudgetMinor || null,
      attributionWindow: input.row.attributionWindow || null,
      landingPageUrl: input.row.landingPageUrl || null,
      finalUrl: input.row.finalUrl || null,
      utmSource: adDimensions.utmSource,
      utmMedium: adDimensions.utmMedium,
      utmCampaign: adDimensions.utmCampaign,
      utmContent: adDimensions.utmContent,
      utmTerm: adDimensions.utmTerm,
      startDate: input.row.startDate || null,
      endDate: input.row.endDate || null,
    },
  };
}

function normalizePerformanceEntityType(row: PerformanceMetricRow): DailyAdMetricInput['entityType'] {
  const entityType = row.entityType?.trim().toLowerCase();
  if (entityType === 'adset' || entityType === 'ad_set' || entityType === 'meta_ad_set') {
    return 'adset';
  }

  if (entityType === 'ad_group' || entityType === 'adgroup' || entityType?.endsWith('_ad_group')) {
    return 'ad_group';
  }

  if (entityType === 'meta_ad') return 'ad';
  if (entityType === 'linkedin_creative') return 'creative';

  if (entityType === 'ad' || entityType === 'keyword' || entityType === 'creative') {
    return entityType;
  }

  return row.entityLevel === 'subcampaign' ? 'adset' : 'campaign';
}

function shouldPersistPerformanceRow(row: PerformanceMetricRow) {
  return normalizePerformanceEntityType(row) !== 'campaign';
}

function performanceRowToDailyMetric(input: {
  account: HistoryAdAccount;
  platform: AdPlatform;
  date: string;
  row: PerformanceMetricRow;
}): DailyAdMetricInput {
  const entityType = normalizePerformanceEntityType(input.row);
  const adDimensions = resolveAdDimensions(input.row);
  return {
    userId: input.account.userId,
    workspaceId: input.account.workspaceId,
    platform: input.platform,
    connectionId: input.account.platformConnection.id,
    adAccountId: buildAdAccountScopeId(input.account),
    externalAccountId: input.account.externalAccountId,
    entityType,
    entityId: input.row.entityId,
    entityName: input.row.entityName,
    parentEntityId: input.row.campaignId,
    parentEntityType: 'campaign',
    date: input.date,
    timezone: input.account.timezone,
    currency: input.account.currency,
    status: input.row.status || 'UNKNOWN',
    objective: input.row.objective ?? null,
    campaignType: adDimensions.campaignType,
    bidStrategy: adDimensions.bidStrategy,
    budgetAmount: adDimensions.budgetAmount,
    budgetType: adDimensions.budgetType,
    optimizationGoal: adDimensions.optimizationGoal,
    attributionWindow: adDimensions.attributionWindow,
    landingPageUrl: adDimensions.landingPageUrl,
    finalUrl: adDimensions.finalUrl,
    utmSource: adDimensions.utmSource,
    utmMedium: adDimensions.utmMedium,
    utmCampaign: adDimensions.utmCampaign,
    utmContent: adDimensions.utmContent,
    utmTerm: adDimensions.utmTerm,
    spend: input.row.spend,
    impressions: input.row.impressions,
    clicks: input.row.clicks,
    conversions: input.row.conversions,
    conversionValue: input.row.revenue,
    revenue: input.row.revenue,
    follows: input.row.instagramFollows,
    profileVisits: input.row.instagramProfileVisits,
    rawMetrics: buildRawMetrics({
      account: input.account,
      source: 'performance_timeline',
      extra: {
        entityLevel: input.row.entityLevel,
        entityType: input.row.entityType || null,
        dataQualityFlags: input.row.dataQualityFlags || [],
      },
    }),
    rawEntity: {
      entityId: input.row.entityId,
      entityName: input.row.entityName,
      entityType: input.row.entityType || null,
      adSetId: input.row.adSetId || null,
      adSetName: input.row.adSetName || null,
      campaignId: input.row.campaignId,
      campaignName: input.row.campaignName,
      objective: input.row.objective || null,
      campaignType: input.row.campaignType || null,
      optimizationGoal: input.row.optimizationGoal || null,
      bidStrategy: input.row.bidStrategy || null,
      budgetAmount: adDimensions.budgetAmount,
      budgetType: adDimensions.budgetType,
      dailyBudgetMinor: input.row.dailyBudgetMinor || null,
      lifetimeBudgetMinor: input.row.lifetimeBudgetMinor || null,
      attributionWindow: input.row.attributionWindow || null,
      landingPageUrl: input.row.landingPageUrl || null,
      finalUrl: input.row.finalUrl || null,
      utmSource: adDimensions.utmSource,
      utmMedium: adDimensions.utmMedium,
      utmCampaign: adDimensions.utmCampaign,
      utmContent: adDimensions.utmContent,
      utmTerm: adDimensions.utmTerm,
    },
  };
}

function conversionBreakdownRowToDailyMetric(input: {
  account: HistoryAdAccount;
  platform: AdPlatform;
  date: string;
  row: ConversionBreakdownRow;
}): DailyAdConversionMetricInput {
  const entityType = normalizeConversionEntityType(input.row);
  const metadata = readMetadata(input.row.metadata);
  const entityId = entityType === 'campaign'
    ? input.row.campaignId
    : input.row.entityId || (entityType === 'adset' ? input.row.adSetId : null) || input.row.campaignId;
  const entityName = entityType === 'campaign'
    ? input.row.campaignName
    : input.row.entityName || (entityType === 'adset' ? input.row.adSetName : null) || input.row.campaignName;

  return {
    userId: input.account.userId,
    workspaceId: input.account.workspaceId,
    platform: input.platform,
    connectionId: input.account.platformConnection.id,
    adAccountId: buildAdAccountScopeId(input.account),
    externalAccountId: input.account.externalAccountId,
    entityType,
    entityId,
    entityName,
    parentEntityId: entityType === 'campaign' ? null : input.row.campaignId,
    parentEntityType: entityType === 'campaign' ? null : 'campaign',
    date: input.date,
    timezone: input.account.timezone,
    currency: input.account.currency,
    conversionEventName: input.row.conversionKey,
    conversionEventLabel: input.row.conversionLabel,
    conversionSourceLabel: input.row.sourceLabel,
    attributionWindow: readAttributionWindow(metadata),
    conversions: input.row.count,
    conversionValue: input.row.value,
    attributedCostPerConversion: input.row.attributedCostPerConversion ?? null,
    conversionQualityTier: input.row.conversionQualityTier ?? null,
    conversionStrength: input.row.conversionStrength ?? null,
    availability: input.row.availability,
    rawMetrics: {
      source: 'provider_conversion_breakdown',
      dataQualityFlags: input.row.dataQualityFlags || [],
      metadata,
    },
    rawPayload: input.row as unknown as Record<string, unknown>,
  };
}

/** A connection can limit the import to the chosen accounts, see `PlatformConnection.importsSelectedOnly`. */
const importedAccounts = { OR: [{ isSelected: true }, { platformConnection: { importsSelectedOnly: false } }] };

export class AdDailySyncService {
  constructor(
    private readonly prismaClient: typeof prisma = prisma,
    private readonly coverage = new AdHistoryCoverage(prismaClient),
    private readonly resolveProvider = getAdsProvider,
    private readonly refreshConnection = refreshIfNeeded,
  ) {}

  getInitialBackfillDays() {
    return resolvePositiveDays(process.env.ADPULSE_HISTORY_INITIAL_BACKFILL_DAYS, DEFAULT_HISTORY_INITIAL_BACKFILL_DAYS);
  }

  getRollingRefreshDays() {
    return resolvePositiveDays(process.env.ADPULSE_HISTORY_ROLLING_REFRESH_DAYS, DEFAULT_HISTORY_ROLLING_REFRESH_DAYS);
  }

  shouldIncludeToday() {
    return isTruthyEnv(process.env.ADPULSE_HISTORY_INCLUDE_TODAY);
  }

  private async loadEnabledConnectedAccounts(onlyIds?: readonly string[]): Promise<HistoryAdAccount[]> {
    return this.prismaClient.adAccount.findMany({
      where: {
        ...(onlyIds ? { id: { in: [...onlyIds] } } : {}),
        status: 'ACTIVE',
        ...importedAccounts,
        platformConnection: {
          platform: { in: supportedAdPlatformDbValues },
          status: 'CONNECTED',
        },
      },
      include: { platformConnection: true },
      orderBy: [{ workspaceId: 'asc' }, { updatedAt: 'asc' }],
    });
  }

  private async loadEnabledConnectedAccountsForConnection(connectionId: string): Promise<HistoryAdAccount[]> {
    return this.prismaClient.adAccount.findMany({
      where: {
        platformConnectionId: connectionId,
        status: 'ACTIVE',
        ...importedAccounts,
        platformConnection: {
          platform: { in: supportedAdPlatformDbValues },
          status: 'CONNECTED',
        },
      },
      include: { platformConnection: true },
      orderBy: [{ workspaceId: 'asc' }, { updatedAt: 'asc' }],
    });
  }

  private async syncAccountDay(account: HistoryAdAccount, context: Awaited<ReturnType<typeof refreshIfNeeded>>, date: string, signal?: AbortSignal) {
    const provider = this.resolveProvider(context.platform);
    const providerAccount = buildProviderAccount(account);
    const platform = account.platformConnection.platform;
    const range: DateRange = { start: date, end: date };
    const attemptedAt = new Date();
    let postponeAccount = false;

    async function readFamily<T>(stage: 'campaign' | 'performance' | 'conversion', request: () => Promise<T>) {
      try {
        return signal ? await awaitProviderRequest(signal, request) : await request();
      } catch (error) {
        signal?.throwIfAborted();
        if (isProviderReconnectError(error)) throw error;
        const status = getProviderErrorStatus(error);
        postponeAccount ||= status === 408 || status === 429 || (status !== null && status >= 500)
          || (error instanceof Error && ['TimeoutError', 'ProviderConfigurationError'].includes(error.name));
        const isPartial = error instanceof PartialProviderResponseError;
        logger.warn('ad_daily_history_family_unavailable', {
          platform: context.platform, stage, outcome: isPartial ? 'incomplete' : 'failed', error,
        });
        return { status: isPartial ? 'PARTIAL' as const : 'FAILED' as const };
      }
    }

    const campaign = await readFamily('campaign', async () => {
      const points = await fetchCampaignTimelinePoints(provider, context, providerAccount, range);
      if (points.length !== 1 || points[0]?.date !== date || !Array.isArray(points[0].rows)) {
        throw new Error('Provider did not verify the requested campaign day');
      }
      const rows = points[0].rows;
      if (rows.some((row) => !row.campaignId?.trim() || ![row.spend, row.impressions, row.clicks].every(Number.isFinite))) {
        throw new Error('Provider returned an invalid campaign row');
      }
      const result = [
        toAccountRow({ account, platform, date, rows }),
        ...rows.map((row) => campaignRowToDailyMetric({ account, platform, date, row })),
      ];
      return { status: rows.length ? 'COMPLETE' as const : 'EMPTY' as const, rows: result };
    });

    if (campaign.status === 'FAILED' || campaign.status === 'PARTIAL') {
      return {
        attemptedAt, postponeAccount, campaign,
        performance: { status: 'FAILED' as const }, conversion: { status: 'FAILED' as const },
      };
    }

    const performance = await readFamily('performance', async () => {
      const points = await fetchPerformanceTimelinePoints(provider, context, providerAccount, range);
      if (points.length !== 1 || points[0]?.date !== date || !Array.isArray(points[0].rows)) {
        throw new Error('Provider did not verify the requested performance day');
      }
      if (points[0].rows.some((row) => !row.entityId?.trim() || ![row.spend, row.impressions, row.clicks].every(Number.isFinite))) {
        throw new Error('Provider returned an invalid performance row');
      }
      if (points[0].rows.some((row) => row.dataQualityFlags?.includes('incomplete_retrieval'))) {
        return { status: 'PARTIAL' as const };
      }
      return completeDay(points[0].rows.filter(shouldPersistPerformanceRow)
        .map((row) => performanceRowToDailyMetric({ account, platform, date, row })));
    });

    const conversion = await readFamily('conversion', async () => {
      if (!provider.fetchConversionBreakdown) return { status: 'UNSUPPORTED' as const };
      const result = await provider.fetchConversionBreakdown(context, providerAccount, range);
      if ((result.completeness ?? (result.availability === 'available' ? 'complete' : 'partial')) !== 'complete') {
        return { status: 'PARTIAL' as const };
      }
      if (!Array.isArray(result.rows) || result.rows.some((row) =>
        !row.campaignId?.trim() || !row.conversionKey?.trim() || !Number.isFinite(row.count) ||
        (row.value !== null && !Number.isFinite(row.value)))) {
        throw new Error('Provider returned an invalid conversion breakdown');
      }
      return completeDay(result.rows.map((row) => conversionBreakdownRowToDailyMetric({ account, platform, date, row })));
    });

    return { attemptedAt, postponeAccount, campaign, performance, conversion };
  }

  private async syncRecentAccounts(accounts: HistoryAdAccount[], signal?: AbortSignal, onIncomplete?: CollectionRunOptions['onIncomplete']) {
    signal ??= getProviderSignal();
    const processedAccountIds: string[] = [];
    const incompleteAccountIds: string[] = [];
    let rowsUpserted = 0;
    let checkpointAgeMs: number | undefined;
    const reportIncomplete = (accountId: string, error?: unknown) => {
      incompleteAccountIds.push(accountId);
      onIncomplete?.(accountId, error);
    };

    // A provider that is off is not a failure to retry. Its stored history stays until its retention rule applies.
    const offAccounts = isLinkedInAdsEnabled() ? [] : accounts.filter(({ platformConnection }) => (
      platformConnection.platform === 'LINKEDIN' && !isSyntheticConnection(platformConnection)));
    if (offAccounts.length) logger.info('ad_daily_history_provider_off', { platform: 'linkedin', stage: 'ads', outcome: 'skipped' });
    const syncedAccounts = accounts.filter((account) => !offAccounts.includes(account));
    await mapWithConcurrency(syncedAccounts, resolvePositiveDays(process.env.ADPULSE_HISTORY_SYNC_CONCURRENCY, DEFAULT_HISTORY_SYNC_CONCURRENCY), async (account) => {
      const accountStartedAt = Date.now();

      const platform = account.platformConnection.platform;
      const workspace = { id: account.workspaceId, ownerUserId: account.userId };
      if (!(await hasActiveWorkspaceSubscription(workspace, {
        ...workspaceSubscriptionMaintenanceOptions, purpose: 'import', provider: platformDbToSlug[platform],
      }))) {
        return;
      }

      const scope = {
        userId: account.userId,
        workspaceId: account.workspaceId,
        source: platformDbToSlug[platform],
        platform,
        connectionId: account.platformConnection.id,
        accountId: account.id,
        externalAccountId: buildAdAccountScopeId(account),
      };

      const accountDeadline = AbortSignal.timeout(120_000);
      const accountSignal = signal ? AbortSignal.any([signal, accountDeadline]) : accountDeadline;
      let revision = account.platformConnection.credentialRevision;
      try {
        const dates = await this.coverage.daysToSync(scope, {
          initialDays: this.getInitialBackfillDays(),
          rollingDays: Math.min(this.getRollingRefreshDays(), 30),
          includeToday: this.shouldIncludeToday(),
          timezone: account.timezone,
        }, accountSignal);
        const context = await withProviderSignal(accountSignal, () =>
          awaitProviderRequest(accountSignal, () => this.refreshConnection(account.platformConnection)));
        revision = context.credentialRevision;
        let complete = true;
        const target = dates.at(-1);
        const isSynthetic = isSyntheticConnection(account.platformConnection);
        for (const date of dates) {
          accountSignal.throwIfAborted();
          const result = await withProviderSignal(accountSignal, () => withProviderWorkspace(account.workspaceId, () =>
            this.syncAccountDay(account, context, date, accountSignal)));
          accountSignal.throwIfAborted();
          const written = await this.coverage.persistDay(scope, date, {
            ...result, credentialRevision: revision, ...(isSynthetic ? {} : { completesThrough: target }),
          }, accountSignal);
          rowsUpserted += written.upserted;
          complete &&= written.complete;
          logger.info('ad_daily_history_day_synced', {
            platform: scope.source,
            stage: 'ads',
            complete: written.complete,
            durationMs: Date.now() - result.attemptedAt.getTime(),
            campaign: result.campaign.status,
            performance: result.performance.status,
            conversion: result.conversion.status,
          });
          if (result.postponeAccount) break;
        }
        const verifiedThrough = await this.coverage.verifiedThrough(scope);
        if (target) {
          const lagMs = verifiedThrough ? Date.parse(target) - Date.parse(verifiedThrough) : undefined;
          if (lagMs !== undefined) checkpointAgeMs = Math.max(checkpointAgeMs ?? 0, lagMs);
          // One run reads a limited number of days. Until the checkpoint reaches the last one, more remain to collect.
          complete &&= verifiedThrough !== null && verifiedThrough >= target;
        }
        if (complete) {
          processedAccountIds.push(account.id);
          if (!isSynthetic) await reportProviderSyncCompleted(workspace, scope.source);
        } else reportIncomplete(account.id);
        logger[complete ? 'info' : 'warn']('ad_daily_history_account_finished', {
          platform: scope.source,
          stage: 'ads',
          outcome: complete ? 'complete' : 'incomplete',
          syncedDays: dates.length,
          lagDays: target && verifiedThrough ? Math.max(0, (Date.parse(target) - Date.parse(verifiedThrough)) / 86_400_000) : undefined,
          durationMs: Date.now() - accountStartedAt,
        });
      } catch (error) {
        signal?.throwIfAborted();
        if (isProviderReconnectError(error)) {
          // Only the owner can restore access, so the account waits for a new connection and not for a retry.
          await markPlatformReconnectRequired(account.platformConnection.id, revision, this.prismaClient);
          incompleteAccountIds.push(account.id);
        } else {
          reportIncomplete(account.id, error);
        }
        logger.warn('ad_daily_history_account_sync_failed', {
          platform: scope.source, stage: 'ads', outcome: 'failed', durationMs: Date.now() - accountStartedAt, error,
        });
      }
    }, signal);
    signal?.throwIfAborted();

    return { processedAccountIds, incompleteAccountIds, rowsUpserted, rowsSkipped: 0, checkpointAgeMs };
  }

  async syncRecentForConnection(connectionId: string, signal?: AbortSignal) {
    logger.info('ad_daily_history_connection_sync_started', { connectionId });
    signal?.throwIfAborted();
    const accounts = await this.loadEnabledConnectedAccountsForConnection(connectionId);
    const result = await this.syncRecentAccounts(accounts, signal);
    logger.info('ad_daily_history_connection_sync_completed', {
      connectionId,
      processedAccountIds: result.processedAccountIds,
      processedCount: result.processedAccountIds.length,
      rowsUpserted: result.rowsUpserted,
      rowsSkipped: result.rowsSkipped,
    });

    return result;
  }

  async syncRecentForAll(signal?: AbortSignal, { onlyIds, onIncomplete }: CollectionRunOptions = {}) {
    logger.info('ad_daily_history_sync_started');
    signal?.throwIfAborted();
    const accounts = await this.loadEnabledConnectedAccounts(onlyIds);
    const result = await this.syncRecentAccounts(accounts, signal, onIncomplete);
    logger.info('ad_daily_history_sync_completed', {
      stage: 'ads',
      outcome: result.incompleteAccountIds.length ? 'incomplete' : 'complete',
      incompleteCount: result.incompleteAccountIds.length,
      checkpointAgeMs: result.checkpointAgeMs,
      processedCount: result.processedAccountIds.length,
      rowsUpserted: result.rowsUpserted,
      rowsSkipped: result.rowsSkipped,
    });

    return result;
  }
}

export const adDailySyncService = new AdDailySyncService();
