import { type AttributionApp, type AttributionProviderAccount, Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../../middleware/errorHandler';
import { secureStringEqual } from '../../../utils/secureCompare';
import { FxRateService, buildFxRateLookupKey, type FxRateResolution } from '../money/fxRateService';
import { buildMissingFxRateWarnings, buildProvisionalFxRateWarnings, mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import type { ReportDataWarning } from '../types';
import { resolveReportRanges } from '../reportContract/reportRanges';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { resolveTenantWorkspaceScope, type AdPulseTenantScope } from '../workspace/workspaceTenant';
import { AttributionInsightsService } from './attributionInsightsService';
import {
  AttributionEventMetricInput,
  AttributionMatchingService,
} from './attributionMatchingService';
import {
  getAttributionProvider,
  isAttributionProviderReconnectError,
  parseAttributionProvider,
} from './providers';
import {
  ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER,
  AttributionConnectionsOverviewResponse,
  AttributionProviderSlug,
  AttributionSyncInput,
  AttributionSyncResponse,
  MobileAttributionCohortRow,
  MobileAttributionCohortsResponse,
  MobileAttributionReportResponse,
  StoredAttributionApp,
  StoredAttributionProviderAccount,
  attributionAppPlatformToDb,
  attributionAttributionTypeToDb,
  attributionEventTypeToDb,
  attributionProviderDbToSlug,
  attributionProviderSlugToDb,
  attributionProviderSlugs,
  getAttributionProviderLabel,
} from './types';

type ReportFilters = {
  startDate?: string;
  endDate?: string;
  providers?: AttributionProviderSlug[];
  appIds?: string[];
  mediaSources?: string[];
  campaignIds?: string[];
  maxRetentionDay?: number;
};

type PersistedEventRecord = {
  provider: AttributionProviderSlug;
  occurredAt: Date;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  eventType: 'install' | 'session' | 'purchase' | 'subscribe' | 'custom';
  revenue: number;
  identityKey: string | null;
};


function toUtcDate(value: string, endOfDay = false) {
  return new Date(`${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
}

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function normalizeText(value: unknown, maxLength = 255): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

function normalizeCurrency(value: unknown): string | null {
  const normalized = normalizeText(value, 10);
  return normalized ? normalized.toUpperCase() : null;
}

function normalizeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toJsonValue(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === null || value === undefined) {
    return Prisma.JsonNull;
  }

  return value as Prisma.InputJsonValue;
}

function readMetadata(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function buildTouchpointFingerprint(input: {
  appId: string;
  userProviderId: string | null;
  customerUserId: string | null;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  attributionType: string;
  externalLinkId: string | null;
}) {
  return JSON.stringify({
    appId: input.appId,
    userProviderId: input.userProviderId,
    customerUserId: input.customerUserId,
    mediaSource: input.mediaSource,
    campaignId: input.campaignId,
    campaignName: input.campaignName,
    adsetId: input.adsetId,
    attributionType: input.attributionType,
    externalLinkId: input.externalLinkId,
  });
}

function resolveIdentityKey(event: { customerUserId: string | null; userProviderId: string | null }) {
  return event.customerUserId || event.userProviderId || null;
}

function coerceStoredProviderAccount(record: AttributionProviderAccount): StoredAttributionProviderAccount {
  const provider = attributionProviderDbToSlug[record.provider as keyof typeof attributionProviderDbToSlug];

  return {
    id: record.id,
    userId: record.userId,
    workspaceId: record.workspaceId,
    provider,
    status: record.status,
    externalAccountId: record.externalAccountId || null,
    accountName: record.accountName || null,
    apiToken: tokenEncryptionService.decrypt(record.encryptedApiToken),
    webhookSecret: tokenEncryptionService.decrypt(record.encryptedWebhookSecret),
    metadata: readMetadata(record.metadata),
  };
}

function coerceStoredApp(record: AttributionApp, provider: AttributionProviderSlug): StoredAttributionApp {
  const appPlatform = record.appPlatform === 'IOS'
    ? 'ios'
    : record.appPlatform === 'ANDROID'
      ? 'android'
      : 'other';

  return {
    id: record.id,
    userId: record.userId,
    workspaceId: record.workspaceId || null,
    providerAccountId: record.attributionProviderAccountId,
    provider,
    externalAppId: record.externalAppId,
    name: record.name,
    appPlatform,
    bundleId: record.bundleId || null,
    appStoreId: record.appStoreId || null,
    timezone: record.timezone || null,
    currency: record.currency || null,
    isSelected: Boolean(record.isSelected),
    metadata: readMetadata(record.metadata),
  };
}

function buildWebhookUrl(provider: AttributionProviderSlug, accountId: string, hasSecret: boolean) {
  const baseUrl = process.env.BACKEND_URL?.trim().replace(/\/+$/, '');
  if (!hasSecret || !baseUrl) {
    return null;
  }

  return `${baseUrl}/api/ad-pulse/attribution/webhooks/${provider}/${accountId}`;
}

function resolveDateRange(input: Pick<ReportFilters, 'startDate' | 'endDate'>) {
  if (input.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
    throw new BadRequestError('startDate must be a valid YYYY-MM-DD value');
  }

  if (input.endDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) {
    throw new BadRequestError('endDate must be a valid YYYY-MM-DD value');
  }

  if ((input.startDate && !input.endDate) || (!input.startDate && input.endDate)) {
    throw new BadRequestError('startDate and endDate must be provided together');
  }

  if (input.startDate && input.endDate) {
    if (input.endDate < input.startDate) {
      throw new BadRequestError('endDate must be on or after startDate');
    }

    return {
      startDate: input.startDate,
      endDate: input.endDate,
    };
  }

  const { currentRange } = resolveReportRanges('UTC', 'LAST_7_DAYS', 'NONE');
  return {
    startDate: currentRange.start,
    endDate: currentRange.end,
  };
}

function computeOverallInstallToPurchaseRate(events: PersistedEventRecord[]) {
  const installUsers = new Set<string>();
  const purchaseUsers = new Set<string>();
  let installs = 0;
  let purchases = 0;

  events.forEach((event) => {
    if (event.eventType === 'install') {
      installs += 1;
      if (event.identityKey) {
        installUsers.add(event.identityKey);
      }
      return;
    }

    if (event.eventType === 'purchase' || event.eventType === 'subscribe') {
      purchases += 1;
      if (event.identityKey) {
        purchaseUsers.add(event.identityKey);
      }
    }
  });

  const denominator = installUsers.size > 0 ? installUsers.size : installs;
  const numerator = purchaseUsers.size > 0 ? purchaseUsers.size : purchases;

  if (denominator <= 0) {
    return null;
  }

  return round(numerator / denominator, 4);
}

export class AttributionService {
  constructor(
    private readonly fxRateService = new FxRateService(),
    private readonly matchingService = new AttributionMatchingService(),
    private readonly insightsService = new AttributionInsightsService(),
  ) {}

  private async resolveReportCurrency(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferredCurrency: true },
    });

    return normalizeCurrency(user?.preferredCurrency) || 'EUR';
  }

  private async loadContextByProvider(scope: AdPulseTenantScope, provider: AttributionProviderSlug) {
    const { workspaceId } = scope;
    const record = await prisma.attributionProviderAccount.findUnique({
      where: {
        workspaceId_provider: {
          workspaceId,
          provider: attributionProviderSlugToDb[provider],
        },
      },
      include: {
        apps: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!record) {
      throw new NotFoundError(`${getAttributionProviderLabel(provider)} is not connected`);
    }

    const account = coerceStoredProviderAccount(record);
    const apps = (record.apps || []).map((app) => coerceStoredApp(app, provider));

    return { account, apps };
  }

  private async loadContextByAccountId(provider: AttributionProviderSlug, accountId: string) {
    const record = await prisma.attributionProviderAccount.findFirst({
      where: {
        id: accountId,
        provider: attributionProviderSlugToDb[provider],
      },
      include: {
        apps: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!record) {
      throw new NotFoundError(`${getAttributionProviderLabel(provider)} webhook target was not found`);
    }

    const account = coerceStoredProviderAccount(record);
    const apps = (record.apps || []).map((app) => coerceStoredApp(app, provider));

    return { account, apps };
  }

  private async ensureAppRecord(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    providerAccountId: string;
    provider: AttributionProviderSlug;
    externalAppId: string;
    appPlatform?: 'ios' | 'android' | 'other';
  }) {
    const existing = await tx.attributionApp.findFirst({
      where: {
        attributionProviderAccountId: input.providerAccountId,
        externalAppId: input.externalAppId,
      },
    });

    if (existing) {
      return existing;
    }

    return tx.attributionApp.create({
      data: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        attributionProviderAccountId: input.providerAccountId,
        provider: attributionProviderSlugToDb[input.provider],
        externalAppId: input.externalAppId,
        name: input.externalAppId,
        appPlatform: attributionAppPlatformToDb[input.appPlatform || 'other'],
        isSelected: true,
      },
    });
  }

  private async upsertTouchpoint(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    providerAccountId: string;
    appId: string;
    provider: AttributionProviderSlug;
    occurredAt: Date;
    userProviderId: string | null;
    customerUserId: string | null;
    mediaSource: string | null;
    campaignName: string | null;
    campaignId: string | null;
    adsetName: string | null;
    adsetId: string | null;
    countryCode: string | null;
    appPlatform: 'ios' | 'android' | 'other';
    attributionType: 'organic' | 'non_organic' | 'retargeting' | 'skan' | 'unknown';
    deepLinkUrl: string | null;
    externalLinkId: string | null;
    metadata: Record<string, unknown> | null;
  }) {
    if (!input.mediaSource && !input.campaignId && !input.campaignName && !input.externalLinkId) {
      return null;
    }

    const fingerprint = buildTouchpointFingerprint({
      appId: input.appId,
      userProviderId: input.userProviderId,
      customerUserId: input.customerUserId,
      mediaSource: input.mediaSource,
      campaignId: input.campaignId,
      campaignName: input.campaignName,
      adsetId: input.adsetId,
      attributionType: input.attributionType,
      externalLinkId: input.externalLinkId,
    });
    const existing = await tx.attributionTouchpoint.findFirst({
      where: {
        attributionAppId: input.appId,
        fingerprint,
      },
    });

    if (existing) {
      return tx.attributionTouchpoint.update({
        where: { id: existing.id },
        data: {
          workspaceId: input.workspaceId,
          lastOccurredAt: input.occurredAt,
          touchCount: (existing.touchCount || 0) + 1,
          metadata: toJsonValue(input.metadata),
        },
      });
    }

    return tx.attributionTouchpoint.create({
      data: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        attributionProviderAccountId: input.providerAccountId,
        attributionAppId: input.appId,
        provider: attributionProviderSlugToDb[input.provider],
        fingerprint,
        userProviderId: input.userProviderId,
        customerUserId: input.customerUserId,
        mediaSource: input.mediaSource,
        campaignName: input.campaignName,
        campaignId: input.campaignId,
        adsetName: input.adsetName,
        adsetId: input.adsetId,
        countryCode: input.countryCode,
        appPlatform: attributionAppPlatformToDb[input.appPlatform],
        attributionType: attributionAttributionTypeToDb[input.attributionType],
        deepLinkUrl: input.deepLinkUrl,
        externalLinkId: input.externalLinkId,
        firstOccurredAt: input.occurredAt,
        lastOccurredAt: input.occurredAt,
        metadata: toJsonValue(input.metadata),
      },
    });
  }

  private async persistSyncResult(input: {
    context: { account: StoredAttributionProviderAccount; apps: StoredAttributionApp[] };
    events: Array<{
      dedupeKey: string;
      appExternalId: string;
      eventType: 'install' | 'session' | 'purchase' | 'subscribe' | 'custom';
      eventName?: string;
      occurredAt: Date;
      userProviderId?: string;
      customerUserId?: string;
      mediaSource?: string;
      campaignName?: string;
      campaignId?: string;
      adsetName?: string;
      adsetId?: string;
      countryCode?: string;
      appPlatform?: 'ios' | 'android' | 'other';
      attributionType: 'organic' | 'non_organic' | 'retargeting' | 'skan' | 'unknown';
      revenue?: number;
      currency?: string;
      deepLinkUrl?: string;
      externalLinkId?: string;
      externalEventId?: string;
      ingestionSource: string;
      rawPayload: Record<string, unknown>;
    }>;
    cohorts: Array<{
      dedupeKey: string;
      appExternalId: string;
      cohortDate: Date;
      retentionDay: number;
      mediaSource?: string;
      campaignName?: string;
      campaignId?: string;
      countryCode?: string;
      appPlatform?: 'ios' | 'android' | 'other';
      installs?: number | null;
      purchasers?: number | null;
      revenue?: number | null;
      currency?: string | null;
      retentionRate?: number | null;
      ltv?: number | null;
      rawPayload?: Record<string, unknown> | null;
    }>;
    links: Array<{
      appExternalId: string;
      externalLinkId: string;
      url: string;
      linkType: string;
      name?: string | null;
      mediaSource?: string;
      campaignName?: string;
      campaignId?: string;
      rawPayload?: Record<string, unknown> | null;
    }>;
  }) {
    const appsByExternalId = new Map(input.context.apps.map((app) => [app.externalAppId, app]));

    await prisma.$transaction(async (tx) => {

      for (const event of input.events) {
        let app = appsByExternalId.get(event.appExternalId) || null;

        if (!app) {
          const createdApp = await this.ensureAppRecord(tx, {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            providerAccountId: input.context.account.id,
            provider: input.context.account.provider,
            externalAppId: event.appExternalId,
            appPlatform: event.appPlatform,
          });
          app = coerceStoredApp(createdApp, input.context.account.provider);
          appsByExternalId.set(app.externalAppId, app);
        }

        const touchpoint = await this.upsertTouchpoint(tx, {
          userId: input.context.account.userId,
          workspaceId: input.context.account.workspaceId,
          providerAccountId: input.context.account.id,
          appId: app.id,
          provider: input.context.account.provider,
          occurredAt: event.occurredAt,
          userProviderId: normalizeText(event.userProviderId, 191),
          customerUserId: normalizeText(event.customerUserId, 191),
          mediaSource: normalizeText(event.mediaSource, 120),
          campaignName: normalizeText(event.campaignName, 255),
          campaignId: normalizeText(event.campaignId, 191),
          adsetName: normalizeText(event.adsetName, 255),
          adsetId: normalizeText(event.adsetId, 191),
          countryCode: normalizeText(event.countryCode, 8)?.toUpperCase() || null,
          appPlatform: event.appPlatform || app.appPlatform,
          attributionType: event.attributionType,
          deepLinkUrl: normalizeText(event.deepLinkUrl, 2000),
          externalLinkId: normalizeText(event.externalLinkId, 255),
          metadata: {
            ingestionSource: event.ingestionSource,
          },
        });

        await tx.attributionEvent.upsert({
          where: {
            workspaceId_dedupeKey: {
              workspaceId: input.context.account.workspaceId,
              dedupeKey: event.dedupeKey,
            },
          },
          update: {
            workspaceId: input.context.account.workspaceId,
            attributionProviderAccountId: input.context.account.id,
            attributionAppId: app.id,
            attributionTouchpointId: touchpoint?.id || null,
            provider: attributionProviderSlugToDb[input.context.account.provider],
            ingestionSource: event.ingestionSource,
            externalEventId: normalizeText(event.externalEventId, 255),
            eventType: attributionEventTypeToDb[event.eventType],
            eventName: normalizeText(event.eventName, 120),
            occurredAt: event.occurredAt,
            eventDate: toUtcDate(event.occurredAt.toISOString().slice(0, 10)),
            userProviderId: normalizeText(event.userProviderId, 191),
            customerUserId: normalizeText(event.customerUserId, 191),
            mediaSource: normalizeText(event.mediaSource, 120),
            campaignName: normalizeText(event.campaignName, 255),
            campaignId: normalizeText(event.campaignId, 191),
            adsetName: normalizeText(event.adsetName, 255),
            adsetId: normalizeText(event.adsetId, 191),
            countryCode: normalizeText(event.countryCode, 8)?.toUpperCase() || null,
            appPlatform: attributionAppPlatformToDb[event.appPlatform || app.appPlatform],
            attributionType: attributionAttributionTypeToDb[event.attributionType],
            revenue: normalizeNumber(event.revenue),
            currency: normalizeCurrency(event.currency),
            deepLinkUrl: normalizeText(event.deepLinkUrl, 2000),
            externalLinkId: normalizeText(event.externalLinkId, 255),
            rawPayload: toJsonValue(event.rawPayload),
          },
          create: {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            attributionProviderAccountId: input.context.account.id,
            attributionAppId: app.id,
            attributionTouchpointId: touchpoint?.id || null,
            provider: attributionProviderSlugToDb[input.context.account.provider],
            ingestionSource: event.ingestionSource,
            externalEventId: normalizeText(event.externalEventId, 255),
            dedupeKey: event.dedupeKey,
            eventType: attributionEventTypeToDb[event.eventType],
            eventName: normalizeText(event.eventName, 120),
            occurredAt: event.occurredAt,
            eventDate: toUtcDate(event.occurredAt.toISOString().slice(0, 10)),
            userProviderId: normalizeText(event.userProviderId, 191),
            customerUserId: normalizeText(event.customerUserId, 191),
            mediaSource: normalizeText(event.mediaSource, 120),
            campaignName: normalizeText(event.campaignName, 255),
            campaignId: normalizeText(event.campaignId, 191),
            adsetName: normalizeText(event.adsetName, 255),
            adsetId: normalizeText(event.adsetId, 191),
            countryCode: normalizeText(event.countryCode, 8)?.toUpperCase() || null,
            appPlatform: attributionAppPlatformToDb[event.appPlatform || app.appPlatform],
            attributionType: attributionAttributionTypeToDb[event.attributionType],
            revenue: normalizeNumber(event.revenue),
            currency: normalizeCurrency(event.currency),
            deepLinkUrl: normalizeText(event.deepLinkUrl, 2000),
            externalLinkId: normalizeText(event.externalLinkId, 255),
            rawPayload: toJsonValue(event.rawPayload),
          },
        });
      }

      for (const cohort of input.cohorts) {
        let app = appsByExternalId.get(cohort.appExternalId) || null;

        if (!app) {
          const createdApp = await this.ensureAppRecord(tx, {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            providerAccountId: input.context.account.id,
            provider: input.context.account.provider,
            externalAppId: cohort.appExternalId,
            appPlatform: cohort.appPlatform,
          });
          app = coerceStoredApp(createdApp, input.context.account.provider);
          appsByExternalId.set(app.externalAppId, app);
        }

        await tx.attributionCohort.upsert({
          where: {
            workspaceId_dedupeKey: {
              workspaceId: input.context.account.workspaceId,
              dedupeKey: cohort.dedupeKey,
            },
          },
          update: {
            workspaceId: input.context.account.workspaceId,
            attributionAppId: app.id,
            cohortDate: cohort.cohortDate,
            retentionDay: cohort.retentionDay,
            mediaSource: normalizeText(cohort.mediaSource, 120),
            campaignName: normalizeText(cohort.campaignName, 255),
            campaignId: normalizeText(cohort.campaignId, 191),
            countryCode: normalizeText(cohort.countryCode, 8)?.toUpperCase() || null,
            appPlatform: attributionAppPlatformToDb[cohort.appPlatform || app.appPlatform],
            installs: normalizeNumber(cohort.installs),
            purchasers: normalizeNumber(cohort.purchasers),
            revenue: normalizeNumber(cohort.revenue),
            currency: normalizeCurrency(cohort.currency),
            retentionRate: normalizeNumber(cohort.retentionRate),
            ltv: normalizeNumber(cohort.ltv),
            rawPayload: toJsonValue(cohort.rawPayload),
          },
          create: {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            attributionProviderAccountId: input.context.account.id,
            attributionAppId: app.id,
            provider: attributionProviderSlugToDb[input.context.account.provider],
            dedupeKey: cohort.dedupeKey,
            cohortDate: cohort.cohortDate,
            retentionDay: cohort.retentionDay,
            mediaSource: normalizeText(cohort.mediaSource, 120),
            campaignName: normalizeText(cohort.campaignName, 255),
            campaignId: normalizeText(cohort.campaignId, 191),
            countryCode: normalizeText(cohort.countryCode, 8)?.toUpperCase() || null,
            appPlatform: attributionAppPlatformToDb[cohort.appPlatform || app.appPlatform],
            installs: normalizeNumber(cohort.installs),
            purchasers: normalizeNumber(cohort.purchasers),
            revenue: normalizeNumber(cohort.revenue),
            currency: normalizeCurrency(cohort.currency),
            retentionRate: normalizeNumber(cohort.retentionRate),
            ltv: normalizeNumber(cohort.ltv),
            rawPayload: toJsonValue(cohort.rawPayload),
          },
        });
      }

      for (const link of input.links) {
        let app = appsByExternalId.get(link.appExternalId) || null;

        if (!app) {
          const createdApp = await this.ensureAppRecord(tx, {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            providerAccountId: input.context.account.id,
            provider: input.context.account.provider,
            externalAppId: link.appExternalId,
          });
          app = coerceStoredApp(createdApp, input.context.account.provider);
          appsByExternalId.set(app.externalAppId, app);
        }

        await tx.attributionLink.upsert({
          where: {
            attributionProviderAccountId_externalLinkId: {
              attributionProviderAccountId: input.context.account.id,
              externalLinkId: link.externalLinkId,
            },
          },
          update: {
            workspaceId: input.context.account.workspaceId,
            attributionAppId: app.id,
            url: link.url,
            name: normalizeText(link.name, 255),
            linkType: link.linkType,
            mediaSource: normalizeText(link.mediaSource, 120),
            campaignName: normalizeText(link.campaignName, 255),
            campaignId: normalizeText(link.campaignId, 191),
            metadata: toJsonValue(link.rawPayload),
          },
          create: {
            userId: input.context.account.userId,
            workspaceId: input.context.account.workspaceId,
            attributionProviderAccountId: input.context.account.id,
            attributionAppId: app.id,
            provider: attributionProviderSlugToDb[input.context.account.provider],
            externalLinkId: link.externalLinkId,
            url: link.url,
            name: normalizeText(link.name, 255),
            linkType: link.linkType,
            mediaSource: normalizeText(link.mediaSource, 120),
            campaignName: normalizeText(link.campaignName, 255),
            campaignId: normalizeText(link.campaignId, 191),
            metadata: toJsonValue(link.rawPayload),
          },
        });
      }
    });
  }

  private async resolveScopedApps(scope: AdPulseTenantScope, filters: Pick<ReportFilters, 'appIds' | 'providers'>) {
    const providerFilter = filters.providers && filters.providers.length > 0
      ? filters.providers.map((provider) => attributionProviderSlugToDb[provider])
      : undefined;
    const apps = await prisma.attributionApp.findMany({
      where: {
        workspaceId: scope.workspaceId,
        id: filters.appIds && filters.appIds.length > 0 ? { in: filters.appIds } : undefined,
        provider: providerFilter ? { in: providerFilter } : undefined,
      },
      include: {
        providerAccount: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    if (filters.appIds && filters.appIds.length > 0) {
      return apps;
    }

    const selectedApps = apps.filter((app) => app.isSelected);
    return selectedApps.length > 0 ? selectedApps : apps;
  }

  /** Revenue without an exchange rate is left out and reported. It is never added in its original currency. */
  private async loadRates(lookups: Array<{ date: string; baseCurrency: string; quoteCurrency: string }>) {
    const provisional: FxRateResolution[] = [];
    const rates = await this.fxRateService.getRates(lookups, {
      allowMissing: true,
      onProvisional: (resolution) => provisional.push(resolution),
    });
    const missing = lookups
      .filter((lookup) => lookup.baseCurrency !== lookup.quoteCurrency && !rates.get(buildFxRateLookupKey(lookup)))
      .map((lookup) => ({ date: lookup.date, sourceCurrency: lookup.baseCurrency, targetCurrency: lookup.quoteCurrency }));
    return {
      rates,
      warnings: [
        ...buildMissingFxRateWarnings(missing, 'app revenue was'),
        ...buildProvisionalFxRateWarnings(provisional),
      ],
    };
  }

  private async loadConvertedEventMetrics(scope: AdPulseTenantScope, filters: ReportFilters): Promise<{ currency: string; events: PersistedEventRecord[]; warnings: ReportDataWarning[] }> {
    const { startDate, endDate } = resolveDateRange(filters);
    const scopedApps = await this.resolveScopedApps(scope, filters);
    const reportCurrency = await this.resolveReportCurrency(scope.userId);

    if (scopedApps.length === 0) {
      return {
        currency: reportCurrency,
        events: [],
        warnings: [],
      };
    }

    const events = await prisma.attributionEvent.findMany({
      where: {
        workspaceId: scope.workspaceId,
        attributionAppId: { in: scopedApps.map((app) => app.id) },
        occurredAt: {
          gte: toUtcDate(startDate),
          lte: toUtcDate(endDate, true),
        },
        mediaSource: filters.mediaSources && filters.mediaSources.length > 0 ? { in: filters.mediaSources } : undefined,
        campaignId: filters.campaignIds && filters.campaignIds.length > 0 ? { in: filters.campaignIds } : undefined,
      },
      include: {
        app: true,
      },
      orderBy: { occurredAt: 'asc' },
    });

    const lookups = events
      .map((event) => {
        const amount = normalizeNumber(event.revenue);
        const baseCurrency = normalizeCurrency(event.currency || event.app?.currency);

        if (amount === null || amount <= 0 || !baseCurrency) {
          return null;
        }

        return {
          date: event.occurredAt.toISOString().slice(0, 10),
          baseCurrency,
          quoteCurrency: reportCurrency,
        };
      })
      .filter((lookup) => lookup !== null);
    const { rates, warnings } = await this.loadRates(lookups);

    return {
      currency: reportCurrency,
      events: events.map((event) => {
        const amount = normalizeNumber(event.revenue) || 0;
        const baseCurrency = normalizeCurrency(event.currency || event.app?.currency) || reportCurrency;
        const convertedRevenue = amount > 0
          ? round(amount * (baseCurrency === reportCurrency ? 1 : rates.get(buildFxRateLookupKey({
              date: event.occurredAt.toISOString().slice(0, 10),
              baseCurrency,
              quoteCurrency: reportCurrency,
            })) ?? 0))
          : 0;

        return {
          provider: attributionProviderDbToSlug[event.provider as keyof typeof attributionProviderDbToSlug],
          occurredAt: event.occurredAt,
          mediaSource: normalizeText(event.mediaSource, 120),
          campaignId: normalizeText(event.campaignId, 191),
          campaignName: normalizeText(event.campaignName, 255),
          eventType: event.eventType === 'INSTALL'
            ? 'install'
            : event.eventType === 'SESSION'
              ? 'session'
              : event.eventType === 'PURCHASE'
                ? 'purchase'
                : event.eventType === 'SUBSCRIBE'
                  ? 'subscribe'
                  : 'custom',
          revenue: convertedRevenue,
          identityKey: resolveIdentityKey({
            customerUserId: normalizeText(event.customerUserId, 191),
            userProviderId: normalizeText(event.userProviderId, 191),
          }),
        } satisfies PersistedEventRecord;
      }),
      warnings,
    };
  }

  private async loadCohortRows(scope: AdPulseTenantScope, filters: ReportFilters): Promise<{ currency: string; rows: MobileAttributionCohortRow[]; warnings: ReportDataWarning[] }> {
    const { startDate, endDate } = resolveDateRange(filters);
    const scopedApps = await this.resolveScopedApps(scope, filters);
    const reportCurrency = await this.resolveReportCurrency(scope.userId);

    if (scopedApps.length === 0) {
      return {
        currency: reportCurrency,
        rows: [],
        warnings: [],
      };
    }

    const cohorts = await prisma.attributionCohort.findMany({
      where: {
        workspaceId: scope.workspaceId,
        attributionAppId: { in: scopedApps.map((app) => app.id) },
        cohortDate: {
          gte: toUtcDate(startDate),
          lte: toUtcDate(endDate, true),
        },
        retentionDay: filters.maxRetentionDay ? { lte: filters.maxRetentionDay } : undefined,
        mediaSource: filters.mediaSources && filters.mediaSources.length > 0 ? { in: filters.mediaSources } : undefined,
        campaignId: filters.campaignIds && filters.campaignIds.length > 0 ? { in: filters.campaignIds } : undefined,
      },
      include: {
        app: true,
      },
      orderBy: [{ cohortDate: 'asc' }, { retentionDay: 'asc' }],
    });
    const lookups = cohorts
      .flatMap((cohort) => {
        const baseCurrency = normalizeCurrency(cohort.currency || cohort.app?.currency) || reportCurrency;
        const date = cohort.cohortDate.toISOString().slice(0, 10);
        const values = [normalizeNumber(cohort.revenue), normalizeNumber(cohort.ltv)].filter((value): value is number => value !== null && value > 0);

        if (values.length === 0) {
          return [];
        }

        return [{
          date,
          baseCurrency,
          quoteCurrency: reportCurrency,
        }];
      });
    const { rates, warnings } = await this.loadRates(lookups);

    const rows = new Map<string, {
      cohortDate: string;
      retentionDay: number;
      mediaSource: string | null;
      campaignId: string | null;
      campaignName: string | null;
      installs: number;
      purchasers: number;
      revenue: number;
      weightedRetentionRate: number;
      weightedLtv: number;
      moneyWeight: number;
      weight: number;
    }>();

    cohorts.forEach((cohort) => {
      const key = [
        cohort.cohortDate.toISOString().slice(0, 10),
        cohort.retentionDay,
        cohort.mediaSource || 'unknown',
        cohort.campaignId || 'unknown',
      ].join(':');
      const installs = normalizeNumber(cohort.installs) || 0;
      const weight = installs > 0 ? installs : 1;
      const baseCurrency = normalizeCurrency(cohort.currency || cohort.app?.currency) || reportCurrency;
      const hasMoney = (normalizeNumber(cohort.revenue) || 0) > 0 || (normalizeNumber(cohort.ltv) || 0) > 0;
      const rate = !hasMoney || baseCurrency === reportCurrency ? 1 : rates.get(buildFxRateLookupKey({
        date: cohort.cohortDate.toISOString().slice(0, 10),
        baseCurrency,
        quoteCurrency: reportCurrency,
      }));
      const existing = rows.get(key) || {
        cohortDate: cohort.cohortDate.toISOString().slice(0, 10),
        retentionDay: cohort.retentionDay,
        mediaSource: normalizeText(cohort.mediaSource, 120),
        campaignId: normalizeText(cohort.campaignId, 191),
        campaignName: normalizeText(cohort.campaignName, 255),
        installs: 0,
        purchasers: 0,
        revenue: 0,
        weightedRetentionRate: 0,
        weightedLtv: 0,
        moneyWeight: 0,
        weight: 0,
      };

      existing.installs += installs;
      existing.purchasers += normalizeNumber(cohort.purchasers) || 0;
      existing.weightedRetentionRate += (normalizeNumber(cohort.retentionRate) || 0) * weight;
      if (rate) {
        existing.revenue = round(existing.revenue + (normalizeNumber(cohort.revenue) || 0) * rate);
        existing.weightedLtv += round((normalizeNumber(cohort.ltv) || 0) * rate) * weight;
        existing.moneyWeight += weight;
      }
      existing.weight += weight;
      rows.set(key, existing);
    });

    return {
      currency: reportCurrency,
      rows: Array.from(rows.values()).map((row) => ({
        cohortDate: row.cohortDate,
        retentionDay: row.retentionDay,
        mediaSource: row.mediaSource,
        campaignId: row.campaignId,
        campaignName: row.campaignName,
        installs: row.installs,
        purchasers: row.purchasers,
        revenue: row.moneyWeight > 0 ? round(row.revenue) : null,
        retentionRate: row.weight > 0 ? round(row.weightedRetentionRate / row.weight, 4) : null,
        ltv: row.moneyWeight > 0 ? round(row.weightedLtv / row.moneyWeight, 4) : null,
      })).sort((left, right) => left.cohortDate.localeCompare(right.cohortDate) || left.retentionDay - right.retentionDay),
      warnings,
    };
  }

  async getOverview(scope: AdPulseTenantScope): Promise<AttributionConnectionsOverviewResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const { userId, workspaceId } = resolvedScope;
    const accounts = await prisma.attributionProviderAccount.findMany({
      where: { userId, workspaceId },
      include: { apps: true },
      orderBy: { provider: 'asc' },
    });
    const accountByProvider = new Map(accounts.map((account) => [
      attributionProviderDbToSlug[account.provider as keyof typeof attributionProviderDbToSlug],
      account,
    ]));

    return {
      statuses: attributionProviderSlugs.map((provider) => {
        const record = accountByProvider.get(provider);
        const apps = record?.apps || [];
        const hasWebhookSecret = Boolean(record?.encryptedWebhookSecret);
        const webhookUrl = record ? buildWebhookUrl(provider, record.id, hasWebhookSecret) : null;

        return {
          provider,
          label: getAttributionProviderLabel(provider),
          status: record?.status || 'DISCONNECTED',
          isConfigured: Boolean(record?.encryptedApiToken),
          accountName: record?.accountName || null,
          lastSyncedAt: record?.lastSyncedAt ? record.lastSyncedAt.toISOString() : null,
          connectedAt: record?.connectedAt ? record.connectedAt.toISOString() : null,
          appCount: apps.length,
          selectedAppCount: apps.filter((app) => app.isSelected).length,
          webhookUrl,
          webhookHeaderName: webhookUrl ? ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER : null,
          hasWebhookSecret,
        };
      }),
      apps: accounts
        .flatMap((account) => (account.apps || []).map((app) => ({
          id: app.id,
          provider: attributionProviderDbToSlug[account.provider as keyof typeof attributionProviderDbToSlug],
          providerLabel: getAttributionProviderLabel(attributionProviderDbToSlug[account.provider as keyof typeof attributionProviderDbToSlug]),
          appName: app.name,
          externalAppId: app.externalAppId,
          appPlatform: app.appPlatform === 'IOS' ? 'ios' as const : app.appPlatform === 'ANDROID' ? 'android' as const : 'other' as const,
          isSelected: Boolean(app.isSelected),
          metadata: readMetadata(app.metadata),
        })))
        .sort((left, right) => left.providerLabel.localeCompare(right.providerLabel) || left.appName.localeCompare(right.appName)),
    };
  }

  async connectProvider(scope: AdPulseTenantScope, providerValue: string, input: unknown): Promise<AttributionConnectionsOverviewResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const { userId, workspaceId } = resolvedScope;
    const provider = parseAttributionProvider(providerValue);
    const providerImplementation = getAttributionProvider(provider);
    const parsedInput = providerImplementation.parseConnectionInput(input);

    await prisma.$transaction(async (tx) => {
      const account = await tx.attributionProviderAccount.upsert({
        where: {
          workspaceId_provider: {
            workspaceId,
            provider: attributionProviderSlugToDb[provider],
          },
        },
        update: {
          status: 'CONNECTED',
          externalAccountId: normalizeText(parsedInput.externalAccountId, 255),
          accountName: normalizeText(parsedInput.accountName, 120),
          encryptedApiToken: tokenEncryptionService.encrypt(parsedInput.apiToken),
          encryptedWebhookSecret: parsedInput.webhookSecret ? tokenEncryptionService.encrypt(parsedInput.webhookSecret) : null,
          reconnectRequiredAt: null,
          metadata: toJsonValue(parsedInput.metadata),
          connectedAt: new Date(),
        },
        create: {
          userId,
          workspaceId,
          provider: attributionProviderSlugToDb[provider],
          status: 'CONNECTED',
          externalAccountId: normalizeText(parsedInput.externalAccountId, 255),
          accountName: normalizeText(parsedInput.accountName, 120),
          encryptedApiToken: tokenEncryptionService.encrypt(parsedInput.apiToken),
          encryptedWebhookSecret: parsedInput.webhookSecret ? tokenEncryptionService.encrypt(parsedInput.webhookSecret) : null,
          metadata: toJsonValue(parsedInput.metadata),
          connectedAt: new Date(),
        },
      });

      for (const app of parsedInput.apps) {
        await tx.attributionApp.upsert({
          where: {
            attributionProviderAccountId_externalAppId: {
              attributionProviderAccountId: account.id,
              externalAppId: app.externalAppId,
            },
          },
          update: {
            workspaceId,
            provider: attributionProviderSlugToDb[provider],
            name: app.name,
            appPlatform: attributionAppPlatformToDb[app.appPlatform],
            bundleId: normalizeText(app.bundleId, 255),
            appStoreId: normalizeText(app.appStoreId, 255),
            timezone: normalizeText(app.timezone, 100),
            currency: normalizeCurrency(app.currency),
            isSelected: app.isSelected !== false,
            metadata: toJsonValue(app.metadata),
          },
          create: {
            userId,
            workspaceId,
            attributionProviderAccountId: account.id,
            provider: attributionProviderSlugToDb[provider],
            externalAppId: app.externalAppId,
            name: app.name,
            appPlatform: attributionAppPlatformToDb[app.appPlatform],
            bundleId: normalizeText(app.bundleId, 255),
            appStoreId: normalizeText(app.appStoreId, 255),
            timezone: normalizeText(app.timezone, 100),
            currency: normalizeCurrency(app.currency),
            isSelected: app.isSelected !== false,
            metadata: toJsonValue(app.metadata),
          },
        });
      }

      await tx.attributionApp.updateMany({
        where: {
          attributionProviderAccountId: account.id,
          externalAppId: {
            notIn: parsedInput.apps.map((app) => app.externalAppId),
          },
        },
        data: {
          isSelected: false,
        },
      });
    });

    return this.getOverview(resolvedScope);
  }

  async disconnectProvider(scope: AdPulseTenantScope, providerValue: string): Promise<AttributionConnectionsOverviewResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const { userId, workspaceId } = resolvedScope;
    const provider = parseAttributionProvider(providerValue);

    await prisma.attributionProviderAccount.updateMany({
      where: {
        userId,
        workspaceId,
        provider: attributionProviderSlugToDb[provider],
      },
      data: {
        status: 'DISCONNECTED',
        encryptedApiToken: null,
        encryptedWebhookSecret: null,
        reconnectRequiredAt: null,
      },
    });

    return this.getOverview(resolvedScope);
  }

  async syncProvider(scope: AdPulseTenantScope, providerValue: string, input: Partial<AttributionSyncInput>): Promise<AttributionSyncResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const provider = parseAttributionProvider(providerValue);
    const providerImplementation = getAttributionProvider(provider);
    const context = await this.loadContextByProvider(resolvedScope, provider);
    const { startDate, endDate } = resolveDateRange(input);
    const syncInput: AttributionSyncInput = {
      startDate,
      endDate,
      pullEvents: input.pullEvents !== false,
      pullCohorts: input.pullCohorts !== false,
      pullLinks: input.pullLinks === true,
    };

    try {
      const selectedApps = context.apps.filter((app: StoredAttributionApp) => app.isSelected);
      const result = await providerImplementation.sync({
        account: context.account,
        apps: selectedApps.length > 0 ? selectedApps : context.apps,
      }, syncInput);
      await this.persistSyncResult({
        context,
        events: result.events,
        cohorts: result.cohorts,
        links: result.links,
      });
      await prisma.attributionProviderAccount.update({
        where: { id: context.account.id },
        data: {
          status: 'CONNECTED',
          reconnectRequiredAt: null,
          lastSyncedAt: new Date(),
        },
      });

      return {
        provider,
        label: getAttributionProviderLabel(provider),
        status: 'CONNECTED',
        startDate,
        endDate,
        importedEvents: result.events.length,
        importedCohorts: result.cohorts.length,
        importedLinks: result.links.length,
        lastSyncedAt: new Date().toISOString(),
      };
    } catch (error) {
      if (isAttributionProviderReconnectError(error)) {
        await prisma.attributionProviderAccount.update({
          where: { id: context.account.id },
          data: {
            status: 'RECONNECT_REQUIRED',
            reconnectRequiredAt: new Date(),
          },
        });
      }

      throw error;
    }
  }

  async handleWebhook(providerValue: string, accountId: string, token: string | null | undefined, payload: unknown) {
    const provider = parseAttributionProvider(providerValue);
    const providerImplementation = getAttributionProvider(provider);
    const context = await this.loadContextByAccountId(provider, accountId);

    if (!secureStringEqual(context.account.webhookSecret, token)) {
      throw new ForbiddenError('Invalid attribution webhook token');
    }
    if (!await hasActiveWorkspaceSubscription({ id: context.account.workspaceId, ownerUserId: context.account.userId })) {
      return { accepted: true, provider, skipped: true };
    }

    const result = await providerImplementation.parseWebhookPayload(context, payload);
    await this.persistSyncResult({
      context,
      events: result.events,
      cohorts: result.cohorts,
      links: result.links,
    });
    await prisma.attributionProviderAccount.update({
      where: { id: context.account.id },
      data: {
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        lastSyncedAt: new Date(),
      },
    });

    return {
      accepted: true,
      provider,
      eventCount: result.events.length,
      cohortCount: result.cohorts.length,
      linkCount: result.links.length,
    };
  }

  async getMobileAttributionCohorts(scope: AdPulseTenantScope, filters: ReportFilters): Promise<MobileAttributionCohortsResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const { startDate, endDate } = resolveDateRange(filters);
    const cohortRows = await this.loadCohortRows(resolvedScope, {
      ...filters,
      startDate,
      endDate,
      maxRetentionDay: filters.maxRetentionDay || 30,
    });

    return {
      startDate,
      endDate,
      currency: cohortRows.currency,
      rows: cohortRows.rows,
      ...(cohortRows.warnings.length > 0 ? { warnings: cohortRows.warnings } : {}),
    };
  }

  async getMobileAttributionReport(scope: AdPulseTenantScope, filters: ReportFilters): Promise<MobileAttributionReportResponse> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const { startDate, endDate } = resolveDateRange(filters);
    const convertedEvents = await this.loadConvertedEventMetrics(resolvedScope, {
      ...filters,
      startDate,
      endDate,
    });
    const eventInputs: AttributionEventMetricInput[] = convertedEvents.events.map((event) => ({
      provider: event.provider,
      occurredAt: event.occurredAt,
      mediaSource: event.mediaSource,
      campaignId: event.campaignId,
      campaignName: event.campaignName,
      eventType: event.eventType,
      revenue: event.revenue,
      identityKey: event.identityKey,
    }));
    const matching = await this.matchingService.buildMatchedReport({
      scope: resolvedScope,
      startDate,
      endDate,
      events: eventInputs,
      campaignIds: filters.campaignIds,
    });
    const cohorts = await this.loadCohortRows(resolvedScope, {
      ...filters,
      startDate,
      endDate,
      maxRetentionDay: filters.maxRetentionDay || 30,
    });
    const warnings = mergeReportDataWarnings(convertedEvents.warnings, cohorts.warnings);
    const installs = matching.campaigns.reduce((total, row) => total + row.installs, 0);
    const appRevenue = round(matching.campaigns.reduce((total, row) => total + row.revenue, 0));
    const matchedSpend = round(matching.timeline.reduce((total, row) => total + row.spend, 0));

    return {
      startDate,
      endDate,
      currency: convertedEvents.currency || matching.currency,
      summary: {
        installs,
        cpi: installs > 0 ? round(matchedSpend / installs) : null,
        appRevenue,
        installToPurchaseRate: computeOverallInstallToPurchaseRate(convertedEvents.events),
        roas: matchedSpend > 0 ? round(appRevenue / matchedSpend, 4) : null,
        directMatchedInstalls: matching.directMatchedInstalls,
        weakMatchedInstalls: matching.weakMatchedInstalls,
        unmatchedInstalls: matching.unmatchedInstalls,
      },
      timeline: matching.timeline,
      campaigns: matching.campaigns,
      mediaSources: matching.mediaSources,
      cohorts: cohorts.rows,
      insights: this.insightsService.buildInsights({
        currency: convertedEvents.currency || matching.currency,
        campaigns: matching.campaigns,
        timeline: matching.timeline,
        events: eventInputs,
      }),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}

export const attributionService = new AttributionService();
