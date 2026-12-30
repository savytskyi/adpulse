import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { MoneyDecimal, readMoney } from '../money/paymentMoney';
import { retryDatabaseConflicts } from '../../../lib/databaseConflict';
import { commitWithLease } from '../../../lib/schedulerLock';
import { AD_PLATFORM_ALIASES, isAdLinkClick } from './attributionTouchEvidence';
import {
  buildAttributionCredits,
  PURCHASE_AMOUNT_DECIMALS,
  mergeInteractions,
  selectInteractions,
  type AttributionCredit,
  type AttributionInteraction,
} from './attributionCredits';
import type { AdPlatformSlug } from '../types';
import {
  CANONICAL_ATTRIBUTION_MODEL,
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  SUPPORTED_ATTRIBUTION_MODELS,
  type AttributionModel,
} from './attributionModels';

export {
  CANONICAL_ATTRIBUTION_MODEL,
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  SUPPORTED_ATTRIBUTION_MODELS,
  type AttributionModel,
} from './attributionModels';

type StoredConversionEvent = {
  id: string;
  workspaceId: string;
  profileId?: string | null;
  userId?: string | null;
  tenantId?: string | null;
  type: string;
  domain: string;
  sourceApp: string;
  sourcePlatform?: string | null;
  externalSourceId?: string | null;
  occurredAt: Date;
  metadata?: Prisma.JsonValue | null;
  rawPayload?: Prisma.JsonValue | null;
  attributionTouchId?: string | null;
  purchaseId?: string | null;
  purchase?: {
    id: string;
    workspaceId?: string | null;
    profileId: string;
    userId?: string | null;
    tenantId?: string | null;
    amount: Prisma.Decimal | number;
    currency: string;
    occurredAt: Date;
  } | null;
  attributionTouch?: StoredAttributionTouch | null;
};

type StoredAttributionTouch = {
  id: string;
  sourceType: string;
  sourcePlatform?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  externalCampaignId?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  occurredAt: Date;
  rawParams?: Prisma.JsonValue | null;
  metadata?: Prisma.JsonValue | null;
};

export type NormalizedAttributionEvent = {
  id: string;
  projectId: string;
  workspaceId: string;
  userId: string;
  type: 'click' | 'visit' | 'join' | 'purchase';
  source: string | null;
  adPlatform: AdPlatformSlug | null;
  adAccountId: string | null;
  campaignId: string | null;
  adId: string | null;
  isClick: boolean;
  timestamp: Date;
  metadata: Record<string, unknown>;
  touchpointId: string | null;
  isSystemEvent: boolean;
};

export type CanonicalAttributionResult = {
  conversionEventId: string;
  projectId: string;
  workspaceId: string;
  userId: string;
  source: string;
  campaignId: string | null;
  adId: string | null;
  touchpointId: string | null;
  conversionTime: Date;
  attributedTouchTime: Date | null;
  revenueAmount: Prisma.Decimal;
  currency: string;
  attributionModel: string;
  attributionModelVersion: string;
  attributionWindowDays: number;
  /** Adds up to revenueAmount. A conversion without an eligible interaction has one credit without a campaign. */
  credits: AttributionCredit[];
};

type ComputeOptions = {
  workspaceId?: string;
  attributionWindowDays?: number;
  attributionModel?: string;
  attributionModelVersion?: string;
};

type RecomputeOptions = ComputeOptions & {
  batchSize?: number;
  attributionModels?: string[];
  toDate?: Date;
  /** Stops the scan. A scheduled run also fences every write with its lease. */
  signal?: AbortSignal;
};

type WorkspaceScopedOptions = RecomputeOptions & {
  workspaceId: string;
};

type AttributionProcessResult = {
  processed: number;
  attributed: number;
  direct: number;
};

type AttributionRecomputeResult = AttributionProcessResult & {
  deleted: number;
  models?: Array<AttributionProcessResult & { attributionModel: string; deleted: number }>;
};

const supportedAttributionModelSet = new Set<string>(SUPPORTED_ATTRIBUTION_MODELS);

const CONVERSION_EVENT_TYPES = new Set([
  'purchase_completed',
  'purchased',
  'purchase',
  'subscribe',
  'subscription_started',
]);

const SYSTEM_EVENT_TYPES = new Set([
  'ad_metrics_daily',
  'member_count_snapshot',
  'MEMBER_COUNT_SNAPSHOT',
]);

const SOURCE_ALIASES: Record<string, string> = {
  facebook: 'meta',
  fb: 'meta',
  meta: 'meta',
  googleads: 'google',
  google_ads: 'google',
  adwords: 'google',
  googleadwords: 'google',
  youtube: 'google',
  tik_tok: 'tiktok',
  bytedance: 'tiktok',
};

const CAMPAIGN_ID_KEYS = [
  'externalCampaignId',
  'external_campaign_id',
  'campaignId',
  'campaign_id',
  'utmId',
  'utm_id',
  'fbCampaignId',
  'fb_campaign_id',
  'latestExternalCampaignId',
  'latest_campaign_id',
];

const AD_ID_KEYS = [
  'adId',
  'ad_id',
  'adid',
  'fbAdId',
  'fb_ad_id',
  'latestAdId',
  'latest_ad_id',
];

export function subtractDays(value: Date, days: number) {
  return new Date(value.getTime() - days * 24 * 60 * 60 * 1000);
}

function parseDate(value: string | Date) {
  return value instanceof Date ? value : new Date(value);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readString(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readStringFromRecord(record: Record<string, unknown> | null, keys: readonly string[]) {
  if (!record) {
    return null;
  }

  for (const key of keys) {
    const value = readString(record[key]);
    if (value) {
      return value;
    }
  }

  return null;
}

function normalizeSource(value: unknown) {
  const source = readString(value, 120)?.toLowerCase().replace(/[\s-]+/g, '_') || null;
  if (!source) {
    return null;
  }

  return SOURCE_ALIASES[source] || source;
}

function normalizeCurrency(value: unknown) {
  return readString(value, 10)?.toUpperCase() || null;
}

function mergeMetadata(...records: unknown[]) {
  return records.reduce<Record<string, unknown>>((merged, record) => {
    const objectRecord = readRecord(record);
    if (!objectRecord) {
      return merged;
    }

    Object.entries(objectRecord).forEach(([key, value]) => {
      if (value !== null && value !== undefined) {
        merged[key] = value;
      }
    });
    return merged;
  }, {});
}

function normalizeEventType(event: StoredConversionEvent): NormalizedAttributionEvent['type'] | null {
  const rawType = event.type.trim().toLowerCase();
  const touchSourceType = event.attributionTouch?.sourceType?.trim().toLowerCase() || '';

  if (CONVERSION_EVENT_TYPES.has(rawType) || event.domain === 'payment' || event.purchaseId) {
    return 'purchase';
  }

  if (rawType === 'attribution_touch') {
    return touchSourceType.includes('click') ? 'click' : 'visit';
  }

  if (
    rawType.includes('join')
    || rawType.includes('follow')
    || rawType.includes('bot_start')
    || rawType === 'community_join'
    || rawType === 'telegram_bot_start'
  ) {
    return 'join';
  }

  if (rawType.includes('click')) {
    return 'click';
  }

  if (rawType.includes('visit') || rawType.includes('page_view')) {
    return 'visit';
  }

  return null;
}

function isSystemEvent(event: StoredConversionEvent) {
  return SYSTEM_EVENT_TYPES.has(event.type)
    || SYSTEM_EVENT_TYPES.has(event.type.toLowerCase())
    || event.domain === 'system'
    || event.domain === 'metrics';
}

function resolveProjectId(event: StoredConversionEvent) {
  return readString(event.tenantId, 191)
    || readString(event.purchase?.tenantId, 191)
    || readString(event.userId, 191)
    || readString(event.purchase?.userId, 191)
    || null;
}

function resolveWorkspaceId(event: StoredConversionEvent) {
  return readString(event.workspaceId, 191)
    || readString(event.purchase?.workspaceId, 191)
    || null;
}

function requireWorkspaceId(value: unknown, operation: string) {
  const workspaceId = readString(value, 191);
  if (!workspaceId) {
    throw new Error(`workspaceId is required to ${operation}`);
  }

  return workspaceId;
}

/** The code computes one version. Writing its results under an older label would rewrite delivered history. */
function requireCurrentVersion(value: string | undefined) {
  if (value && value !== CANONICAL_ATTRIBUTION_MODEL_VERSION) {
    throw new Error(`Attribution ${value} can no longer be computed. The current version is ${CANONICAL_ATTRIBUTION_MODEL_VERSION}.`);
  }

  return CANONICAL_ATTRIBUTION_MODEL_VERSION;
}

function resolveIdentityUserId(event: StoredConversionEvent) {
  return readString(event.profileId, 191)
    || readString(event.purchase?.profileId, 191)
    || null;
}

function resolveTouchSource(event: StoredConversionEvent) {
  const touch = event.attributionTouch || null;
  const eventMetadata = readRecord(event.metadata);
  const touchMetadata = readRecord(touch?.metadata);

  if (event.domain === 'community') {
    return normalizeSource(event.sourcePlatform)
      || normalizeSource(touch?.sourcePlatform)
      || normalizeSource(touch?.source)
      || normalizeSource(readStringFromRecord(eventMetadata, ['provider', 'source', 'sourcePlatform']))
      || 'community';
  }

  return normalizeSource(touch?.sourcePlatform)
    || normalizeSource(touch?.source)
    || normalizeSource(event.sourcePlatform)
    || normalizeSource(readStringFromRecord(touchMetadata, ['provider', 'source', 'sourcePlatform']))
    || normalizeSource(readStringFromRecord(eventMetadata, ['provider', 'source', 'sourcePlatform']));
}

function resolveTouchCampaignId(event: StoredConversionEvent) {
  const touch = event.attributionTouch || null;
  const rawParams = readRecord(touch?.rawParams);
  const touchMetadata = readRecord(touch?.metadata);
  const eventMetadata = readRecord(event.metadata);

  return readString(touch?.externalCampaignId, 191)
    || readStringFromRecord(rawParams, CAMPAIGN_ID_KEYS)
    || readStringFromRecord(touchMetadata, CAMPAIGN_ID_KEYS)
    || readStringFromRecord(eventMetadata, CAMPAIGN_ID_KEYS);
}

function resolveTouchAdId(event: StoredConversionEvent) {
  const touch = event.attributionTouch || null;
  const rawParams = readRecord(touch?.rawParams);
  const touchMetadata = readRecord(touch?.metadata);
  const eventMetadata = readRecord(event.metadata);

  return readString(touch?.adId, 191)
    || readStringFromRecord(rawParams, AD_ID_KEYS)
    || readStringFromRecord(touchMetadata, AD_ID_KEYS)
    || readStringFromRecord(eventMetadata, AD_ID_KEYS);
}

const AD_ACCOUNT_ID_KEYS = ['adAccountId', 'ad_account_id'];
const AD_PLATFORM_KEYS = ['adPlatform', 'ad_platform'];

const CLICK_ID_PLATFORMS: Array<[key: 'gclid' | 'fbclid' | 'ttclid' | 'li_fat_id', platform: AdPlatformSlug]> = [
  ['gclid', 'google'], ['fbclid', 'meta'], ['ttclid', 'tiktok'], ['li_fat_id', 'linkedin'],
];

function readClickId(event: StoredConversionEvent, key: string) {
  const touch = event.attributionTouch as Record<string, unknown> | null | undefined;
  return readString(touch?.[key]) || readStringFromRecord(readRecord(touch?.rawParams), [key, `latest_${key}`]);
}

function touchRecords(event: StoredConversionEvent) {
  return [readRecord(event.attributionTouch?.metadata), readRecord(event.attributionTouch?.rawParams), readRecord(event.metadata)];
}

/** "web" or "telegram" says where the person arrived. This says which ad platform sent them, if any did. */
function resolveAdPlatform(event: StoredConversionEvent): AdPlatformSlug | null {
  const records = touchRecords(event);
  const names = [
    ...records.map((record) => readStringFromRecord(record, AD_PLATFORM_KEYS)),
    event.attributionTouch?.sourcePlatform,
    event.attributionTouch?.source,
    event.sourcePlatform,
    ...records.map((record) => readStringFromRecord(record, ['provider', 'source', 'sourcePlatform'])),
  ];
  for (const name of names) {
    const platform = AD_PLATFORM_ALIASES[normalizeSource(name) || ''];
    if (platform) return platform;
  }
  return CLICK_ID_PLATFORMS.find(([key]) => readClickId(event, key))?.[1] || null;
}

function resolveAdAccountId(event: StoredConversionEvent) {
  return touchRecords(event).map((record) => readStringFromRecord(record, AD_ACCOUNT_ID_KEYS)).find(Boolean) || null;
}

export function normalizeAdPulseEventForAttribution(event: StoredConversionEvent): NormalizedAttributionEvent | null {
  const projectId = resolveProjectId(event);
  const workspaceId = resolveWorkspaceId(event);
  const userId = resolveIdentityUserId(event);
  const type = normalizeEventType(event);

  if (!projectId || !workspaceId || !userId || !type) {
    return null;
  }

  const campaignId = resolveTouchCampaignId(event);
  const adId = resolveTouchAdId(event);
  const touch = event.attributionTouch || null;

  return {
    id: event.id,
    projectId,
    workspaceId,
    userId,
    type,
    source: resolveTouchSource(event),
    adPlatform: resolveAdPlatform(event),
    adAccountId: resolveAdAccountId(event),
    campaignId,
    adId,
    isClick: isAdLinkClick({
      type,
      eventType: event.type,
      sourceType: touch?.sourceType,
      hasClickId: [...CLICK_ID_PLATFORMS.map(([key]) => key), 'msclkid'].some((key) => readClickId(event, key)),
      hasAdIdentity: Boolean(campaignId || adId || readString(touch?.adSetId)
        || readStringFromRecord(readRecord(touch?.rawParams), ['adset_id', 'fb_adset_id', 'latest_adset_id'])),
      hasCampaignTag: Boolean(readString(touch?.campaign)),
    }),
    timestamp: event.occurredAt,
    metadata: mergeMetadata(event.metadata, event.rawPayload, event.attributionTouch?.metadata),
    touchpointId: event.attributionTouch?.id || null,
    isSystemEvent: isSystemEvent(event),
  };
}

/** The window includes its first instant and excludes the purchase itself. */
function isEligibleTouchpoint(event: StoredConversionEvent, normalized: NormalizedAttributionEvent, lookbackStart: Date, conversionTime: Date) {
  const touchSourceType = event.attributionTouch?.sourceType?.trim().toLowerCase() || '';
  return !normalized.isSystemEvent
    && normalized.type !== 'purchase'
    && normalized.timestamp.getTime() >= lookbackStart.getTime()
    && normalized.timestamp.getTime() < conversionTime.getTime()
    && touchSourceType !== 'checkout_context'
    && Boolean(normalized.source || normalized.campaignId || normalized.adId || normalized.touchpointId);
}

function normalizeAttributionModelName(value: string) {
  return value.trim().toLowerCase();
}

function resolveAttributionModel(value: string | null | undefined): AttributionModel {
  const normalized = value ? normalizeAttributionModelName(value) : CANONICAL_ATTRIBUTION_MODEL;
  return supportedAttributionModelSet.has(normalized)
    ? normalized as AttributionModel
    : CANONICAL_ATTRIBUTION_MODEL;
}

function resolveAttributionModels(options: RecomputeOptions): AttributionModel[] {
  const requestedModels = options.attributionModels?.length
    ? options.attributionModels
    : [options.attributionModel || CANONICAL_ATTRIBUTION_MODEL];
  const attributionModels = Array.from(new Set(requestedModels.map(resolveAttributionModel)));

  return attributionModels.length > 0 ? attributionModels : [CANONICAL_ATTRIBUTION_MODEL];
}

function resolveConversionRevenue(conversionEvent: StoredConversionEvent) {
  const metadata = readRecord(conversionEvent.metadata);
  const rawPayload = readRecord(conversionEvent.rawPayload);
  const amount = readMoney(conversionEvent.purchase?.amount)
    ?? readMoney(metadata?.amount)
    ?? readMoney(metadata?.revenue)
    ?? readMoney(rawPayload?.amount)
    ?? readMoney(rawPayload?.revenue)
    ?? new MoneyDecimal(0);
  const currency = normalizeCurrency(conversionEvent.purchase?.currency)
    || normalizeCurrency(metadata?.currency)
    || normalizeCurrency(rawPayload?.currency)
    || 'EUR';

  return { amount, currency };
}

type StoredAttribution = Prisma.AttributedConversionGetPayload<{ include: { credits: true } }>;

const readTime = (value: Date | null) => value?.getTime() ?? null;
const readAmount = (value: Prisma.Decimal | number | string, decimals: number) => new MoneyDecimal(value).toDecimalPlaces(decimals).toFixed();

/** Everything a write would store, so an unchanged result needs no write. */
function attributionFingerprint(result: Omit<CanonicalAttributionResult, 'revenueAmount' | 'credits'> & {
  revenueAmount: Prisma.Decimal | number;
  credits: Array<Omit<AttributionCredit, 'share' | 'revenueAmount'> & { share: Prisma.Decimal | string; revenueAmount: Prisma.Decimal | string }>;
}) {
  return JSON.stringify([
    result.projectId, result.workspaceId, result.userId, readAmount(result.revenueAmount, PURCHASE_AMOUNT_DECIMALS), result.currency, result.source,
    result.campaignId, result.adId, result.touchpointId, readTime(result.conversionTime), readTime(result.attributedTouchTime),
    result.attributionWindowDays,
    [...result.credits].sort((left, right) => left.position - right.position).map((credit) => [
      credit.position, credit.touchpointId, credit.source, credit.adPlatform, credit.adAccountId, credit.campaignId, credit.adId,
      readTime(credit.touchTime), readAmount(credit.share, 12), readAmount(credit.revenueAmount, PURCHASE_AMOUNT_DECIMALS),
    ]),
  ]);
}

const attributionKey = (result: Pick<CanonicalAttributionResult, 'conversionEventId' | 'attributionModel' | 'attributionModelVersion'>) =>
  JSON.stringify([result.conversionEventId, result.attributionModel, result.attributionModelVersion]);

export const conversionEventFilter: Prisma.AdPulseEventWhereInput[] = [
  { type: { in: Array.from(CONVERSION_EVENT_TYPES) } },
  { domain: 'payment' },
  { purchaseId: { not: null } },
];

/**
 * The rules alone, without a database: what every model says about one conversion. `events` are the other events of the
 * same profile in the same workspace, oldest first. Events outside the window are ignored.
 */
export function attributeConversion(
  conversionEvent: StoredConversionEvent,
  events: StoredConversionEvent[],
  { attributionModels, attributionWindowDays = DEFAULT_ATTRIBUTION_WINDOW_DAYS }: { attributionModels: readonly AttributionModel[]; attributionWindowDays?: number },
): CanonicalAttributionResult[] {
  const normalizedConversion = normalizeAdPulseEventForAttribution(conversionEvent);
  if (!normalizedConversion || normalizedConversion.type !== 'purchase') return [];
  const conversionTime = conversionEvent.purchase?.occurredAt || conversionEvent.occurredAt;
  const lookbackStart = subtractDays(conversionTime, attributionWindowDays);
  const interactions = mergeInteractions(events
    .map((event) => ({ event, normalized: normalizeAdPulseEventForAttribution(event) }))
    .filter((entry): entry is { event: StoredConversionEvent; normalized: NormalizedAttributionEvent } => Boolean(entry.normalized))
    .filter(({ event, normalized }) => isEligibleTouchpoint(event, normalized, lookbackStart, conversionTime))
    .map(({ normalized }): AttributionInteraction => normalized));
  const revenue = resolveConversionRevenue(conversionEvent);

  return attributionModels.map((attributionModel) => {
    const credits = buildAttributionCredits(selectInteractions(attributionModel, interactions), revenue.amount);
    // The header keeps one winner. A conversion shared by several interactions has none.
    const winner = credits.length === 1 ? credits[0] : null;
    return {
      conversionEventId: conversionEvent.id,
      projectId: normalizedConversion.projectId,
      workspaceId: normalizedConversion.workspaceId,
      userId: normalizedConversion.userId,
      source: winner?.source || 'multi_touch',
      campaignId: winner?.campaignId || null,
      adId: winner?.adId || null,
      touchpointId: winner?.touchpointId || null,
      conversionTime,
      attributedTouchTime: winner?.touchTime || null,
      revenueAmount: revenue.amount,
      currency: revenue.currency,
      attributionModel,
      attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
      attributionWindowDays,
      credits,
    };
  });
}

export class CanonicalAttributionService {
  async computeAttributionForConversion(
    conversionEventOrId: string | StoredConversionEvent,
    options: ComputeOptions = {},
  ): Promise<CanonicalAttributionResult | null> {
    const requestedWorkspaceId = options.workspaceId ? readString(options.workspaceId, 191) : null;
    if (typeof conversionEventOrId === 'string' && !requestedWorkspaceId) {
      throw new Error('workspaceId is required to compute attribution for a conversion id');
    }

    const conversionEvent = typeof conversionEventOrId === 'string'
      ? await this.loadConversionEvent(conversionEventOrId, requestedWorkspaceId!)
      : conversionEventOrId;

    if (!conversionEvent) {
      return null;
    }

    const [result] = await this.resolveAttribution(conversionEvent, [resolveAttributionModel(options.attributionModel)], {
      ...options,
      workspaceId: requestedWorkspaceId || undefined,
    });
    if (!result) return null;

    await commitWithLease(prisma, (tx) => this.writeAttributedConversion(tx, result));
    return result;
  }

  /** Reads the interactions once and applies every model to them. It writes nothing. */
  private async resolveAttribution(
    conversionEvent: StoredConversionEvent,
    attributionModels: AttributionModel[],
    options: ComputeOptions,
  ): Promise<CanonicalAttributionResult[]> {
    const conversionWorkspaceId = resolveWorkspaceId(conversionEvent);
    if (!conversionWorkspaceId || options.workspaceId && options.workspaceId !== conversionWorkspaceId) {
      return [];
    }

    const normalizedConversion = normalizeAdPulseEventForAttribution(conversionEvent);
    if (!normalizedConversion || normalizedConversion.type !== 'purchase') {
      return [];
    }

    const attributionWindowDays = options.attributionWindowDays || DEFAULT_ATTRIBUTION_WINDOW_DAYS;
    requireCurrentVersion(options.attributionModelVersion);
    const conversionTime = conversionEvent.purchase?.occurredAt || conversionEvent.occurredAt;
    const lookbackStart = subtractDays(conversionTime, attributionWindowDays);
    const events = await this.loadUserEventsForWindow({
      projectId: normalizedConversion.projectId,
      workspaceId: normalizedConversion.workspaceId,
      profileId: conversionEvent.profileId || conversionEvent.purchase?.profileId || null,
      lookbackStart,
      conversionTime,
      conversionEventId: conversionEvent.id,
    });
    return attributeConversion(conversionEvent, events, { attributionModels, attributionWindowDays });
  }

  async recomputeAttribution(projectId: string, fromDate: string | Date, options: WorkspaceScopedOptions): Promise<AttributionRecomputeResult> {
    const workspaceId = requireWorkspaceId(options.workspaceId, 'recompute attribution');
    const conversionTime = parseDate(fromDate);
    const attributionModels = resolveAttributionModels(options);
    const scopedOptions = { ...options, workspaceId };

    if (attributionModels.length > 1) {
      const modelResults = [];
      let deleted = 0;
      let processed = 0;
      let attributed = 0;
      let direct = 0;

      for (const attributionModel of attributionModels) {
        const result: AttributionRecomputeResult = await this.recomputeAttribution(projectId, conversionTime, {
          ...scopedOptions,
          attributionModel,
          attributionModels: undefined,
        });
        modelResults.push({ attributionModel, ...result });
        deleted += result.deleted;
        processed += result.processed;
        attributed += result.attributed;
        direct += result.direct;
      }

      return { deleted, processed, attributed, direct, models: modelResults };
    }

    const attributionModel = attributionModels[0] || CANONICAL_ATTRIBUTION_MODEL;
    const attributionModelVersion = requireCurrentVersion(options.attributionModelVersion);
    const deleted = await commitWithLease(prisma, (tx) => tx.attributedConversion.deleteMany({
      where: {
        projectId,
        workspaceId,
        attributionModel,
        attributionModelVersion,
        conversionTime: { gte: conversionTime },
      },
    }));
    const processed = await this.processConversions({
      projectId,
      workspaceId,
      signal: options.signal,
      fromDate: conversionTime,
      batchSize: options.batchSize,
      attributionWindowDays: options.attributionWindowDays,
      attributionModel,
      attributionModelVersion,
    });

    return {
      deleted: deleted.count,
      processed: processed.processed,
      attributed: processed.attributed,
      direct: processed.direct,
    };
  }

  async processPendingConversions(options: WorkspaceScopedOptions & { projectId?: string; lateArrivalLookbackDays?: number }) {
    const workspaceId = requireWorkspaceId(options.workspaceId, 'process pending conversions');
    const lateArrivalLookbackDays = options.lateArrivalLookbackDays || options.attributionWindowDays || DEFAULT_ATTRIBUTION_WINDOW_DAYS;
    const attributionModels = resolveAttributionModels(options);
    const scopedOptions = { ...options, workspaceId };

    if (attributionModels.length > 1) {
      return this.processConversionsForModels({
        ...scopedOptions,
        attributionModels,
        fromDate: subtractDays(new Date(), lateArrivalLookbackDays),
      });
    }

    return this.processConversions({
      ...scopedOptions,
      attributionModel: attributionModels[0],
      fromDate: subtractDays(new Date(), lateArrivalLookbackDays),
    });
  }

  /** Adds current-version results for past conversions. It never deletes, and it does not touch other versions. */
  async backfillConversions(options: WorkspaceScopedOptions & { fromDate: Date; toDate: Date }) {
    return this.processConversionsForModels({
      ...options,
      workspaceId: requireWorkspaceId(options.workspaceId, 'backfill attribution'),
      attributionModels: resolveAttributionModels(options),
    });
  }

  private async loadConversionEvent(conversionEventId: string, workspaceId: string): Promise<StoredConversionEvent | null> {
    return prisma.adPulseEvent.findFirst({
      where: { id: conversionEventId, workspaceId },
      include: {
        purchase: true,
        attributionTouch: true,
      },
    }) as Promise<StoredConversionEvent | null>;
  }

  private async loadUserEventsForWindow(input: {
    projectId: string;
    workspaceId: string;
    profileId: string | null;
    lookbackStart: Date;
    conversionTime: Date;
    conversionEventId: string;
  }): Promise<StoredConversionEvent[]> {
    if (!input.profileId) {
      return [];
    }

    return prisma.adPulseEvent.findMany({
      where: {
        id: { not: input.conversionEventId },
        workspaceId: input.workspaceId,
        profileId: input.profileId,
        OR: [
          { tenantId: input.projectId },
          { userId: input.projectId },
        ],
        occurredAt: {
          gte: input.lookbackStart,
          lt: input.conversionTime,
        },
      },
      include: {
        attributionTouch: true,
      },
      orderBy: [
        { occurredAt: 'asc' },
        { id: 'asc' },
      ],
    }) as Promise<StoredConversionEvent[]>;
  }

  private async writeAttributedConversion(tx: Prisma.TransactionClient, result: CanonicalAttributionResult) {
    const data = {
      projectId: result.projectId,
      workspaceId: result.workspaceId,
      userId: result.userId,
      conversionEventId: result.conversionEventId,
      revenueAmount: result.revenueAmount,
      currency: result.currency,
      attributionModel: result.attributionModel,
      attributionModelVersion: result.attributionModelVersion,
      source: result.source,
      campaignId: result.campaignId,
      adId: result.adId,
      touchpointId: result.touchpointId,
      conversionTime: result.conversionTime,
      attributedTouchTime: result.attributedTouchTime,
      attributionWindowDays: result.attributionWindowDays,
    };

    await tx.attributedConversion.upsert({
      where: {
        conversionEventId_attributionModel_attributionModelVersion: {
          conversionEventId: result.conversionEventId,
          attributionModel: result.attributionModel,
          attributionModelVersion: result.attributionModelVersion,
        },
      },
      create: { ...data, credits: { create: result.credits } },
      update: { ...data, credits: { deleteMany: {}, create: result.credits } },
    });
  }

  /** The stored results for one page of conversions, by conversion, model and version. */
  private async loadStoredAttribution(conversions: StoredConversionEvent[], attributionModels: AttributionModel[], attributionModelVersion: string) {
    const stored: StoredAttribution[] = await prisma.attributedConversion.findMany({
      where: {
        conversionEventId: { in: conversions.map(({ id }) => id) },
        attributionModel: { in: attributionModels },
        attributionModelVersion,
      },
      include: { credits: true },
    });
    return new Map(stored.map((row) => [attributionKey(row), attributionFingerprint(row as Parameters<typeof attributionFingerprint>[0])]));
  }

  private async processConversions(options: WorkspaceScopedOptions & { projectId?: string; fromDate: Date }) {
    const { processed, attributed, direct } = await this.processConversionsForModels({
      ...options,
      attributionModels: [resolveAttributionModel(options.attributionModel)],
    });
    return { processed, attributed, direct };
  }

  private async processConversionsForModels(options: Omit<WorkspaceScopedOptions, 'attributionModels'> & { projectId?: string; fromDate: Date; attributionModels: AttributionModel[] }) {
    const { attributionModels, signal } = options;
    const batchSize = options.batchSize || 100;
    const attributionModelVersion = requireCurrentVersion(options.attributionModelVersion);
    const totals = new Map(attributionModels.map((model) => [model as string, { processed: 0, attributed: 0, direct: 0 }]));
    let cursor: string | undefined;

    for (;;) {
      signal?.throwIfAborted();
      const conversions = await prisma.adPulseEvent.findMany({
        where: {
          workspaceId: options.workspaceId,
          occurredAt: { gte: options.fromDate, ...(options.toDate ? { lt: options.toDate } : {}) },
          AND: [
            {
              OR: conversionEventFilter,
            },
            ...(options.projectId ? [{
              OR: [
                { tenantId: options.projectId },
                { userId: options.projectId },
              ],
            }] : []),
          ],
        },
        include: {
          purchase: true,
          attributionTouch: true,
        },
        orderBy: [
          { occurredAt: 'asc' },
          { id: 'asc' },
        ],
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      }) as StoredConversionEvent[];

      if (conversions.length === 0) {
        break;
      }

      signal?.throwIfAborted();
      const stored = await this.loadStoredAttribution(conversions, attributionModels, attributionModelVersion);

      for (const conversion of conversions) {
        signal?.throwIfAborted();
        const results = await this.resolveAttribution(conversion, attributionModels, options);
        const changed = results.filter((result) => stored.get(attributionKey(result)) !== attributionFingerprint(result));
        if (changed.length > 0) {
          signal?.throwIfAborted();
          // Two recomputations of one workspace write the same rows, and both arrive at the same result.
          await retryDatabaseConflicts(() => commitWithLease(prisma, async (tx) => {
            for (const result of changed) await this.writeAttributedConversion(tx, result);
          }), signal);
        }

        results.forEach((result) => {
          const total = totals.get(result.attributionModel)!;
          total.processed += 1;
          total[result.source === 'direct' ? 'direct' : 'attributed'] += 1;
        });
      }

      cursor = conversions.at(-1)?.id;
      if (conversions.length < batchSize) {
        break;
      }
    }

    const models = attributionModels.map((attributionModel) => ({ attributionModel, ...totals.get(attributionModel)! }));
    const sum = (field: keyof AttributionProcessResult) => models.reduce((total, model) => total + model[field], 0);
    return { processed: sum('processed'), attributed: sum('attributed'), direct: sum('direct'), models };
  }
}

export const canonicalAttributionService = new CanonicalAttributionService();
