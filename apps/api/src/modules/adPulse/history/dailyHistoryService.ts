import { MoneyDecimal, readMoney } from '../money/paymentMoney';
import { Prisma, type AdPlatform, type AdPulseDailyAdEntityType, type AdPulseDailySyncSourceType, type SocialAudienceProvider } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { commitWithLease } from '../../../lib/schedulerLock';
import { platformSlugToDb, type AdPlatformSlug } from '../types';
import { socialAudienceProviderSlugToDb, type AudienceProviderSlug } from '../socialAudienceTypes';

export const HISTORY_ACCOUNT_SCOPE_ID = '__account__';
export const HISTORY_NONE_SCOPE_ID = '__none__';
export const HISTORY_ACCOUNT_TOTAL_ENTITY_ID = '__account_total__';
export const HISTORY_UNKNOWN_ENTITY_ID = '__unknown__';
export const HISTORY_DEFAULT_ATTRIBUTION_WINDOW = '__default__';

type AdMetricEntityTypeInput = 'account' | 'campaign' | 'adset' | 'ad_group' | 'ad' | 'keyword' | 'creative' | 'unknown' | AdPulseDailyAdEntityType;

export type DailyAdMetricInput = {
  userId: string;
  workspaceId: string;
  platform: AdPlatformSlug | AdPlatform;
  connectionId?: string | null;
  adAccountId: string;
  externalAccountId: string;
  entityType: AdMetricEntityTypeInput;
  entityId?: string | null;
  entityName?: string | null;
  parentEntityId?: string | null;
  parentEntityType?: AdMetricEntityTypeInput | null;
  date: string | Date;
  timezone?: string | null;
  currency?: string | null;
  status?: string | null;
  objective?: string | null;
  campaignType?: string | null;
  bidStrategy?: string | null;
  budgetAmount?: number | null;
  budgetType?: string | null;
  optimizationGoal?: string | null;
  attributionWindow?: string | null;
  landingPageUrl?: string | null;
  finalUrl?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  spend?: number | null;
  impressions?: number | null;
  clicks?: number | null;
  conversions?: number | null;
  conversionValue?: number | null;
  revenue?: number | null;
  frequency?: number | null;
  reach?: number | null;
  videoViews?: number | null;
  leads?: number | null;
  addToCart?: number | null;
  purchases?: number | null;
  landingPageViews?: number | null;
  profileVisits?: number | null;
  follows?: number | null;
  rawMetrics?: Record<string, unknown> | null;
  rawEntity?: Record<string, unknown> | null;
  providerUpdatedAt?: Date | string | null;
};

export type DailyAdConversionMetricInput = {
  userId: string;
  workspaceId: string;
  platform: AdPlatformSlug | AdPlatform;
  connectionId?: string | null;
  adAccountId: string;
  externalAccountId: string;
  entityType: AdMetricEntityTypeInput;
  entityId?: string | null;
  entityName?: string | null;
  parentEntityId?: string | null;
  parentEntityType?: AdMetricEntityTypeInput | null;
  date: string | Date;
  timezone?: string | null;
  currency?: string | null;
  conversionEventName: string;
  conversionEventLabel?: string | null;
  conversionSourceLabel?: string | null;
  attributionWindow?: string | null;
  conversions?: number | null;
  conversionValue?: number | null;
  attributedCostPerConversion?: number | null;
  conversionQualityTier?: string | null;
  conversionStrength?: string | null;
  availability?: string | null;
  rawMetrics?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
};

export type DailyAudienceMetricInput = {
  userId: string;
  workspaceId: string;
  provider: AudienceProviderSlug | SocialAudienceProvider;
  connectionId: string;
  audienceId: string;
  date: string | Date;
  timezone?: string | null;
  followers?: number | null;
  members?: number | null;
  subscribers?: number | null;
  netChange?: number | null;
  joins?: number | null;
  follows?: number | null;
  leaves?: number | null;
  unfollows?: number | null;
  impressions?: number | null;
  views?: number | null;
  profileViews?: number | null;
  reach?: number | null;
  engagements?: number | null;
  rawMetrics?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
};

export type DailyPaymentMetricInput = {
  userId: string;
  workspaceId: string;
  source: string;
  integrationId?: string | null;
  accountScopeId?: string | null;
  date: string | Date;
  timezone?: string | null;
  currency: string;
  grossRevenue?: Prisma.Decimal | number | null;
  netRevenue?: Prisma.Decimal | number | null;
  refunds?: Prisma.Decimal | number | null;
  fees?: Prisma.Decimal | number | null;
  chargebacks?: Prisma.Decimal | number | null;
  ordersCount?: number | null;
  paidOrdersCount?: number | null;
  refundedOrdersCount?: number | null;
  uniqueCustomers?: number | null;
  newCustomers?: number | null;
  rawMetrics?: Record<string, unknown> | null;
};

export type DailyAudienceHistoryRow = {
  userId: string;
  provider: SocialAudienceProvider;
  connectionId: string | null;
  audienceId: string;
  date: string;
  timezone: string | null;
  audienceCountEndOfDay: number | null;
  netNewAudience: number | null;
  joins: number | null;
  leaves: number | null;
  impressions: number | null;
  views: number | null;
  profileViews: number | null;
  reach: number | null;
  engagements: number | null;
  rawMetrics: unknown;
  rawPayload: unknown;
  sourceTable: 'SocialAudienceDailyMetric' | 'TelegramDailyAggregate';
};

export type DailyAudienceHistoryQuery = {
  userId: string;
  workspaceId: string;
  dateFrom: string | Date;
  dateTo: string | Date;
  providers?: Array<AudienceProviderSlug | SocialAudienceProvider | 'telegram_aggregate' | 'TELEGRAM_AGGREGATE'>;
  includeTelegramAggregates?: boolean;
};

export type DailySyncStateInput = {
  userId: string;
  workspaceId: string;
  sourceType: AdPulseDailySyncSourceType;
  source: string;
  connectionId?: string | null;
  accountId?: string | null;
};

function toJson(value: Record<string, unknown> | null | undefined) {
  return value && Object.keys(value).length > 0 ? value as Prisma.InputJsonValue : Prisma.JsonNull;
}

function normalizeText(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized || null;
}

function normalizeScopeValue(value: string | null | undefined, fallback: string) {
  return normalizeText(value) || fallback;
}

export function normalizeDailyHistoryDate(value: string | Date): Date {
  if (typeof value === 'string') {
    const datePart = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    return new Date(`${datePart || value}T00:00:00.000Z`);
  }

  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export function toDailyHistoryDateString(value: string | Date) {
  return normalizeDailyHistoryDate(value).toISOString().slice(0, 10);
}

function normalizeFiniteNumber(value: number | null | undefined, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeNullableFiniteNumber(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeOptionalInteger(value: number | null | undefined) {
  const normalized = normalizeNullableFiniteNumber(value);
  return normalized === null ? null : Math.round(normalized);
}

function safeRatio(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null;
}

export function calculateDailyAdDerivedMetrics(input: {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  revenue: number;
  conversionValue: number;
}) {
  const valueForRoas = input.revenue > 0 ? input.revenue : input.conversionValue;

  return {
    ctr: safeRatio(input.clicks, input.impressions),
    cpc: safeRatio(input.spend, input.clicks),
    cpm: input.impressions > 0 ? (input.spend / input.impressions) * 1000 : null,
    cpa: safeRatio(input.spend, input.conversions),
    roas: safeRatio(valueForRoas, input.spend),
  };
}

function normalizeAdPlatform(platform: AdPlatformSlug | AdPlatform): AdPlatform {
  if (platform in platformSlugToDb) {
    return platformSlugToDb[platform as AdPlatformSlug] as AdPlatform;
  }

  return platform as AdPlatform;
}

function normalizeAdEntityType(value: AdMetricEntityTypeInput | null | undefined): AdPulseDailyAdEntityType {
  const normalized = String(value || 'unknown').trim().toUpperCase().replace(/[-\s]+/g, '_');
  if (normalized === 'AD_SET') {
    return 'ADSET' as AdPulseDailyAdEntityType;
  }

  if (['ACCOUNT', 'CAMPAIGN', 'ADSET', 'AD_GROUP', 'AD', 'KEYWORD', 'CREATIVE', 'UNKNOWN'].includes(normalized)) {
    return normalized as AdPulseDailyAdEntityType;
  }

  return 'UNKNOWN' as AdPulseDailyAdEntityType;
}

function normalizeAudienceProvider(provider: AudienceProviderSlug | SocialAudienceProvider): SocialAudienceProvider {
  if (provider in socialAudienceProviderSlugToDb) {
    return socialAudienceProviderSlugToDb[provider as AudienceProviderSlug];
  }

  return provider as SocialAudienceProvider;
}

function normalizePaymentSource(source: string) {
  return source.trim().toLowerCase() || 'other';
}

function normalizeCurrency(value: string) {
  return value.trim().toUpperCase() || 'UNKNOWN';
}

function normalizeDateInput(value: string | Date | null | undefined) {
  if (!value) {
    return null;
  }

  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? null : date;
}

function shouldIncludeProviderFilter(
  providers: DailyAudienceHistoryQuery['providers'] | undefined,
  provider: SocialAudienceProvider,
) {
  if (!providers || providers.length === 0) {
    return true;
  }

  return providers.some((value) => {
    if (value === 'telegram_aggregate' || value === 'TELEGRAM_AGGREGATE') {
      return provider === 'TELEGRAM';
    }

    return normalizeAudienceProvider(value) === provider;
  });
}

function readTelegramDimensions(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const historyInsertBatchSize = 250;

export class DailyHistoryService {
  constructor(private readonly prismaClient: Prisma.TransactionClient = prisma) {}

  async upsertDailyAdMetrics(rows: DailyAdMetricInput[], replacement?: { signal?: AbortSignal }) {
    const inserts: Prisma.AdPulseDailyAdMetricCreateManyInput[] = [];
    let upserted = 0;
    let skipped = 0;

    for (const row of rows) {
      const adAccountId = normalizeText(row.adAccountId);
      const externalAccountId = normalizeText(row.externalAccountId);
      if (!row.userId || !row.workspaceId || !adAccountId || !externalAccountId) {
        skipped += 1;
        continue;
      }

      const entityType = normalizeAdEntityType(row.entityType);
      const entityId = normalizeScopeValue(
        row.entityId,
        entityType === 'ACCOUNT' ? HISTORY_ACCOUNT_TOTAL_ENTITY_ID : HISTORY_UNKNOWN_ENTITY_ID,
      );
      const spend = normalizeFiniteNumber(row.spend);
      const impressions = Math.max(0, Math.round(normalizeFiniteNumber(row.impressions)));
      const clicks = Math.max(0, Math.round(normalizeFiniteNumber(row.clicks)));
      const conversions = normalizeFiniteNumber(row.conversions);
      const revenue = normalizeFiniteNumber(row.revenue);
      const conversionValue = normalizeFiniteNumber(row.conversionValue, revenue);
      const derived = calculateDailyAdDerivedMetrics({ spend, impressions, clicks, conversions, revenue, conversionValue });
      const date = normalizeDailyHistoryDate(row.date);
      const syncedAt = new Date();
      const data = {
        userId: row.userId,
        workspaceId: row.workspaceId,
        platform: normalizeAdPlatform(row.platform),
        connectionId: normalizeText(row.connectionId),
        adAccountId,
        externalAccountId,
        entityType,
        entityId,
        entityName: normalizeText(row.entityName),
        parentEntityId: normalizeText(row.parentEntityId),
        parentEntityType: row.parentEntityType ? normalizeAdEntityType(row.parentEntityType) : null,
        date,
        timezone: normalizeText(row.timezone),
        currency: normalizeText(row.currency)?.toUpperCase() || null,
        status: normalizeText(row.status) || 'UNKNOWN',
        objective: normalizeText(row.objective),
        campaignType: normalizeText(row.campaignType),
        bidStrategy: normalizeText(row.bidStrategy),
        budgetAmount: normalizeNullableFiniteNumber(row.budgetAmount),
        budgetType: normalizeText(row.budgetType),
        optimizationGoal: normalizeText(row.optimizationGoal),
        attributionWindow: normalizeText(row.attributionWindow),
        landingPageUrl: normalizeText(row.landingPageUrl),
        finalUrl: normalizeText(row.finalUrl),
        utmSource: normalizeText(row.utmSource),
        utmMedium: normalizeText(row.utmMedium),
        utmCampaign: normalizeText(row.utmCampaign),
        utmContent: normalizeText(row.utmContent),
        utmTerm: normalizeText(row.utmTerm),
        spend,
        impressions,
        clicks,
        conversions,
        conversionValue,
        revenue,
        ctr: derived.ctr,
        cpc: derived.cpc,
        cpm: derived.cpm,
        cpa: derived.cpa,
        roas: derived.roas,
        frequency: normalizeNullableFiniteNumber(row.frequency),
        reach: normalizeOptionalInteger(row.reach),
        videoViews: normalizeOptionalInteger(row.videoViews),
        leads: normalizeNullableFiniteNumber(row.leads),
        addToCart: normalizeNullableFiniteNumber(row.addToCart),
        purchases: normalizeNullableFiniteNumber(row.purchases),
        landingPageViews: normalizeNullableFiniteNumber(row.landingPageViews),
        profileVisits: normalizeNullableFiniteNumber(row.profileVisits),
        follows: normalizeNullableFiniteNumber(row.follows),
        rawMetrics: toJson(row.rawMetrics),
        rawEntity: toJson(row.rawEntity),
        providerUpdatedAt: normalizeDateInput(row.providerUpdatedAt),
        syncedAt,
      };
      if (replacement) {
        inserts.push(data);
        continue;
      }

      const updateData = {
        ...data,
        status: normalizeText(row.status) ? data.status : undefined,
        objective: data.objective ?? undefined,
        campaignType: data.campaignType ?? undefined,
        bidStrategy: data.bidStrategy ?? undefined,
        budgetAmount: data.budgetAmount ?? undefined,
        budgetType: data.budgetType ?? undefined,
        optimizationGoal: data.optimizationGoal ?? undefined,
        attributionWindow: data.attributionWindow ?? undefined,
        landingPageUrl: data.landingPageUrl ?? undefined,
        finalUrl: data.finalUrl ?? undefined,
        utmSource: data.utmSource ?? undefined,
        utmMedium: data.utmMedium ?? undefined,
        utmCampaign: data.utmCampaign ?? undefined,
        utmContent: data.utmContent ?? undefined,
        utmTerm: data.utmTerm ?? undefined,
        rawEntity: row.rawEntity ? data.rawEntity : undefined,
        providerUpdatedAt: data.providerUpdatedAt ?? undefined,
      };

      await this.prismaClient.adPulseDailyAdMetric.upsert({
        where: {
          workspaceId_platform_adAccountId_entityType_entityId_date: {
            workspaceId: data.workspaceId,
            platform: data.platform,
            adAccountId: data.adAccountId,
            entityType: data.entityType,
            entityId: data.entityId,
            date: data.date,
          },
        },
        update: updateData,
        create: data,
      });
      upserted += 1;
    }

    for (let index = 0; index < inserts.length; index += historyInsertBatchSize) {
      replacement?.signal?.throwIfAborted();
      const result = await this.prismaClient.adPulseDailyAdMetric.createMany({
        data: inserts.slice(index, index + historyInsertBatchSize),
      });
      upserted += result.count;
    }
    return { upserted, skipped };
  }

  async upsertDailyConversionMetrics(rows: DailyAdConversionMetricInput[], replacement?: { signal?: AbortSignal }) {
    const inserts: Prisma.AdPulseDailyConversionMetricCreateManyInput[] = [];
    let upserted = 0;
    let skipped = 0;

    for (const row of rows) {
      const adAccountId = normalizeText(row.adAccountId);
      const externalAccountId = normalizeText(row.externalAccountId);
      const conversionEventName = normalizeText(row.conversionEventName);
      if (!row.userId || !row.workspaceId || !adAccountId || !externalAccountId || !conversionEventName) {
        skipped += 1;
        continue;
      }

      const entityType = normalizeAdEntityType(row.entityType);
      const entityId = normalizeScopeValue(
        row.entityId,
        entityType === 'ACCOUNT' ? HISTORY_ACCOUNT_TOTAL_ENTITY_ID : HISTORY_UNKNOWN_ENTITY_ID,
      );
      const data = {
        userId: row.userId,
        workspaceId: row.workspaceId,
        platform: normalizeAdPlatform(row.platform),
        connectionId: normalizeText(row.connectionId),
        adAccountId,
        externalAccountId,
        entityType,
        entityId,
        entityName: normalizeText(row.entityName),
        parentEntityId: normalizeText(row.parentEntityId),
        parentEntityType: row.parentEntityType ? normalizeAdEntityType(row.parentEntityType) : null,
        date: normalizeDailyHistoryDate(row.date),
        timezone: normalizeText(row.timezone),
        currency: normalizeText(row.currency)?.toUpperCase() || null,
        conversionEventName,
        conversionEventLabel: normalizeText(row.conversionEventLabel),
        conversionSourceLabel: normalizeText(row.conversionSourceLabel),
        attributionWindow: normalizeScopeValue(row.attributionWindow, HISTORY_DEFAULT_ATTRIBUTION_WINDOW),
        conversions: normalizeFiniteNumber(row.conversions),
        conversionValue: normalizeNullableFiniteNumber(row.conversionValue),
        attributedCostPerConversion: normalizeNullableFiniteNumber(row.attributedCostPerConversion),
        conversionQualityTier: normalizeText(row.conversionQualityTier),
        conversionStrength: normalizeText(row.conversionStrength),
        availability: normalizeText(row.availability),
        rawMetrics: toJson(row.rawMetrics),
        rawPayload: toJson(row.rawPayload || row.rawMetrics || null),
        syncedAt: new Date(),
      };

      if (replacement) {
        inserts.push(data);
        continue;
      }

      await this.prismaClient.adPulseDailyConversionMetric.upsert({
        where: {
          workspaceId_platform_adAccountId_entityType_entityId_date_conversionEventName_attributionWindow: {
            workspaceId: data.workspaceId,
            platform: data.platform,
            adAccountId: data.adAccountId,
            entityType: data.entityType,
            entityId: data.entityId,
            date: data.date,
            conversionEventName: data.conversionEventName,
            attributionWindow: data.attributionWindow,
          },
        },
        update: data,
        create: data,
      });
      upserted += 1;
    }

    for (let index = 0; index < inserts.length; index += historyInsertBatchSize) {
      replacement?.signal?.throwIfAborted();
      const result = await this.prismaClient.adPulseDailyConversionMetric.createMany({
        data: inserts.slice(index, index + historyInsertBatchSize),
      });
      upserted += result.count;
    }
    return { upserted, skipped };
  }

  async upsertDailyAudienceMetrics(rows: DailyAudienceMetricInput[]) {
    let upserted = 0;
    let skipped = 0;

    for (const row of rows) {
      const connectionId = normalizeText(row.connectionId);
      const audienceId = normalizeText(row.audienceId);
      if (!row.userId || !row.workspaceId || !connectionId || !audienceId) {
        skipped += 1;
        continue;
      }

      const provider = normalizeAudienceProvider(row.provider);
      const date = normalizeDailyHistoryDate(row.date);
      const totalAudience = normalizeOptionalInteger(row.followers ?? row.members ?? row.subscribers);
      const joins = normalizeOptionalInteger(row.joins ?? row.follows);
      const leaves = normalizeOptionalInteger(row.leaves ?? row.unfollows);
      const data = {
        socialAudienceConnectionId: connectionId,
        timezone: normalizeText(row.timezone),
        audienceCountEndOfDay: totalAudience,
        netNewAudience: normalizeOptionalInteger(row.netChange),
        joins,
        leaves,
        impressions: normalizeOptionalInteger(row.impressions),
        views: normalizeOptionalInteger(row.views),
        profileViews: normalizeOptionalInteger(row.profileViews),
        reach: normalizeOptionalInteger(row.reach),
        engagements: normalizeOptionalInteger(row.engagements),
        rawMetrics: toJson(row.rawMetrics),
        rawPayload: toJson(row.rawPayload || row.rawMetrics || null),
        syncedAt: new Date(),
      };

      await this.prismaClient.socialAudienceDailyMetric.upsert({
        where: {
          workspaceId_provider_externalAccountId_date: {
            workspaceId: row.workspaceId,
            provider,
            externalAccountId: audienceId,
            date,
          },
        },
        update: data,
        create: {
          userId: row.userId,
          workspaceId: row.workspaceId,
          provider,
          externalAccountId: audienceId,
          date,
          ...data,
        },
      });
      upserted += 1;
    }

    return { upserted, skipped };
  }

  async getDailyAudienceHistory(input: DailyAudienceHistoryQuery): Promise<DailyAudienceHistoryRow[]> {
    const dateFrom = normalizeDailyHistoryDate(input.dateFrom);
    const dateTo = normalizeDailyHistoryDate(input.dateTo);
    const includeSocialAudience = !input.providers
      || input.providers.length === 0
      || input.providers.some((provider) => provider !== 'telegram_aggregate' && provider !== 'TELEGRAM_AGGREGATE');
    const includeTelegramAggregates = input.includeTelegramAggregates !== false
      && shouldIncludeProviderFilter(input.providers, 'TELEGRAM' as SocialAudienceProvider);

    const [socialRows, telegramRows] = await Promise.all([
      includeSocialAudience
        ? this.prismaClient.socialAudienceDailyMetric.findMany({
            where: {
              userId: input.userId,
              workspaceId: input.workspaceId,
              date: { gte: dateFrom, lte: dateTo },
              ...(input.providers && input.providers.length > 0
                ? {
                    provider: {
                      in: Array.from(new Set(input.providers
                        .filter((provider) => provider !== 'telegram_aggregate' && provider !== 'TELEGRAM_AGGREGATE')
                        .map((provider) => normalizeAudienceProvider(provider)))),
                    },
                  }
                : {}),
            },
            orderBy: [{ date: 'asc' }, { provider: 'asc' }, { externalAccountId: 'asc' }],
          })
        : Promise.resolve([]),
      includeTelegramAggregates
        ? this.prismaClient.telegramDailyAggregate.findMany({
            where: {
              userId: input.userId,
              workspaceId: input.workspaceId,
              date: { gte: dateFrom, lte: dateTo },
              metricKey: { in: ['ACQUIRED_USERS', 'OBSERVED_JOINS', 'BOT_STARTS', 'MEMBER_COUNT_TOTAL', 'MEMBER_COUNT_DELTA'] },
            },
            orderBy: [{ date: 'asc' }, { dimensionKey: 'asc' }, { metricKey: 'asc' }],
          })
        : Promise.resolve([]),
    ]);

    const rows: DailyAudienceHistoryRow[] = socialRows.map((row) => ({
      userId: row.userId,
      provider: row.provider,
      connectionId: row.socialAudienceConnectionId,
      audienceId: row.externalAccountId,
      date: toDailyHistoryDateString(row.date),
      timezone: row.timezone,
      audienceCountEndOfDay: row.audienceCountEndOfDay,
      netNewAudience: row.netNewAudience,
      joins: row.joins,
      leaves: row.leaves,
      impressions: row.impressions,
      views: row.views,
      profileViews: row.profileViews,
      reach: row.reach,
      engagements: row.engagements,
      rawMetrics: row.rawMetrics,
      rawPayload: row.rawPayload,
      sourceTable: 'SocialAudienceDailyMetric',
    }));

    const telegramGroups = new Map<string, {
      userId: string;
      telegramIntegrationId: string;
      telegramChatConnectionId: string | null;
      date: Date;
      dimensionKey: string;
      dimensions: unknown;
      metrics: Record<string, number>;
    }>();

    for (const row of telegramRows) {
      const key = [row.userId, row.telegramIntegrationId, row.telegramChatConnectionId || '', row.date.toISOString(), row.dimensionKey].join('|');
      const existing = telegramGroups.get(key) || {
        userId: row.userId,
        telegramIntegrationId: row.telegramIntegrationId,
        telegramChatConnectionId: row.telegramChatConnectionId,
        date: row.date,
        dimensionKey: row.dimensionKey,
        dimensions: row.dimensions,
        metrics: {},
      };
      existing.metrics[row.metricKey] = row.metricValue;
      telegramGroups.set(key, existing);
    }

    for (const group of telegramGroups.values()) {
      const dimensions = readTelegramDimensions(group.dimensions);

      rows.push({
        userId: group.userId,
        provider: 'TELEGRAM' as SocialAudienceProvider,
        connectionId: group.telegramChatConnectionId || group.telegramIntegrationId,
        audienceId: group.telegramChatConnectionId
          || (typeof dimensions?.telegramChatId === 'string' ? dimensions.telegramChatId : null)
          || group.dimensionKey,
        date: toDailyHistoryDateString(group.date),
        timezone: null,
        audienceCountEndOfDay: group.metrics.MEMBER_COUNT_TOTAL ?? null,
        netNewAudience: group.metrics.MEMBER_COUNT_DELTA ?? null,
        joins: group.metrics.OBSERVED_JOINS ?? null,
        leaves: null,
        impressions: null,
        views: null,
        profileViews: null,
        reach: null,
        engagements: null,
        rawMetrics: {
          source: 'telegram_daily_aggregate',
          telegramIntegrationId: group.telegramIntegrationId,
          telegramChatConnectionId: group.telegramChatConnectionId,
          dimensionKey: group.dimensionKey,
          dimensions,
          metrics: group.metrics,
        },
        rawPayload: group.dimensions,
        sourceTable: 'TelegramDailyAggregate',
      });
    }

    return rows.sort((left, right) => left.date.localeCompare(right.date)
      || left.provider.localeCompare(right.provider)
      || left.audienceId.localeCompare(right.audienceId)
      || left.sourceTable.localeCompare(right.sourceTable));
  }

  async upsertDailyPaymentMetrics(rows: DailyPaymentMetricInput[]) {
    let upserted = 0;
    let skipped = 0;

    for (const row of rows) {
      if (!row.userId || !row.workspaceId || !row.currency) {
        skipped += 1;
        continue;
      }

      const grossRevenue = readMoney(row.grossRevenue) ?? new MoneyDecimal(0);
      const refunds = readMoney(row.refunds) ?? new MoneyDecimal(0);
      const netRevenue = readMoney(row.netRevenue) ?? grossRevenue.minus(refunds);
      const data = {
        userId: row.userId,
        workspaceId: row.workspaceId,
        source: normalizePaymentSource(row.source),
        integrationId: normalizeScopeValue(row.integrationId, HISTORY_NONE_SCOPE_ID),
        accountScopeId: normalizeScopeValue(row.accountScopeId, HISTORY_ACCOUNT_SCOPE_ID),
        date: normalizeDailyHistoryDate(row.date),
        timezone: normalizeText(row.timezone),
        currency: normalizeCurrency(row.currency),
        grossRevenue,
        netRevenue,
        refunds,
        fees: readMoney(row.fees),
        chargebacks: readMoney(row.chargebacks),
        ordersCount: Math.max(0, Math.round(normalizeFiniteNumber(row.ordersCount))),
        paidOrdersCount: Math.max(0, Math.round(normalizeFiniteNumber(row.paidOrdersCount))),
        refundedOrdersCount: Math.max(0, Math.round(normalizeFiniteNumber(row.refundedOrdersCount))),
        uniqueCustomers: normalizeOptionalInteger(row.uniqueCustomers),
        newCustomers: normalizeOptionalInteger(row.newCustomers),
        rawMetrics: toJson(row.rawMetrics),
        syncedAt: new Date(),
      };

      await commitWithLease(this.prismaClient, (tx) => tx.adPulseDailyPaymentMetric.upsert({
        where: {
          workspaceId_source_integrationId_accountScopeId_date_currency: {
            workspaceId: data.workspaceId,
            source: data.source,
            integrationId: data.integrationId,
            accountScopeId: data.accountScopeId,
            date: data.date,
            currency: data.currency,
          },
        },
        update: data,
        create: data,
      }));
      upserted += 1;
    }

    return { upserted, skipped };
  }

  async recordSyncSuccess(input: DailySyncStateInput & { lastSyncedDate?: string | Date | null }) {
    const now = new Date();
    return this.prismaClient.adPulseDailySyncState.upsert({
      where: {
        workspaceId_sourceType_source_connectionId_accountId: {
          workspaceId: input.workspaceId,
          sourceType: input.sourceType,
          source: normalizePaymentSource(input.source),
          connectionId: normalizeScopeValue(input.connectionId, HISTORY_NONE_SCOPE_ID),
          accountId: normalizeScopeValue(input.accountId, HISTORY_ACCOUNT_SCOPE_ID),
        },
      },
      update: {
        lastSyncedDate: input.lastSyncedDate ? normalizeDailyHistoryDate(input.lastSyncedDate) : undefined,
        lastSuccessfulSyncAt: now,
        lastError: null,
        lastErrorAt: null,
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        sourceType: input.sourceType,
        source: normalizePaymentSource(input.source),
        connectionId: normalizeScopeValue(input.connectionId, HISTORY_NONE_SCOPE_ID),
        accountId: normalizeScopeValue(input.accountId, HISTORY_ACCOUNT_SCOPE_ID),
        lastSyncedDate: input.lastSyncedDate ? normalizeDailyHistoryDate(input.lastSyncedDate) : null,
        lastSuccessfulSyncAt: now,
      },
    });
  }

  async recordSyncFailure(input: DailySyncStateInput & { error: unknown }) {
    const now = new Date();
    const message = 'Provider history synchronization failed';
    return this.prismaClient.adPulseDailySyncState.upsert({
      where: {
        workspaceId_sourceType_source_connectionId_accountId: {
          workspaceId: input.workspaceId,
          sourceType: input.sourceType,
          source: normalizePaymentSource(input.source),
          connectionId: normalizeScopeValue(input.connectionId, HISTORY_NONE_SCOPE_ID),
          accountId: normalizeScopeValue(input.accountId, HISTORY_ACCOUNT_SCOPE_ID),
        },
      },
      update: {
        lastError: message.slice(0, 2000),
        lastErrorAt: now,
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        sourceType: input.sourceType,
        source: normalizePaymentSource(input.source),
        connectionId: normalizeScopeValue(input.connectionId, HISTORY_NONE_SCOPE_ID),
        accountId: normalizeScopeValue(input.accountId, HISTORY_ACCOUNT_SCOPE_ID),
        lastError: message.slice(0, 2000),
        lastErrorAt: now,
      },
    });
  }
}
