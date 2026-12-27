import { attributionReferrer, reportingLandingPath } from '../../../lib/attributionPrivacy';
import { Prisma, SmartLinkPageCtaType, SmartLinkPageStatus, SmartLinkPageTrafficMode, SmartLinkPageVariantStatus } from '../../../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { ConflictError, BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { inferSmartLinkDevice, safeRecordSmartLinkPageEvent } from './smartLinkPageEventsService';
import {
  assertAllowedPublicTrackingEvent,
  createSmartLinkVisitProof,
  isValidSmartLinkVisitProof,
} from './smartLinkPublicTracking';
import { buildSmartLinkPageTemplate, hasUnchangedEditorPrompt, isPlaceholderDestination, listSmartLinkPageTemplates } from './smartLinkPagesTemplates';
import { withAllocatedPageSlug, withPageSlugUpdate } from './smartLinkPageSlug';
import { buildPublicTrackingProfile } from './smartLinkTrackingProfilesService';
import type {
  SmartLinkPageAnalyticsMetricRow,
  SmartLinkPageAnalyticsResponse,
  SmartLinkPageBlock,
  SmartLinkPageCtaResponse,
  SmartLinkPageCtaTypeSlug,
  SmartLinkPageDetailResponse,
  SmartLinkPageListItemResponse,
  SmartLinkPageStatusSlug,
  SmartLinkPageTrafficModeSlug,
  SmartLinkPageTemplateResponse,
  SmartLinkPageVariantResponse,
  SmartLinkPageVariantStatusSlug,
  SmartLinkPublicRenderResponse,
} from './smartLinkPagesTypes';
import {
  appendSmartLinkAttributionParams,
  assertAllowedSmartLinkDestinationUrl,
  assertAllowedSmartLinkImageUrl,
  buildSmartLinkPublicUrl,
  buildSmartLinkRedirectUrl,
  buildSmartLinkTrackingWebhookUrl,
  extractAttributionFromUrl,
  trackingTokenDigest,
  TRACKING_TOKEN_DIGEST_PREFIX,
  generateSmartLinkClickId,
  generateTrackingToken,
  hashIpAddress,
  isLikelyAutomatedSmartLinkUserAgent,
  normalizeSlug,
  requiresSmartLinkDestinationAllowlist,
  sanitizeOptionalText,
  selectWeightedVariant,
} from './smartLinkPagesUtils';
import { splitConvertedAmount } from '../attribution/attributionCredits';
import { buildFxRateLookupKey, FxRateService, type FxRateResolution } from '../money/fxRateService';
import { convertPaymentAmount, MoneyDecimal } from '../money/paymentMoney';
import { buildMissingFxRateWarnings, buildProvisionalFxRateWarnings, type MissingFxRateWarningInput } from '../reportContract/reportDataWarnings';
import { normalizeCurrency } from '../money/reportCurrency';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { assertActiveWorkspaceSubscription, hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import {
  buildTelegramBotDeepLink,
  isValidTelegramUsername,
  normalizeTelegramUsername,
} from '../providers/telegramBots';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  SOURCE_ATTRIBUTION_MODEL,
  SUPPORTED_ATTRIBUTION_MODELS,
} from '../attribution/attributionModels';

type SaveSmartLinkPageInput = {
  revision: number;
  name?: string;
  slug?: string;
  status?: SmartLinkPageStatusSlug;
  trackingProfileId?: string | null;
  trafficMode?: SmartLinkPageTrafficModeSlug;
  preserveQueryParams?: boolean;
  appendAdpulseClickId?: boolean;
  variants?: Array<{
    id?: string;
    name?: string;
    status?: SmartLinkPageVariantStatusSlug;
    trafficWeight?: number;
    content?: SmartLinkPageBlock[];
    ctas?: Array<{
      id?: string;
      label?: string;
      type?: SmartLinkPageCtaTypeSlug;
      destinationUrl?: string;
      trackingEnabled?: boolean;
      appendUtmParams?: boolean;
      openInNewTab?: boolean;
    }>;
  }>;
};

type RenderSmartLinkPageInput = {
  pageSlug: string;
  visitorId: string;
  sessionId?: string | null;
  selectedVariantId?: string | null;
  currentUrl: string;
  referrer?: string | null;
  userAgent?: string | null;
  ipAddress?: string | undefined;
  trackingAllowed?: boolean;
};

type ConsumeTrackingTokenInput = {
  token: string;
  eventType: string;
  sourcePlatform: string;
  occurredAt?: string | null;
  eventId?: string | null;
  externalUserId?: string | null;
  externalSourceId?: string | null;
};

type MessagingDestinationProvider = 'telegram' | 'whatsapp_business' | 'instagram_messaging' | 'facebook_messenger';

type LoadedSmartLinkPage = Prisma.SmartLinkPageGetPayload<{
  include: {
    trackingProfile: {
      include: {
        providers: true;
      };
    };
    variants: {
      include: {
        ctas: true;
      };
    };
  };
}>;

type LoadedTrackingToken = Prisma.SmartLinkTrackingTokenGetPayload<{
  include: {
    cta: true;
    page: true;
    variant: true;
    visit: true;
  };
}>;

const pageStatusDbToSlug: Record<SmartLinkPageStatus, SmartLinkPageStatusSlug> = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
};

const pageStatusSlugToDb: Record<SmartLinkPageStatusSlug, SmartLinkPageStatus> = {
  draft: 'DRAFT',
  published: 'PUBLISHED',
  archived: 'ARCHIVED',
};

const variantStatusDbToSlug: Record<SmartLinkPageVariantStatus, SmartLinkPageVariantStatusSlug> = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
};

const variantStatusSlugToDb: Record<SmartLinkPageVariantStatusSlug, SmartLinkPageVariantStatus> = {
  draft: 'DRAFT',
  active: 'ACTIVE',
  archived: 'ARCHIVED',
};

const trafficModeDbToSlug: Record<SmartLinkPageTrafficMode, SmartLinkPageTrafficModeSlug> = {
  SINGLE: 'single',
  AB_TEST: 'ab_test',
  SMART_ROUTING: 'smart_routing',
};

const trafficModeSlugToDb: Record<SmartLinkPageTrafficModeSlug, SmartLinkPageTrafficMode> = {
  single: 'SINGLE',
  ab_test: 'AB_TEST',
  smart_routing: 'SMART_ROUTING',
};

function mapTrafficMode(value: SmartLinkPageTrafficMode | null | undefined): SmartLinkPageTrafficModeSlug {
  return trafficModeDbToSlug[value || 'SINGLE'];
}

function pageUsesWeightedVariantAssignment(page: { trafficMode?: SmartLinkPageTrafficMode | null; variants: Array<{ id: string }> }) {
  const mode = page.trafficMode || (page.variants.length > 1 ? 'AB_TEST' : 'SINGLE');
  return mode !== 'SINGLE';
}

const ctaTypeDbToSlug: Record<SmartLinkPageCtaType, SmartLinkPageCtaTypeSlug> = {
  TELEGRAM_BOT: 'telegram_bot',
  EXTERNAL_URL: 'external_url',
  DISCORD_INVITE: 'discord_invite',
  WHATSAPP: 'whatsapp',
  SLACK: 'slack',
  APP_STORE: 'app_store',
  GOOGLE_PLAY: 'google_play',
  EMAIL: 'email',
  PHONE: 'phone',
  CUSTOM_REDIRECT: 'custom_redirect',
};

const ctaTypeSlugToDb: Record<SmartLinkPageCtaTypeSlug, SmartLinkPageCtaType> = {
  telegram_bot: 'TELEGRAM_BOT',
  external_url: 'EXTERNAL_URL',
  discord_invite: 'DISCORD_INVITE',
  whatsapp: 'WHATSAPP',
  slack: 'SLACK',
  app_store: 'APP_STORE',
  google_play: 'GOOGLE_PLAY',
  email: 'EMAIL',
  phone: 'PHONE',
  custom_redirect: 'CUSTOM_REDIRECT',
};

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value == null ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

function requireStoredWorkspaceId(workspaceId: string | null | undefined) {
  if (!workspaceId) {
    throw new NotFoundError('Published Smart Link Page not found');
  }

  return workspaceId;
}

function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function sanitizeBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitizeTrafficWeight(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 100;
  }

  return Math.max(1, Math.min(10000, Math.round(value)));
}

function buildUniqueLabelMap<T extends { id: string }>(items: T[]) {
  return new Map(items.map((item) => [item.id, item]));
}

function uniqueValues(values: string[]) {
  return Array.from(new Set(values));
}

function ensureTemplateExists(templateId: string) {
  const template = listSmartLinkPageTemplates().find((item) => item.id === templateId);
  if (!template) {
    throw new BadRequestError('Unknown Smart Link Page template');
  }
  return template;
}

function normalizePageName(value: unknown, fallback = 'Untitled page') {
  return sanitizeOptionalText(value, 140) || fallback;
}

function normalizeVariantName(value: unknown, fallback = 'Variant') {
  return sanitizeOptionalText(value, 140) || fallback;
}

function normalizeCtaLabel(value: unknown, fallback = 'Continue') {
  return sanitizeOptionalText(value, 120) || fallback;
}

function normalizeTelegramBotUrl(destinationUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(destinationUrl);
  } catch {
    throw new BadRequestError('Telegram destination must be a valid URL');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 't.me' && hostname !== 'telegram.me') {
    throw new BadRequestError('Telegram destination must point to t.me');
  }

  const username = normalizeTelegramUsername(`${parsed.hostname}${parsed.pathname}`);
  if (!isValidTelegramUsername(username)) {
    throw new BadRequestError('Telegram destination must point to a valid bot username');
  }

  return `https://t.me/${username.replace(/^@/, '')}`;
}

function normalizeEmailDestination(value: string) {
  const emailValue = value.startsWith('mailto:') ? value.slice('mailto:'.length) : value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
    throw new BadRequestError('Email destination must be a valid email address or mailto URL');
  }

  return `mailto:${emailValue}`;
}

function normalizePhoneDestination(value: string) {
  const phoneValue = value.startsWith('tel:') ? value.slice('tel:'.length) : value;
  const normalized = phoneValue.replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]{5,20}$/.test(normalized)) {
    throw new BadRequestError('Phone destination must be a valid phone number or tel URL');
  }

  return `tel:${normalized}`;
}

function normalizeWhatsAppDestination(value: string) {
  if (/^\+?[0-9\s().-]{5,25}$/.test(value)) {
    const phone = value.replace(/[^0-9]/g, '');
    if (!/^\d{5,20}$/.test(phone)) {
      throw new BadRequestError('WhatsApp destination must be a phone number or valid http or https URL');
    }
    return `https://wa.me/${phone}`;
  }

  try {
    return assertAllowedSmartLinkDestinationUrl(value).toString();
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('CTA ')
      ? error.message
      : 'WhatsApp destination must be a phone number or valid http or https URL';
    throw new BadRequestError(message);
  }
}

function appendWhatsAppSourceToken(destinationUrl: string, token: string) {
  const parsed = new URL(destinationUrl);
  const existingText = parsed.searchParams.get('text')?.trim();
  const tokenText = `Ref: ap=${token}`;
  parsed.searchParams.set('text', existingText ? `${existingText}\n\n${tokenText}` : tokenText);
  return parsed.toString();
}

function inferMessagingDestinationProvider(ctaType: SmartLinkPageCtaType, destinationUrl: string): MessagingDestinationProvider | null {
  if (ctaType === 'TELEGRAM_BOT') {
    return 'telegram';
  }
  if (ctaType === 'WHATSAPP') {
    return 'whatsapp_business';
  }

  let parsed: URL;
  try {
    parsed = new URL(destinationUrl);
  } catch {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (hostname === 'wa.me' || hostname === 'api.whatsapp.com' || hostname.endsWith('.whatsapp.com')) {
    return 'whatsapp_business';
  }
  if (hostname === 'm.me' || hostname.endsWith('.m.me') || hostname === 'messenger.com' || hostname.endsWith('.messenger.com')) {
    return 'facebook_messenger';
  }
  if (hostname === 'instagram.com' || hostname.endsWith('.instagram.com')) {
    return 'instagram_messaging';
  }

  return null;
}

function appendMessagingSourceToken(destinationUrl: string, provider: MessagingDestinationProvider, token: string) {
  if (provider === 'telegram') {
    const username = normalizeTelegramUsername(destinationUrl).replace(/^@/, '');
    return buildTelegramBotDeepLink(username, token);
  }
  if (provider === 'whatsapp_business') {
    return appendWhatsAppSourceToken(destinationUrl, token);
  }

  const parsed = new URL(destinationUrl);
  const existingMessengerRef = parsed.searchParams.get('ref');
  if (provider === 'facebook_messenger' && existingMessengerRef && existingMessengerRef !== token && !parsed.searchParams.has('adpulse_original_ref')) {
    parsed.searchParams.set('adpulse_original_ref', existingMessengerRef);
  }
  if (provider === 'facebook_messenger') {
    parsed.searchParams.set('ref', token);
  }
  parsed.searchParams.set('adpulse_click_id', token);
  parsed.searchParams.set('source_token', token);
  return parsed.toString();
}

function normalizeDestinationUrl(type: SmartLinkPageCtaTypeSlug, destinationUrl: unknown, options?: { draft?: boolean }) {
  const normalized = sanitizeOptionalText(destinationUrl, 2000);
  if (!normalized) {
    throw new BadRequestError('CTA destination URL is required');
  }

  if (type === 'telegram_bot') {
    return normalizeTelegramBotUrl(normalized);
  }

  if (type === 'email') {
    return normalizeEmailDestination(normalized);
  }

  if (type === 'phone') {
    return normalizePhoneDestination(normalized);
  }

  if (type === 'whatsapp') {
    return normalizeWhatsAppDestination(normalized);
  }

  try {
    return assertAllowedSmartLinkDestinationUrl(normalized, options).toString();
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : 'CTA destination URL must be a valid http or https URL');
  }
}

function buildPublicVariantResponse(selectedVariant: LoadedSmartLinkPage['variants'][number], visitId?: string | null) {
  return {
    id: selectedVariant.id,
    name: selectedVariant.name,
    content: Array.isArray(selectedVariant.contentJson) ? selectedVariant.contentJson as unknown as SmartLinkPageBlock[] : [],
    ctas: selectedVariant.ctas.map((cta) => ({
      id: cta.id,
      label: cta.label,
      type: ctaTypeDbToSlug[cta.type],
      redirectUrl: buildSmartLinkRedirectUrl(cta.id, visitId),
      openInNewTab: cta.openInNewTab,
    })),
  };
}

function assertStoredDestinationIsAllowed(destinationUrl: string) {
  try {
    return assertAllowedSmartLinkDestinationUrl(destinationUrl).toString();
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : 'CTA destination URL is not allowed');
  }
}

function normalizeBlockId(value: unknown) {
  return sanitizeOptionalText(value, 80) || randomUUID();
}

function normalizeBlocks(input: unknown, validCtaIds: Set<string>, options?: { strict?: boolean; allowEmptyHeadline?: boolean }): SmartLinkPageBlock[] {
  if (!Array.isArray(input)) {
    return [];
  }

  return input.flatMap((block, index): SmartLinkPageBlock[] => {
    const fail = (message: string) => {
      if (options?.strict) {
        throw new BadRequestError(`Block ${index + 1}: ${message}`);
      }

      return [] as SmartLinkPageBlock[];
    };

    if (!block || typeof block !== 'object' || Array.isArray(block)) {
      return fail('Block payload is invalid');
    }

    const record = block as Record<string, unknown>;
    const id = normalizeBlockId(record.id);

    if (record.type === 'hero') {
      const title = sanitizeOptionalText(record.title, 240);
      if (!title && !options?.allowEmptyHeadline) {
        return fail('Hero title is required');
      }

      const primaryCtaId = sanitizeOptionalText(record.primaryCtaId, 80);
      const secondaryCtaId = sanitizeOptionalText(record.secondaryCtaId, 80);
      if (options?.strict && primaryCtaId && !validCtaIds.has(primaryCtaId)) {
        return fail('Hero primary CTA must reference an existing CTA');
      }
      if (options?.strict && secondaryCtaId && !validCtaIds.has(secondaryCtaId)) {
        return fail('Hero secondary CTA must reference an existing CTA');
      }
      return [{
        id,
        type: 'hero',
        eyebrow: sanitizeOptionalText(record.eyebrow, 120) || undefined,
        title: title || '',
        subtitle: sanitizeOptionalText(record.subtitle, 600) || undefined,
        primaryCtaId: primaryCtaId && validCtaIds.has(primaryCtaId) ? primaryCtaId : undefined,
        secondaryCtaId: secondaryCtaId && validCtaIds.has(secondaryCtaId) ? secondaryCtaId : undefined,
      }];
    }

    if (record.type === 'text') {
      const content = sanitizeOptionalText(record.content, 4000);
      return content ? [{ id, type: 'text', content }] : fail('Text content is required');
    }

    if (record.type === 'image') {
      const url = sanitizeOptionalText(record.url, 2000);
      if (!url) {
        return fail('Image URL is required');
      }

      try {
        assertAllowedSmartLinkImageUrl(url);
      } catch (error) {
        const message = error instanceof Error && error.message.startsWith('Image ')
          ? error.message
          : 'Image URL must be a valid http or https URL';
        return fail(message);
      }

      return [{
        id,
        type: 'image',
        url,
        alt: sanitizeOptionalText(record.alt, 240) || undefined,
      }];
    }

    if (record.type === 'buttonGroup') {
      const requestedCtaIds = Array.isArray(record.ctaIds)
        ? record.ctaIds
            .map((item) => sanitizeOptionalText(item, 80))
            .filter((item): item is string => Boolean(item))
        : [];
      const ctaIds = Array.isArray(record.ctaIds)
        ? requestedCtaIds
            .filter((item) => validCtaIds.has(item))
        : [];
      if (ctaIds.length === 0) {
        return fail('Button group must reference at least one existing CTA');
      }
      if (options?.strict && ctaIds.length !== requestedCtaIds.length) {
        return fail('Button group contains a CTA reference that does not exist');
      }
      return [{ id, type: 'buttonGroup', ctaIds }];
    }

    if (record.type === 'socialProof') {
      const rawItems = Array.isArray(record.items) ? record.items : [];
      const items = Array.isArray(record.items)
        ? record.items.flatMap((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
              return [] as Array<{ text: string; author?: string }>;
            }

            const entry = item as Record<string, unknown>;
            const text = sanitizeOptionalText(entry.text, 280);
            if (!text) {
              return [];
            }

            return [{
              text,
              author: sanitizeOptionalText(entry.author, 120) || undefined,
            }];
          })
        : [];
      if (items.length === 0) {
        return fail('Social proof requires at least one item with text');
      }
      if (options?.strict && items.length !== rawItems.length) {
        return fail('Each social proof item must include text');
      }
      return [{ id, type: 'socialProof', items }];
    }

    if (record.type === 'spacer') {
      const size = sanitizeOptionalText(record.size, 10);
      return [{ id, type: 'spacer', size: size === 'sm' || size === 'lg' ? size : 'md' }];
    }

    return fail('Block type is not supported');
  });
}

function mapCta(row: Prisma.SmartLinkPageCtaGetPayload<{}>): SmartLinkPageCtaResponse {
  return {
    id: row.id,
    label: row.label,
    type: ctaTypeDbToSlug[row.type],
    destinationUrl: row.destinationUrl,
    trackingEnabled: row.trackingEnabled,
    appendUtmParams: row.appendUtmParams,
    openInNewTab: row.openInNewTab,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapVariant(row: Prisma.SmartLinkPageVariantGetPayload<{ include: { ctas: true } }>): SmartLinkPageVariantResponse {
  return {
    id: row.id,
    name: row.name,
    status: variantStatusDbToSlug[row.status],
    trafficWeight: row.trafficWeight,
    content: Array.isArray(row.contentJson) ? row.contentJson as unknown as SmartLinkPageBlock[] : [],
    ctas: row.ctas.map(mapCta),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapPageDetail(page: LoadedSmartLinkPage, connectedTelegramBotUsername: string | null): SmartLinkPageDetailResponse {
  return {
    id: page.id,
    revision: page.revision,
    name: page.name,
    slug: page.slug,
    status: pageStatusDbToSlug[page.status],
    trackingProfileId: page.trackingProfileId || null,
    trafficMode: mapTrafficMode(page.trafficMode),
    preserveQueryParams: page.preserveQueryParams !== false,
    appendAdpulseClickId: page.appendAdpulseClickId !== false,
    publicUrl: page.status === 'PUBLISHED' ? buildSmartLinkPublicUrl(page.slug) : null,
    templates: listSmartLinkPageTemplates(),
    destinationAllowlistRequired: requiresSmartLinkDestinationAllowlist(),
    trackingWebhookUrl: buildSmartLinkTrackingWebhookUrl(),
    connectedTelegramBotUsername,
    variants: page.variants
      .slice()
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
      .map(mapVariant),
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString(),
  };
}

async function assertSmartLinkWorkspaceAccess(scope: AdPulseTenantScope) {
  await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });
}

async function resolveConnectedTelegramBotUsername(scope: AdPulseTenantScope) {
  const integration = await prisma.telegramIntegration.findFirst({
    where: { userId: scope.userId, workspaceId: scope.workspaceId },
    select: { botUsername: true },
  });

  return sanitizeOptionalText(integration?.botUsername, 120);
}

async function ensureUniquePageSlug(slug: string, pageId?: string) {
  const existing = await prisma.smartLinkPage.findUnique({
    where: { slug },
    select: { id: true },
  });

  if (existing && existing.id !== pageId) {
    throw new ConflictError('That page slug is already in use');
  }
}

function createAnalyticsSummary(input: { visits: number; clicks: number; messagingStarts?: number; telegramStarts?: number; payments?: number; revenue?: number | null }) {
  const visits = input.visits || 0;
  const clicks = input.clicks || 0;
  const messagingStarts = input.messagingStarts || input.telegramStarts || 0;
  const telegramStarts = input.telegramStarts || 0;
  const payments = input.payments || 0;
  const revenue = input.revenue ?? null;
  return {
    visits,
    clicks,
    ctr: visits > 0 ? round((clicks / visits) * 100, 2) : 0,
    messagingStarts,
    telegramStarts,
    payments,
    revenue: revenue === null ? null : round(revenue),
    conversionRate: visits > 0 ? round(((payments || messagingStarts || clicks) / visits) * 100, 2) : 0,
    revenuePerVisitor: revenue === null ? null : visits > 0 ? round(revenue / visits) : 0,
  };
}

function buildMetricRow(label: string, input: { visits: number; clicks: number; messagingStarts?: number; telegramStarts?: number; payments?: number; revenue?: number | null }): SmartLinkPageAnalyticsMetricRow {
  const summary = createAnalyticsSummary(input);
  return {
    label,
    ...summary,
  };
}

function isMessagingDestinationProvider(value: string | null | undefined) {
  return value === 'telegram'
    || value === 'whatsapp_business'
    || value === 'instagram_messaging'
    || value === 'facebook_messenger';
}

const smartLinkAttributionModelOrder = ['last_click', 'community_aware', 'first_touch', 'last_touch', 'linear'];

function sortAttributionModel(left: string, right: string) {
  const leftIndex = smartLinkAttributionModelOrder.indexOf(left);
  const rightIndex = smartLinkAttributionModelOrder.indexOf(right);

  return (leftIndex === -1 ? smartLinkAttributionModelOrder.length : leftIndex)
    - (rightIndex === -1 ? smartLinkAttributionModelOrder.length : rightIndex)
    || left.localeCompare(right);
}

type RevenueTally = { payments: number; excluded: number; revenue: number };

/** Adds one sale's credits. A sale can credit several visits to the same page, and it counts as one payment. */
function addSaleToTallies(tallies: Map<string, RevenueTally>, credits: Array<{ key: string; revenue: Prisma.Decimal | number | null }>) {
  const seen = new Set<string>();
  const excluded = new Set<string>();
  credits.forEach(({ key, revenue }) => {
    const current = tallies.get(key) || { payments: 0, excluded: 0, revenue: 0 };
    if (!seen.has(key)) current.payments += 1;
    seen.add(key);
    if (revenue === null) {
      if (!excluded.has(key)) current.excluded += 1;
      excluded.add(key);
    } else {
      current.revenue = new MoneyDecimal(current.revenue).plus(revenue).toNumber();
    }
    tallies.set(key, current);
  });
}

/** Zero without sales is real. A total whose every sale lacks an exchange rate is unknown. */
function tallyRevenue(tally: RevenueTally | undefined) {
  if (!tally) return 0;
  return tally.excluded === tally.payments ? null : tally.revenue;
}

function summarizeAttributionModels(totals: Map<string, RevenueTally>) {
  return Array.from(totals.entries())
    .sort(([left], [right]) => sortAttributionModel(left, right))
    .map(([model, tally]) => {
      const revenue = tallyRevenue(tally);
      return { model, payments: tally.payments, revenue: revenue === null ? null : round(revenue) };
    });
}

/** Adds up rows that PostgreSQL already grouped, under labels that only the application knows. */
function sumByLabel<T>(rows: T[], label: (row: T) => string, count: (row: T) => number) {
  const totals = new Map<string, number>();
  rows.forEach((row) => totals.set(label(row), (totals.get(label(row)) || 0) + count(row)));
  return totals;
}

const byCountThenLabel = (left: [string, number], right: [string, number]) => right[1] - left[1] || left[0].localeCompare(right[0]);

type PageSaleRow = {
  id: string;
  attributionModel: string;
  conversionTime: Date;
  currency: string;
  revenueAmount: Prisma.Decimal;
  /** Every credit of the sale in order. A credit from another page has no variant. */
  credits: Array<{ share: string; variantId: string | null; ctaId: string | null }>;
};

const SALES_PAGE_SIZE = 1_000;

const stalePageMessage = 'This Smart Page changed in another session. Your edits are still here. Copy any changes you want to keep, then reload the page and reapply them.';

function assertPageRevision(current: number, expected: number) {
  if (current !== expected) throw new ConflictError(stalePageMessage, 'SMART_PAGE_REVISION_CONFLICT');
}

export class SmartLinkPagesService {
  constructor(private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService()) {}

  /**
   * Finds the sales that a visit or a tracking token of this page earned credit for. PostgreSQL joins them,
   * so the number of touchpoints never becomes a number of query parameters.
   */
  private async findPageSaleIds(scope: AdPulseTenantScope, pageId: string) {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      WITH page_touch AS (
        SELECT "attributionTouchId" AS touch_id FROM "SmartLinkTrackingToken"
        WHERE "pageId" = ${pageId} AND "workspaceId" = ${scope.workspaceId} AND "attributionTouchId" IS NOT NULL
        UNION
        SELECT "attributionTouchId" FROM "SmartLinkPageVisit"
        WHERE "pageId" = ${pageId} AND "workspaceId" = ${scope.workspaceId} AND "attributionTouchId" IS NOT NULL
      ), sale AS (
        SELECT id, touchpoint_id FROM attributed_conversions
        WHERE project_id = ${scope.userId} AND workspace_id = ${scope.workspaceId}
          AND attribution_model_version = ${CANONICAL_ATTRIBUTION_MODEL_VERSION}
          AND attribution_model IN (${Prisma.join([...SUPPORTED_ATTRIBUTION_MODELS])})
      )
      SELECT sale.id::text AS "id"
      FROM sale JOIN attributed_conversion_credits AS credit ON credit.attributed_conversion_id = sale.id
      JOIN page_touch ON page_touch.touch_id = credit.touchpoint_id
      UNION
      -- A result from before credits were stored has only its own touchpoint.
      SELECT sale.id::text FROM sale JOIN page_touch ON page_touch.touch_id = sale.touchpoint_id
      ORDER BY 1
    `;
    return rows.map(({ id }) => id);
  }

  private loadPageSales(scope: AdPulseTenantScope, pageId: string, saleIds: string[]): Promise<PageSaleRow[]> {
    return prisma.$queryRaw<PageSaleRow[]>`
      SELECT sale.id::text AS "id", sale.attribution_model AS "attributionModel", sale.conversion_time AS "conversionTime",
        sale.currency AS "currency", sale.revenue_amount AS "revenueAmount",
        jsonb_agg(jsonb_build_object('share', credit.share::text, 'variantId', touch.variant_id, 'ctaId', touch.cta_id) ORDER BY credit.position) AS "credits"
      FROM attributed_conversions AS sale
      CROSS JOIN LATERAL (
        SELECT stored.touchpoint_id, stored.share, stored.position
        FROM attributed_conversion_credits AS stored WHERE stored.attributed_conversion_id = sale.id
        UNION ALL
        SELECT sale.touchpoint_id, 1, 0
        WHERE NOT EXISTS (SELECT 1 FROM attributed_conversion_credits AS stored WHERE stored.attributed_conversion_id = sale.id)
      ) AS credit
      -- A tracking token names the button, so it goes before the visit.
      LEFT JOIN LATERAL (
        SELECT found.variant_id, found.cta_id
        FROM (
          SELECT token."variantId" AS variant_id, token."ctaId" AS cta_id, 1 AS source_rank, token."createdAt" AS created_at, token."id"
          FROM "SmartLinkTrackingToken" AS token
          WHERE token."attributionTouchId" = credit.touchpoint_id AND token."pageId" = ${pageId} AND token."workspaceId" = ${scope.workspaceId}
          UNION ALL
          SELECT visit."variantId", NULL, 2, visit."createdAt", visit."id"
          FROM "SmartLinkPageVisit" AS visit
          WHERE visit."attributionTouchId" = credit.touchpoint_id AND visit."pageId" = ${pageId} AND visit."workspaceId" = ${scope.workspaceId}
        ) AS found
        ORDER BY found.source_rank, found.created_at DESC, found."id" DESC
        LIMIT 1
      ) AS touch ON TRUE
      WHERE sale.id = ANY(${saleIds}::uuid[])
      GROUP BY sale.id
      ORDER BY sale.id
    `;
  }

  private async summarizePageSales(scope: AdPulseTenantScope, pageId: string, targetCurrency: string) {
    const byVariant = new Map<string, RevenueTally>();
    const byCta = new Map<string, RevenueTally>();
    const byModel = new Map<string, RevenueTally>();
    const missing = new Map<string, MissingFxRateWarningInput>();
    const provisional = new Map<string, FxRateResolution>();
    let primaryCredits = 0;

    const saleIds = await this.findPageSaleIds(scope, pageId);
    for (let start = 0; start < saleIds.length; start += SALES_PAGE_SIZE) {
      const sales = await this.loadPageSales(scope, pageId, saleIds.slice(start, start + SALES_PAGE_SIZE));
      const lookups = sales.map((sale) => ({
        date: sale.conversionTime.toISOString().slice(0, 10),
        baseCurrency: normalizeCurrency(sale.currency) || '',
        quoteCurrency: targetCurrency,
      }));
      const rates = await this.fxRateService.getRates(lookups.filter((lookup) => lookup.baseCurrency), {
        allowMissing: true,
        onProvisional: (resolution) => provisional.set(buildFxRateLookupKey(resolution), resolution),
      });

      sales.forEach((sale, index) => {
        const lookup = lookups[index]!;
        const key = buildFxRateLookupKey(lookup);
        const rate = lookup.baseCurrency === targetCurrency ? 1 : rates.get(key);
        const isConvertible = Boolean(rate) && Number.isFinite(rate);
        if (!isConvertible) {
          missing.set(key, { date: lookup.date, sourceCurrency: lookup.baseCurrency || 'unknown currency', targetCurrency });
        }
        const amounts = isConvertible
          ? splitConvertedAmount(convertPaymentAmount(sale.revenueAmount, rate!), sale.credits.map(({ share }) => sale.attributionModel === 'linear' ? 1 : share))
          : null;
        const pageCredits = sale.credits
          .map((credit, position) => ({ ...credit, revenue: amounts?.[position] ?? null }))
          .filter((credit) => credit.variantId !== null);

        addSaleToTallies(byModel, pageCredits.map(({ revenue }) => ({ key: sale.attributionModel, revenue })));
        if (sale.attributionModel !== SOURCE_ATTRIBUTION_MODEL) return;
        primaryCredits += pageCredits.length;
        addSaleToTallies(byVariant, pageCredits.map(({ variantId, revenue }) => ({ key: variantId!, revenue })));
        addSaleToTallies(byCta, pageCredits.flatMap(({ ctaId, revenue }) => ctaId ? [{ key: ctaId, revenue }] : []));
      });
    }

    return { byVariant, byCta, byModel, primaryCredits, missing: [...missing.values()], provisional: [...provisional.values()] };
  }

  listTemplates(): SmartLinkPageTemplateResponse[] {
    return listSmartLinkPageTemplates();
  }

  async listPages(scope: AdPulseTenantScope): Promise<SmartLinkPageListItemResponse[]> {
    await assertSmartLinkWorkspaceAccess(scope);

    const pages = await prisma.smartLinkPage.findMany({
      where: { userId: scope.userId, workspaceId: scope.workspaceId },
      include: {
        variants: {
          where: { retiredAt: null },
          select: {
            id: true,
            status: true,
          },
        },
        _count: {
          select: {
            visits: true,
            ctaClicks: true,
          },
        },
      },
      orderBy: [
        { status: 'asc' },
        { updatedAt: 'desc' },
      ],
    });

    return pages.map((page) => ({
      id: page.id,
      name: page.name,
      slug: page.slug,
      status: pageStatusDbToSlug[page.status],
      publicUrl: page.status === 'PUBLISHED' ? buildSmartLinkPublicUrl(page.slug) : null,
      variantCount: page.variants.length,
      activeVariantCount: page.variants.filter((variant) => variant.status === 'ACTIVE').length,
      visitCount: page._count.visits,
      ctaClickCount: page._count.ctaClicks,
      ctr: page._count.visits > 0 ? round((page._count.ctaClicks / page._count.visits) * 100, 2) : 0,
      primaryGoalCvr: page._count.visits > 0 ? round((page._count.ctaClicks / page._count.visits) * 100, 2) : 0,
      activeExperimentStatus: page.trafficMode === 'AB_TEST' && page.variants.filter((variant) => variant.status === 'ACTIVE').length > 1 ? 'running' : null,
      updatedAt: page.updatedAt.toISOString(),
    }));
  }

  private async getOwnedPage(scope: AdPulseTenantScope, pageId: string, db = prisma as Prisma.TransactionClient) {
    const page = await db.smartLinkPage.findFirst({
      where: {
        id: pageId,
        userId: scope.userId,
        workspaceId: scope.workspaceId,
      },
      include: {
        trackingProfile: {
          include: {
            providers: true,
          },
        },
        variants: {
          where: { retiredAt: null },
          include: {
            ctas: { where: { retiredAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });

    if (!page) {
      throw new NotFoundError('Smart Link Page not found');
    }

    return page;
  }

  async getPage(scope: AdPulseTenantScope, pageId: string): Promise<SmartLinkPageDetailResponse> {
    await assertSmartLinkWorkspaceAccess(scope);
    const [page, connectedTelegramBotUsername] = await Promise.all([
      this.getOwnedPage(scope, pageId),
      resolveConnectedTelegramBotUsername(scope),
    ]);
    return mapPageDetail(page, connectedTelegramBotUsername);
  }

  async createPage(scope: AdPulseTenantScope, input: { templateId: string; name?: string | null }) {
    await assertSmartLinkWorkspaceAccess(scope);
    const template = ensureTemplateExists(input.templateId);
    const draft = buildSmartLinkPageTemplate(template.id);
    const pageName = normalizePageName(input.name, draft.name);

    const connectedTelegramBotUsername = await resolveConnectedTelegramBotUsername(scope);
    const created = await withAllocatedPageSlug(pageName, (slug) => prisma.$transaction(async (tx) => {
      const page = await tx.smartLinkPage.create({
        data: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          name: pageName,
          slug,
          status: 'DRAFT',
        },
      });

      for (const variant of draft.variants) {
        const variantId = randomUUID();
        await tx.smartLinkPageVariant.create({
          data: {
            id: variantId,
            userId: scope.userId,
            workspaceId: scope.workspaceId,
            pageId: page.id,
            name: variant.name,
            status: variantStatusSlugToDb[variant.status],
            trafficWeight: variant.trafficWeight,
            contentJson: variant.content as unknown as Prisma.InputJsonValue,
          },
        });

        if (variant.ctas.length > 0) {
          await tx.smartLinkPageCta.createMany({
            data: variant.ctas.map((cta, position) => ({
              position,
              id: cta.id,
              userId: scope.userId,
              workspaceId: scope.workspaceId,
              pageId: page.id,
              variantId,
              label: cta.label,
              type: ctaTypeSlugToDb[cta.type],
              destinationUrl: cta.destinationUrl,
              trackingEnabled: cta.trackingEnabled,
              appendUtmParams: cta.appendUtmParams,
              openInNewTab: cta.openInNewTab,
            })),
          });
        }
      }

      return this.getOwnedPage(scope, page.id, tx);
    }));

    return mapPageDetail(created, connectedTelegramBotUsername);
  }

  async duplicatePage(scope: AdPulseTenantScope, pageId: string, revision?: number) {
    await assertSmartLinkWorkspaceAccess(scope);
    const page = await this.getOwnedPage(scope, pageId);
    if (revision !== undefined) assertPageRevision(page.revision, revision);

    const ctaIdMap = new Map<string, string>();
    page.variants.forEach((variant) => {
      variant.ctas.forEach((cta) => {
        ctaIdMap.set(cta.id, randomUUID());
      });
    });

    const connectedTelegramBotUsername = await resolveConnectedTelegramBotUsername(scope);
    const duplicated = await withAllocatedPageSlug(page.slug, (slug) => prisma.$transaction(async (tx) => {
      if (revision !== undefined) {
        // Prisma loads the variants and CTAs separately. Recheck the source revision under
        // a row lock before using that copy, so concurrent edits cannot mix revisions.
        const [source] = await tx.$queryRaw<Array<{ revision: number }>>`
          SELECT "revision" FROM "SmartLinkPage"
          WHERE "id" = ${pageId} AND "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.userId}
          FOR SHARE
        `;
        if (!source) throw new NotFoundError('Smart Link Page not found');
        assertPageRevision(source.revision, revision);
      }

      const nextPage = await tx.smartLinkPage.create({
        data: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          name: `${page.name} copy`,
          slug,
          status: 'DRAFT',
        },
      });

      for (const variant of page.variants) {
        const variantId = randomUUID();
        const mappedContent = normalizeBlocks(
          Array.isArray(variant.contentJson) ? variant.contentJson as unknown as SmartLinkPageBlock[] : [],
          new Set(variant.ctas.map((cta) => cta.id)),
          { allowEmptyHeadline: true },
        ).map((block) => {
          if (block.type === 'hero') {
            return {
              ...block,
              primaryCtaId: block.primaryCtaId ? ctaIdMap.get(block.primaryCtaId) : undefined,
              secondaryCtaId: block.secondaryCtaId ? ctaIdMap.get(block.secondaryCtaId) : undefined,
            };
          }

          if (block.type === 'buttonGroup') {
            return {
              ...block,
              ctaIds: block.ctaIds.map((ctaId) => ctaIdMap.get(ctaId) || ctaId),
            };
          }

          return block;
        });

        await tx.smartLinkPageVariant.create({
          data: {
            id: variantId,
            userId: scope.userId,
            workspaceId: scope.workspaceId,
            pageId: nextPage.id,
            name: `${variant.name} copy`,
            status: variant.status,
            trafficWeight: variant.trafficWeight,
            contentJson: mappedContent as unknown as Prisma.InputJsonValue,
          },
        });

        if (variant.ctas.length > 0) {
          await tx.smartLinkPageCta.createMany({
            data: variant.ctas.map((cta, position) => ({
              position,
              id: ctaIdMap.get(cta.id) || randomUUID(),
              userId: scope.userId,
              workspaceId: scope.workspaceId,
              pageId: nextPage.id,
              variantId,
              label: cta.label,
              type: cta.type,
              destinationUrl: cta.destinationUrl,
              trackingEnabled: cta.trackingEnabled,
              appendUtmParams: cta.appendUtmParams,
              openInNewTab: cta.openInNewTab,
            })),
          });
        }
      }

      return this.getOwnedPage(scope, nextPage.id, tx);
    }), true);

    return mapPageDetail(duplicated, connectedTelegramBotUsername);
  }

  async archivePage(scope: AdPulseTenantScope, pageId: string, revision: number) {
    await assertSmartLinkWorkspaceAccess(scope);
    const page = await this.getOwnedPage(scope, pageId);
    assertPageRevision(page.revision, revision);

    const claimed = await prisma.smartLinkPage.updateMany({
      where: { id: pageId, ...scope, revision },
      data: { status: 'ARCHIVED', revision: { increment: 1 } },
    });
    if (claimed.count !== 1) throw new ConflictError(stalePageMessage, 'SMART_PAGE_REVISION_CONFLICT');
    return { success: true, revision: revision + 1 };
  }

  async savePage(scope: AdPulseTenantScope, pageId: string, input: SaveSmartLinkPageInput) {
    await assertSmartLinkWorkspaceAccess(scope);
    const existingPage = await this.getOwnedPage(scope, pageId);
    assertPageRevision(existingPage.revision, input.revision);

    const nextName = normalizePageName(input.name, existingPage.name);
    const nextSlug = typeof input.slug === 'string' && input.slug !== existingPage.slug
      ? normalizeSlug(input.slug) || existingPage.slug
      : existingPage.slug;
    const nextStatus = input.status ? pageStatusSlugToDb[input.status] : existingPage.status;
    const nextTrackingProfileId = input.trackingProfileId === undefined
      ? existingPage.trackingProfileId || null
      : sanitizeOptionalText(input.trackingProfileId, 120);
    const nextTrafficMode = input.trafficMode ? trafficModeSlugToDb[input.trafficMode] : existingPage.trafficMode || 'SINGLE';
    const nextPreserveQueryParams = sanitizeBoolean(input.preserveQueryParams, existingPage.preserveQueryParams !== false);
    const nextAppendAdpulseClickId = sanitizeBoolean(input.appendAdpulseClickId, existingPage.appendAdpulseClickId !== false);

    await ensureUniquePageSlug(nextSlug, existingPage.id);

    if (nextTrackingProfileId) {
      const profile = await prisma.trackingProfile.findFirst({
        where: { id: nextTrackingProfileId, projectId: scope.userId, workspaceId: scope.workspaceId },
        select: { id: true },
      });
      if (!profile) {
        throw new BadRequestError('Tracking profile does not belong to this workspace');
      }
    }

    const variantInputs = Array.isArray(input.variants)
      ? input.variants
      : existingPage.variants.map((variant) => ({
          id: variant.id,
          name: variant.name,
          status: variantStatusDbToSlug[variant.status],
          trafficWeight: variant.trafficWeight,
          content: Array.isArray(variant.contentJson) ? variant.contentJson as unknown as SmartLinkPageBlock[] : [],
          ctas: variant.ctas.map((cta) => ({
            id: cta.id,
            label: cta.label,
            type: ctaTypeDbToSlug[cta.type],
            destinationUrl: cta.destinationUrl,
            trackingEnabled: cta.trackingEnabled,
            appendUtmParams: cta.appendUtmParams,
            openInNewTab: cta.openInNewTab,
          })),
        }));

    const normalizedVariants = variantInputs.map((variantInput, variantIndex) => {
      const normalizedVariantId = sanitizeOptionalText(variantInput.id, 80) || randomUUID();
      const goesLive = nextStatus === 'PUBLISHED' && variantInput.status === 'active';
      const normalizedCtas = (variantInput.ctas || []).map((ctaInput, ctaIndex) => {
        const ctaType = ctaInput.type || 'external_url';
        const normalizedId = sanitizeOptionalText(ctaInput.id, 80) || randomUUID();
        return {
          id: normalizedId,
          label: normalizeCtaLabel(ctaInput.label, `CTA ${ctaIndex + 1}`),
          type: ctaTypeSlugToDb[ctaType],
          typeSlug: ctaType,
          destinationUrl: normalizeDestinationUrl(ctaType, ctaInput.destinationUrl, { draft: !goesLive }),
          trackingEnabled: sanitizeBoolean(ctaInput.trackingEnabled, true),
          appendUtmParams: sanitizeBoolean(ctaInput.appendUtmParams, true),
          openInNewTab: sanitizeBoolean(ctaInput.openInNewTab, true),
        };
      });

      const ctaIds = new Set(normalizedCtas.map((cta) => cta.id));
      return {
        id: normalizedVariantId,
        name: normalizeVariantName(variantInput.name, `Variant ${variantIndex + 1}`),
        status: variantStatusSlugToDb[variantInput.status || 'draft'],
        trafficWeight: sanitizeTrafficWeight(variantInput.trafficWeight),
        ctas: normalizedCtas,
        content: normalizeBlocks(variantInput.content || [], ctaIds, { strict: true, allowEmptyHeadline: !goesLive }),
      };
    });

    if (normalizedVariants.length === 0) {
      throw new BadRequestError('At least one variant is required');
    }

    if (nextStatus === 'PUBLISHED' && !normalizedVariants.some((variant) => variant.status === 'ACTIVE')) {
      throw new BadRequestError('Publish at least one active variant before publishing the page');
    }

    if (nextStatus === 'PUBLISHED') {
      const storedVariants = new Map(existingPage.variants.map((variant) => [variant.id, variant]));
      for (const variant of normalizedVariants.filter((item) => item.status === 'ACTIVE')) {
        const previousContent = storedVariants.get(variant.id)?.contentJson;
        const previousBlocks = new Map((Array.isArray(previousContent) ? previousContent as SmartLinkPageBlock[] : [])
          .map((block) => [block.id, block]));
        if (variant.content.some((block) => hasUnchangedEditorPrompt(block, previousBlocks.get(block.id)))) {
          throw new BadRequestError(`Replace or remove the template instructions in "${variant.name}" before publishing the page`);
        }
      }

      const placeholders = normalizedVariants
        .filter((variant) => variant.status === 'ACTIVE')
        .flatMap((variant) => variant.ctas)
        .filter((cta) => isPlaceholderDestination(cta.destinationUrl))
        .map((cta) => `"${cta.label}"`);
      if (placeholders.length > 0) {
        throw new BadRequestError(`Replace the example link of ${[...new Set(placeholders)].join(' and ')} before publishing the page`);
      }
    }

    const allCtaIds = new Set<string>();
    normalizedVariants.forEach((variant) => {
      variant.ctas.forEach((cta) => {
        if (allCtaIds.has(cta.id)) {
          throw new BadRequestError('CTA ids must be unique inside a page');
        }
        allCtaIds.add(cta.id);
      });
    });

    const existingVariantIds = new Set(existingPage.variants.map((variant) => variant.id));
    const unknownVariantIds = uniqueValues(normalizedVariants
      .map((variant) => variant.id)
      .filter((variantId) => !existingVariantIds.has(variantId)));
    if (unknownVariantIds.length > 0) {
      const conflictingVariants = await prisma.smartLinkPageVariant.findMany({
        where: { workspaceId: scope.workspaceId, id: { in: unknownVariantIds } },
        select: { id: true },
      });
      if (conflictingVariants.length > 0) {
        throw new BadRequestError('Variant id does not belong to this Smart Link Page');
      }
    }

    const existingCtaById = buildUniqueLabelMap(existingPage.variants.flatMap((variant) => (
      variant.ctas.map((cta) => ({ ...cta, variantId: cta.variantId || variant.id }))
    )));
    const unknownCtaIds: string[] = [];
    normalizedVariants.forEach((variant) => {
      variant.ctas.forEach((cta) => {
        const existingCta = existingCtaById.get(cta.id);
        if (!existingCta) {
          unknownCtaIds.push(cta.id);
          return;
        }

        if (existingCta.variantId !== variant.id) {
          throw new BadRequestError('CTA id does not belong to this Smart Link Page variant');
        }
      });
    });

    const uniqueUnknownCtaIds = uniqueValues(unknownCtaIds);
    if (uniqueUnknownCtaIds.length > 0) {
      const conflictingCtas = await prisma.smartLinkPageCta.findMany({
        where: { workspaceId: scope.workspaceId, id: { in: uniqueUnknownCtaIds } },
        select: { id: true },
      });
      if (conflictingCtas.length > 0) {
        throw new BadRequestError('CTA id does not belong to this Smart Link Page');
      }
    }

    const connectedTelegramBotUsername = await resolveConnectedTelegramBotUsername(scope);
    const retiredAt = new Date();
    const saved = await withPageSlugUpdate(() => prisma.$transaction(async (tx) => {
      const claimed = await tx.smartLinkPage.updateMany({
        where: { id: existingPage.id, ...scope, revision: input.revision },
        data: {
          revision: { increment: 1 },
          name: nextName,
          slug: nextSlug,
          status: nextStatus,
          trackingProfileId: nextTrackingProfileId || null,
          trafficMode: nextTrafficMode,
          preserveQueryParams: nextPreserveQueryParams,
          appendAdpulseClickId: nextAppendAdpulseClickId,
        },
      });

      if (claimed.count !== 1) throw new ConflictError(stalePageMessage, 'SMART_PAGE_REVISION_CONFLICT');

      await tx.smartLinkPageVariant.updateMany({
        where: {
          pageId: existingPage.id,
          workspaceId: scope.workspaceId,
          id: { notIn: normalizedVariants.map((variant) => variant.id) },
          retiredAt: null,
        },
        data: {
          status: 'ARCHIVED',
          retiredAt,
        },
      });

      for (const variant of normalizedVariants) {
        const existingVariant = existingPage.variants.find((item) => item.id === variant.id) || null;

        if (existingVariant) {
          await tx.smartLinkPageVariant.update({
            where: { id: existingVariant.id },
            data: {
              name: variant.name,
              status: variant.status,
              trafficWeight: variant.trafficWeight,
              contentJson: variant.content as unknown as Prisma.InputJsonValue,
            },
          });
        } else {
          await tx.smartLinkPageVariant.create({
            data: {
              id: variant.id,
              userId: scope.userId,
              workspaceId: scope.workspaceId,
              pageId: existingPage.id,
              name: variant.name,
              status: variant.status,
              trafficWeight: variant.trafficWeight,
              contentJson: variant.content as unknown as Prisma.InputJsonValue,
            },
          });
        }

        await tx.smartLinkPageCta.updateMany({
          where: {
            pageId: existingPage.id,
            workspaceId: scope.workspaceId,
            variantId: variant.id,
            id: { notIn: variant.ctas.map((cta) => cta.id) },
            retiredAt: null,
          },
          data: { retiredAt },
        });

        for (const [position, cta] of variant.ctas.entries()) {
          const existingCta = existingPage.variants.flatMap((item) => item.ctas).find((item) => item.id === cta.id) || null;
          if (existingCta) {
            await tx.smartLinkPageCta.update({
              where: { id: existingCta.id },
              data: {
                position,
                label: cta.label,
                type: cta.type,
                destinationUrl: cta.destinationUrl,
                trackingEnabled: cta.trackingEnabled,
                appendUtmParams: cta.appendUtmParams,
                openInNewTab: cta.openInNewTab,
                pageId: existingPage.id,
                variantId: variant.id,
              },
            });
          } else {
            await tx.smartLinkPageCta.create({
              data: {
                id: cta.id,
                userId: scope.userId,
                workspaceId: scope.workspaceId,
                pageId: existingPage.id,
                variantId: variant.id,
                position,
                label: cta.label,
                type: cta.type,
                destinationUrl: cta.destinationUrl,
                trackingEnabled: cta.trackingEnabled,
                appendUtmParams: cta.appendUtmParams,
                openInNewTab: cta.openInNewTab,
              },
            });
          }
        }
      }
      return this.getOwnedPage(scope, existingPage.id, tx);
    }));

    return mapPageDetail(saved, connectedTelegramBotUsername);
  }

  async getPageAnalytics(scope: AdPulseTenantScope, pageId: string): Promise<SmartLinkPageAnalyticsResponse> {
    await assertSmartLinkWorkspaceAccess(scope);
    const page = await prisma.smartLinkPage.findFirst({
      where: {
        id: pageId,
        userId: scope.userId,
        workspaceId: scope.workspaceId,
      },
      include: {
        variants: {
          include: {
            ctas: true,
          },
        },
      },
    });

    if (!page) {
      throw new NotFoundError('Smart Link Page not found');
    }

    const pageWhere = { pageId: page.id, workspaceId: scope.workspaceId };
    const user = await prisma.user.findUnique({ where: { id: scope.userId }, select: { preferredCurrency: true } });
    const currency = resolveMoneyCurrency(user?.preferredCurrency);
    const [visitVariants, visitSources, visitCampaigns, visitDevices, clicks, starts, sales] = await Promise.all([
      prisma.smartLinkPageVisit.groupBy({ by: ['variantId'], where: pageWhere, _count: { _all: true } }),
      prisma.smartLinkPageVisit.groupBy({ by: ['utmSource'], where: pageWhere, _count: { _all: true } }),
      prisma.smartLinkPageVisit.groupBy({ by: ['utmCampaign'], where: pageWhere, _count: { _all: true } }),
      // A visit from before the device column has the device on its page view event, or only a user agent.
      prisma.$queryRaw<Array<{ device: string | null; userAgent: string | null; visits: number }>>`
        SELECT classified.device AS "device", CASE WHEN classified.device IS NULL THEN classified."userAgent" END AS "userAgent", COUNT(*)::int AS "visits"
        FROM (
          SELECT visit."userAgent", CASE
            WHEN LOWER(BTRIM(visit."device")) IN ('mobile', 'tablet', 'desktop') THEN LOWER(BTRIM(visit."device"))
            WHEN LOWER(BTRIM(view."device")) IN ('mobile', 'tablet', 'desktop') THEN LOWER(BTRIM(view."device"))
          END AS device
          FROM "SmartLinkPageVisit" AS visit
          LEFT JOIN (
            SELECT DISTINCT ON ("visitId") "visitId", "device" FROM "SmartLinkPageEvent"
            WHERE "pageId" = ${page.id} AND "workspaceId" = ${scope.workspaceId}
              AND "eventName" = 'ADPULSE_PAGE_VIEW' AND "device" IS NOT NULL AND "visitId" IS NOT NULL
            ORDER BY "visitId", "createdAt" DESC, "id" DESC
          ) AS view ON visit."device" IS NULL AND view."visitId" = visit."id"
          WHERE visit."pageId" = ${page.id} AND visit."workspaceId" = ${scope.workspaceId}
        ) AS classified
        GROUP BY 1, 2
      `,
      prisma.smartLinkPageCtaClick.groupBy({ by: ['variantId', 'ctaId'], where: pageWhere, _count: { _all: true } }),
      prisma.$queryRaw<Array<{ variantId: string; ctaId: string; destinationProvider: string | null; ctaType: string | null; starts: number }>>`
        SELECT "variantId", "ctaId",
          CASE WHEN jsonb_typeof("metadata" -> 'destinationProvider') = 'string' THEN "metadata" ->> 'destinationProvider' END AS "destinationProvider",
          "metadata" ->> 'ctaType' AS "ctaType",
          COUNT(*)::int AS "starts"
        FROM "SmartLinkTrackingToken"
        WHERE "pageId" = ${page.id} AND "workspaceId" = ${scope.workspaceId} AND "status" = 'CONSUMED'
        GROUP BY 1, 2, 3, 4
      `,
      this.summarizePageSales(scope, page.id, currency),
    ]);

    const rowCount = (row: { _count: { _all: number } }) => row._count._all;
    const visitsByVariant = sumByLabel(visitVariants, (row) => row.variantId, rowCount);
    const visitsBySource = sumByLabel(visitSources, (row) => row.utmSource || 'Direct / unknown', rowCount);
    const visitsByCampaign = sumByLabel(visitCampaigns, (row) => row.utmCampaign || 'Unlabeled campaign', rowCount);
    const visitsByDevice = sumByLabel(visitDevices, (row) => row.device || inferSmartLinkDevice(row.userAgent) || 'unknown', (row) => row.visits);
    const clicksByVariant = sumByLabel(clicks, (row) => row.variantId, rowCount);
    const clicksByCta = sumByLabel(clicks, (row) => row.ctaId, rowCount);

    const ctaById = buildUniqueLabelMap(page.variants.flatMap((variant) => variant.ctas));
    const recordedType = (row: typeof starts[number]) => row.ctaType ?? ctaById.get(row.ctaId)?.type.toLowerCase();
    const telegramStarts = starts.filter((row) => recordedType(row) === 'telegram_bot');
    const messagingStarts = starts.filter((row) => ['telegram_bot', 'whatsapp'].includes(recordedType(row) ?? '')
      || isMessagingDestinationProvider(row.destinationProvider));
    const messagingStartsByVariant = sumByLabel(messagingStarts, (row) => row.variantId, (row) => row.starts);
    const messagingStartsByCta = sumByLabel(messagingStarts, (row) => row.ctaId, (row) => row.starts);
    const telegramStartsByVariant = sumByLabel(telegramStarts, (row) => row.variantId, (row) => row.starts);
    const telegramStartsByCta = sumByLabel(telegramStarts, (row) => row.ctaId, (row) => row.starts);
    const total = (counts: Map<string, number>) => [...counts.values()].reduce((sum, value) => sum + value, 0);

    const byVariant = page.variants.map((variant) => ({
      variantId: variant.id,
      ...buildMetricRow(variant.name, {
        visits: visitsByVariant.get(variant.id) || 0,
        clicks: clicksByVariant.get(variant.id) || 0,
        messagingStarts: messagingStartsByVariant.get(variant.id) || 0,
        telegramStarts: telegramStartsByVariant.get(variant.id) || 0,
        payments: sales.byVariant.get(variant.id)?.payments || 0,
        revenue: tallyRevenue(sales.byVariant.get(variant.id)),
      }),
    }));

    const byCta = page.variants.flatMap((variant) => variant.ctas).map((cta) => buildMetricRow(cta.label, {
      visits: 0,
      clicks: clicksByCta.get(cta.id) || 0,
      messagingStarts: messagingStartsByCta.get(cta.id) || 0,
      telegramStarts: telegramStartsByCta.get(cta.id) || 0,
      payments: sales.byCta.get(cta.id)?.payments || 0,
      revenue: tallyRevenue(sales.byCta.get(cta.id)),
    }));

    const primaryTally = sales.byModel.get(SOURCE_ATTRIBUTION_MODEL);
    const summary = createAnalyticsSummary({
      visits: total(visitsByVariant),
      clicks: total(clicksByVariant),
      messagingStarts: total(messagingStartsByCta),
      telegramStarts: total(telegramStartsByCta),
      payments: sales.primaryCredits,
      revenue: tallyRevenue(primaryTally),
    });

    return {
      pageId: page.id,
      currency,
      excludedPayments: primaryTally?.excluded || 0,
      warnings: [
        ...buildMissingFxRateWarnings(sales.missing, 'attributed revenue was'),
        ...buildProvisionalFxRateWarnings(sales.provisional),
      ],
      summary,
      byVariant,
      byCta,
      attributionModels: summarizeAttributionModels(sales.byModel),
      byUtmSource: [...visitsBySource].sort(byCountThenLabel).map(([label, visits]) => ({ label, visits })),
      byUtmCampaign: [...visitsByCampaign].sort(byCountThenLabel).map(([label, visits]) => ({ label, visits })),
      byDevice: [...visitsByDevice].sort(byCountThenLabel).map(([label, events]) => ({ label, events })),
    };
  }

  async isPublicPageAvailable(slug: string): Promise<boolean> {
    const page = await prisma.smartLinkPage.findFirst({
      where: { slug, status: 'PUBLISHED', variants: { some: { status: 'ACTIVE', retiredAt: null } } },
      select: { workspaceId: true, userId: true },
    });
    return page ? hasActiveWorkspaceSubscription({ id: page.workspaceId, ownerUserId: page.userId }) : false;
  }

  async renderPublicPage(input: RenderSmartLinkPageInput): Promise<SmartLinkPublicRenderResponse> {
    const page = await prisma.smartLinkPage.findUnique({
      where: { slug: input.pageSlug },
      include: {
        trackingProfile: {
          include: {
            providers: true,
          },
        },
        variants: {
          where: { status: 'ACTIVE', retiredAt: null },
          orderBy: { createdAt: 'asc' },
          include: {
            ctas: { where: { retiredAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });

    if (!page || page.status !== 'PUBLISHED' || page.variants.length === 0) {
      throw new NotFoundError('Published Smart Link Page not found');
    }

    const workspaceId = requireStoredWorkspaceId(page.workspaceId);
    await assertActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: page.userId });

    const attribution = extractAttributionFromUrl(input.currentUrl, input.referrer);
    const sessionId = sanitizeOptionalText(input.sessionId, 120);
    const visitUrl = buildSmartLinkPublicUrl(page.slug);
    const shouldTrackVisit = input.trackingAllowed !== false
      && (
        !isLikelyAutomatedSmartLinkUserAgent(input.userAgent)
        || process.env.AD_PULSE_SMART_LINK_TRACK_BOTS === 'true'
      );
    const activeVariantIds = page.variants.map((variant) => variant.id);
    const existingVisit = shouldTrackVisit && sessionId
      ? await prisma.smartLinkPageVisit.findFirst({
          where: {
            pageId: page.id,
            workspaceId,
            variantId: { in: activeVariantIds },
            visitorId: input.visitorId,
            sessionId,
            utmSource: attribution.source,
            utmMedium: attribution.medium,
            utmCampaign: attribution.campaign,
            utmTerm: attribution.term,
            utmContent: attribution.content,
            gclid: attribution.gclid,
            fbclid: attribution.fbclid,
            ttclid: attribution.ttclid,
            msclkid: attribution.msclkid,
            liFatId: attribution.liFatId,
          },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const usesWeightedAssignment = pageUsesWeightedVariantAssignment(page);
    const selectedVariant = (existingVisit ? page.variants.find((variant) => variant.id === existingVisit.variantId) : null)
      || (usesWeightedAssignment ? page.variants.find((variant) => variant.id === input.selectedVariantId) : null)
      || (usesWeightedAssignment ? selectWeightedVariant(page.variants) : page.variants[0])
      || null;

    if (!selectedVariant) {
      throw new NotFoundError('No active page variants are available');
    }

    if (!shouldTrackVisit) {
      return {
        page: {
          id: page.id,
          name: page.name,
          slug: page.slug,
          publicUrl: buildSmartLinkPublicUrl(page.slug),
        },
        visit: null,
        selectedVariant: buildPublicVariantResponse(selectedVariant),
        tracking: null,
      };
    }

    if (existingVisit) {
      await safeRecordSmartLinkPageEvent({
        projectId: page.userId,
        workspaceId,
        pageId: page.id,
        variantId: selectedVariant.id,
        visitId: existingVisit.id,
        visitorId: existingVisit.visitorId,
        sessionId: existingVisit.sessionId,
        clickId: existingVisit.clickId || null,
        eventName: 'ADPULSE_PAGE_VIEW',
        attribution: {
          source: existingVisit.utmSource,
          medium: existingVisit.utmMedium,
          campaign: existingVisit.utmCampaign,
          term: existingVisit.utmTerm,
          content: existingVisit.utmContent,
          gclid: existingVisit.gclid,
          fbclid: existingVisit.fbclid,
          ttclid: existingVisit.ttclid,
          liFatId: existingVisit.liFatId,
          msclkid: existingVisit.msclkid,
          referrer: attributionReferrer(existingVisit.referrer),
        },
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });

      return {
        page: {
          id: page.id,
          name: page.name,
          slug: page.slug,
          publicUrl: buildSmartLinkPublicUrl(page.slug),
        },
        visit: {
          id: existingVisit.id,
          visitorId: existingVisit.visitorId,
          sessionId: existingVisit.sessionId,
          clickId: existingVisit.clickId || null,
          proof: createSmartLinkVisitProof(existingVisit.id),
        },
        selectedVariant: {
          ...buildPublicVariantResponse(selectedVariant, existingVisit.id),
        },
        tracking: buildPublicTrackingProfile(page.trackingProfile),
      };
    }

    const visitId = randomUUID();
    const clickId = generateSmartLinkClickId();
    const visit = await prisma.smartLinkPageVisit.create({
      data: {
        id: visitId,
        userId: page.userId,
        workspaceId,
        pageId: page.id,
        variantId: selectedVariant.id,
        visitorId: input.visitorId,
        sessionId,
        url: visitUrl,
        referrer: attribution.referrer,
        utmSource: attribution.source,
        utmMedium: attribution.medium,
        utmCampaign: attribution.campaign,
        utmTerm: attribution.term,
        utmContent: attribution.content,
        gclid: attribution.gclid,
        fbclid: attribution.fbclid,
        ttclid: attribution.ttclid,
        liFatId: attribution.liFatId,
        msclkid: attribution.msclkid,
        rawParams: toNullableJson(attribution.rawParams),
        clickId,
        device: inferSmartLinkDevice(input.userAgent),
        ipHash: hashIpAddress(input.ipAddress),
      },
    });

    try {
      const touch = await adPulseEventStoreService.recordAttributionTouch({
        tenantId: page.userId,
        workspaceId,
        analyticsAnonymousId: input.visitorId,
        analyticsSessionId: sanitizeOptionalText(input.sessionId, 120),
        sourceApp: 'express',
        sourceType: 'smart_link_page_visit',
        sourcePlatform: 'web',
        externalSourceId: page.id,
        occurredAt: visit.createdAt,
        dedupeKey: `smart_link_visit:${visit.id}`,
        source: attribution.source,
        medium: attribution.medium,
        campaign: attribution.campaign,
        content: attribution.content,
        term: attribution.term,
        referrer: attribution.referrer,
        landingPath: attribution.landingPath,
        landingUrl: attribution.landingUrl,
        rawParams: attribution.rawParams,
        metadata: {
          smartLinkPageId: page.id,
          smartLinkVariantId: selectedVariant.id,
          smartLinkVisitId: visit.id,
        },
      });

      if (touch?.id) {
        await prisma.smartLinkPageVisit.update({
          where: { id: visit.id },
          data: { attributionTouchId: touch.id },
        });
      }
    } catch (error) {
      logger.warn('smart_link_visit_attribution_touch_failed', {
        pageId: page.id,
        variantId: selectedVariant.id,
        visitId: visit.id,
        message: error instanceof Error ? error.message : 'Unknown Smart Link visit attribution error',
      });
    }

    await safeRecordSmartLinkPageEvent({
      projectId: page.userId,
      workspaceId,
      pageId: page.id,
      variantId: selectedVariant.id,
      visitId: visit.id,
      visitorId: visit.visitorId,
      sessionId: visit.sessionId,
      clickId,
      eventName: 'ADPULSE_PAGE_VIEW',
      attribution,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    return {
      page: {
        id: page.id,
        name: page.name,
        slug: page.slug,
        publicUrl: buildSmartLinkPublicUrl(page.slug),
      },
      visit: {
        id: visit.id,
        visitorId: visit.visitorId,
        sessionId: visit.sessionId,
        clickId,
        proof: createSmartLinkVisitProof(visit.id),
      },
      selectedVariant: {
        ...buildPublicVariantResponse(selectedVariant, visit.id),
      },
      tracking: buildPublicTrackingProfile(page.trackingProfile),
    };
  }

  private async loadTrackedCta(ctaId: string) {
    const cta = await prisma.smartLinkPageCta.findUnique({
      where: { id: ctaId },
      include: {
        page: true,
        variant: true,
      },
    });

    if (!cta || cta.retiredAt || !cta.variantId || !cta.variant || cta.variant.retiredAt || cta.page.status !== 'PUBLISHED' || cta.variant.status !== 'ACTIVE') {
      throw new NotFoundError('Tracked CTA not found');
    }

    await assertActiveWorkspaceSubscription({ id: requireStoredWorkspaceId(cta.page.workspaceId), ownerUserId: cta.userId });

    return {
      ...cta,
      variantId: cta.variantId,
      variant: cta.variant,
    };
  }

  async resolveRedirect(ctaId: string, input: { visitId?: string | null; visitProof?: string | null; visitorId?: string | null; userAgent?: string | null }) {
    const cta = await this.loadTrackedCta(ctaId);
    const workspaceId = requireStoredWorkspaceId(cta.page.workspaceId);
    const hasVerifiedVisit = isValidSmartLinkVisitProof(input.visitId, input.visitProof);
    const visit = hasVerifiedVisit && input.visitId
      ? await prisma.smartLinkPageVisit.findFirst({
          where: {
            id: input.visitId,
            pageId: cta.pageId,
            workspaceId,
            variantId: cta.variantId,
          },
        })
      : null;

    const ctaTypeSlug = ctaTypeDbToSlug[cta.type];
    const storedDestinationUrl = ['TELEGRAM_BOT', 'EMAIL', 'PHONE', 'WHATSAPP'].includes(cta.type)
      ? normalizeDestinationUrl(ctaTypeSlug, cta.destinationUrl)
      : assertStoredDestinationIsAllowed(cta.destinationUrl);
    const canAppendAttribution = !['TELEGRAM_BOT', 'EMAIL', 'PHONE'].includes(cta.type);
    const fallbackRedirectUrl = canAppendAttribution && cta.appendUtmParams && visit
      ? appendSmartLinkAttributionParams(storedDestinationUrl, {
        utmSource: visit.utmSource,
        utmMedium: visit.utmMedium,
        utmCampaign: visit.utmCampaign,
        utmTerm: visit.utmTerm,
        utmContent: visit.utmContent,
        gclid: visit.gclid,
        fbclid: visit.fbclid,
        ttclid: visit.ttclid,
        liFatId: visit.liFatId,
        msclkid: visit.msclkid,
        rawParams: visit.rawParams,
        clickId: visit.clickId,
        variantId: visit.clickId ? cta.variantId : null,
      }, {
        preserveQueryParams: cta.page.preserveQueryParams !== false,
        appendAdpulseClickId: cta.page.appendAdpulseClickId !== false,
      })
      : storedDestinationUrl;
    const shouldTrackClick = Boolean(visit)
      && (
        !isLikelyAutomatedSmartLinkUserAgent(input.userAgent)
        || process.env.AD_PULSE_SMART_LINK_TRACK_BOTS === 'true'
      );

    if (!cta.trackingEnabled || !shouldTrackClick) {
      return fallbackRedirectUrl;
    }

    let trackingToken: string | null = null;
    let redirectUrl = fallbackRedirectUrl;
    const messagingDestinationProvider = inferMessagingDestinationProvider(cta.type, fallbackRedirectUrl);

    try {
      if (messagingDestinationProvider) {
        let tokenCandidate = generateTrackingToken();
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await prisma.smartLinkTrackingToken.create({
              data: {
                token: trackingTokenDigest(tokenCandidate),
                userId: cta.userId,
                workspaceId,
                pageId: cta.pageId,
                variantId: cta.variantId,
                ctaId: cta.id,
                visitId: visit?.id || null,
                visitorId: visit?.visitorId || sanitizeOptionalText(input.visitorId, 120),
                sessionId: visit?.sessionId || null,
                utmSource: visit?.utmSource || null,
                utmMedium: visit?.utmMedium || null,
                utmCampaign: visit?.utmCampaign || null,
                utmTerm: visit?.utmTerm || null,
                utmContent: visit?.utmContent || null,
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                metadata: toNullableJson({
                  ctaType: ctaTypeDbToSlug[cta.type],
                  destinationProvider: messagingDestinationProvider,
                }),
              },
            });
            trackingToken = tokenCandidate;
            break;
          } catch (error) {
            if (isUniqueConstraintError(error) && attempt === 0) {
              tokenCandidate = generateTrackingToken();
              continue;
            }

            throw error;
          }
        }

        if (!trackingToken) {
          throw new Error('Unable to create Smart Link tracking token');
        }

        redirectUrl = appendMessagingSourceToken(fallbackRedirectUrl, messagingDestinationProvider, trackingToken);
      }

      await prisma.smartLinkPageCtaClick.create({
        data: {
          userId: cta.userId,
          workspaceId,
          pageId: cta.pageId,
          variantId: cta.variantId,
          ctaId: cta.id,
          visitId: visit?.id || null,
          visitorId: visit?.visitorId || sanitizeOptionalText(input.visitorId, 120),
          sessionId: visit?.sessionId || null,
          clickId: visit?.clickId || null,
          destinationUrl: attributionReferrer(redirectUrl) || ctaTypeSlug,
        },
      });

      await safeRecordSmartLinkPageEvent({
        projectId: cta.userId,
        workspaceId,
        pageId: cta.pageId,
        variantId: cta.variantId,
        visitId: visit?.id || null,
        visitorId: visit?.visitorId || sanitizeOptionalText(input.visitorId, 120) || 'anonymous',
        sessionId: visit?.sessionId || null,
        clickId: visit?.clickId || null,
        eventName: 'ADPULSE_CTA_CLICK',
        attribution: visit ? {
          source: visit.utmSource,
          medium: visit.utmMedium,
          campaign: visit.utmCampaign,
          term: visit.utmTerm,
          content: visit.utmContent,
          gclid: visit.gclid,
          fbclid: visit.fbclid,
          ttclid: visit.ttclid,
          liFatId: visit.liFatId,
          msclkid: visit.msclkid,
          referrer: attributionReferrer(visit.referrer),
        } : null,
        userAgent: input.userAgent,
        metadata: {
          ctaId: cta.id,
          ctaType: ctaTypeSlug,
          destinationOrigin: attributionReferrer(redirectUrl),
        },
      });

      await safeRecordSmartLinkPageEvent({
        projectId: cta.userId,
        workspaceId,
        pageId: cta.pageId,
        variantId: cta.variantId,
        visitId: visit?.id || null,
        visitorId: visit?.visitorId || sanitizeOptionalText(input.visitorId, 120) || 'anonymous',
        sessionId: visit?.sessionId || null,
        clickId: visit?.clickId || null,
        eventName: 'ADPULSE_REDIRECT',
        attribution: visit ? {
          source: visit.utmSource,
          medium: visit.utmMedium,
          campaign: visit.utmCampaign,
          term: visit.utmTerm,
          content: visit.utmContent,
          gclid: visit.gclid,
          fbclid: visit.fbclid,
          ttclid: visit.ttclid,
          liFatId: visit.liFatId,
          msclkid: visit.msclkid,
          referrer: attributionReferrer(visit.referrer),
        } : null,
        userAgent: input.userAgent,
        metadata: {
          ctaId: cta.id,
          ctaType: ctaTypeSlug,
          destinationOrigin: attributionReferrer(redirectUrl),
        },
      });
    } catch (error) {
      logger.warn('smart_link_cta_redirect_tracking_failed', {
        ctaId: cta.id,
        pageId: cta.pageId,
        variantId: cta.variantId,
        visitId: visit?.id || null,
        message: error instanceof Error ? error.message : 'Unknown Smart Link CTA redirect error',
      });
    }

    return redirectUrl;
  }

  async findTrackingToken(tokenValue: string): Promise<LoadedTrackingToken | null> {
    if (tokenValue.startsWith(TRACKING_TOKEN_DIGEST_PREFIX)) return null;

    const include = { cta: true, page: true, variant: true, visit: true } as const;
    const token = await prisma.smartLinkTrackingToken.findUnique({
      where: { token: trackingTokenDigest(tokenValue) },
      include,
    }) || await prisma.smartLinkTrackingToken.findUnique({
      where: { token: tokenValue },
      include,
    });

    if (!token) {
      return null;
    }

    if (token.status !== 'ACTIVE' || (token.expiresAt && token.expiresAt <= new Date())) {
      return null;
    }

    return token;
  }

  async markTrackingTokenConsumed(tokenValue: string, input: { consumedAt: Date; attributionTouchId?: string | null; metadata?: Record<string, unknown> | null }) {
    const token = await prisma.smartLinkTrackingToken.findUnique({
      where: { token: tokenValue },
      select: { metadata: true, status: true, expiresAt: true },
    });

    if (!token || token.status !== 'ACTIVE' || (token.expiresAt && token.expiresAt <= new Date())) {
      return null;
    }

    const currentMetadata = token.metadata && typeof token.metadata === 'object' && !Array.isArray(token.metadata)
      ? token.metadata as Record<string, unknown>
      : {};

    const updated = await prisma.smartLinkTrackingToken.updateMany({
      where: {
        token: tokenValue,
        status: 'ACTIVE',
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: new Date() } },
        ],
      },
      data: {
        status: 'CONSUMED',
        consumedAt: input.consumedAt,
        attributionTouchId: input.attributionTouchId || undefined,
        metadata: toNullableJson({
          ...currentMetadata,
          ...(input.metadata || {}),
        }),
      },
    });

    if (updated.count !== 1) {
      return null;
    }

    return prisma.smartLinkTrackingToken.findUnique({
      where: { token: tokenValue },
    });
  }

  async updateConsumedTrackingToken(tokenValue: string, input: { attributionTouchId?: string | null; metadata?: Record<string, unknown> | null }) {
    const token = await prisma.smartLinkTrackingToken.findUnique({
      where: { token: tokenValue },
      select: { metadata: true },
    });

    if (!token) {
      return null;
    }

    const currentMetadata = token.metadata && typeof token.metadata === 'object' && !Array.isArray(token.metadata)
      ? token.metadata as Record<string, unknown>
      : {};

    return prisma.smartLinkTrackingToken.update({
      where: { token: tokenValue },
      data: {
        attributionTouchId: input.attributionTouchId || undefined,
        metadata: toNullableJson({
          ...currentMetadata,
          ...(input.metadata || {}),
        }),
      },
    });
  }

  async consumeTrackingToken(input: ConsumeTrackingTokenInput) {
    const token = await this.findTrackingToken(input.token);
    if (!token) {
      throw new NotFoundError('Tracking token not found or expired');
    }

    const workspaceId = requireStoredWorkspaceId(token.page.workspaceId);
    await assertActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: token.userId });

    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) {
      throw new BadRequestError('occurredAt must be a valid ISO timestamp');
    }

    const eventType = sanitizeOptionalText(input.eventType, 120);
    const sourcePlatform = sanitizeOptionalText(input.sourcePlatform, 120);
    if (!eventType || !sourcePlatform) {
      throw new BadRequestError('eventType and sourcePlatform are required');
    }

    try {
      const metadata = token.metadata;
      const recordedType = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.ctaType : null;
      const ctaType = typeof recordedType === 'string' && Object.hasOwn(ctaTypeSlugToDb, recordedType)
        ? ctaTypeSlugToDb[recordedType as SmartLinkPageCtaTypeSlug]
        : token.cta.type;
      assertAllowedPublicTrackingEvent({ ctaType, eventType, sourcePlatform });
    } catch (error) {
      throw new BadRequestError(error instanceof Error ? error.message : 'Tracking token event type is not allowed');
    }

    const dedupeKey = sanitizeOptionalText(input.eventId, 191)
      || `smart_link_token:${token.token.startsWith(TRACKING_TOKEN_DIGEST_PREFIX) ? token.token : trackingTokenDigest(token.token)}:${eventType}:${sanitizeOptionalText(input.externalUserId, 191) || 'anonymous'}`;

    const claimedToken = await this.markTrackingTokenConsumed(token.token, {
      consumedAt: occurredAt,
      metadata: {
        consumedEventType: eventType,
        consumedSourcePlatform: sourcePlatform,
        externalUserId: sanitizeOptionalText(input.externalUserId, 191),
        externalSourceId: sanitizeOptionalText(input.externalSourceId, 191),
      },
    });

    if (!claimedToken) {
      throw new NotFoundError('Tracking token not found or expired');
    }

    const event = await adPulseEventStoreService.recordCommunityEvent({
      tenantId: token.userId,
      workspaceId,
      analyticsAnonymousId: token.visitorId,
      analyticsSessionId: token.sessionId,
      telegramUserId: sourcePlatform === 'telegram' ? sanitizeOptionalText(input.externalUserId, 191) : null,
      occurredAt,
      eventType,
      sourceApp: 'express',
      sourcePlatform,
      externalSourceId: sanitizeOptionalText(input.externalSourceId, 191) || token.ctaId,
      dedupeKey,
      metadata: {
        smartLinkPageId: token.pageId,
        smartLinkVariantId: token.variantId,
        smartLinkCtaId: token.ctaId,
        smartLinkVisitId: token.visitId,
      },
      rawPayload: null,
      attributionTouch: {
        sourceType: 'smart_link_tracking_token',
        sourcePlatform,
        externalSourceId: token.ctaId,
        source: token.utmSource,
        medium: token.utmMedium,
        campaign: token.utmCampaign,
        content: token.utmContent,
        term: token.utmTerm,
        referrer: attributionReferrer(token.visit?.referrer),
        landingUrl: reportingLandingPath(token.visit?.url),
        metadata: {
          smartLinkPageId: token.pageId,
          smartLinkVariantId: token.variantId,
          smartLinkCtaId: token.ctaId,
          smartLinkVisitId: token.visitId,
        },
      },
    });

    await this.updateConsumedTrackingToken(token.token, {
      attributionTouchId: event?.attributionTouchId || null,
      metadata: {
        consumedEventType: eventType,
        consumedSourcePlatform: sourcePlatform,
        externalUserId: sanitizeOptionalText(input.externalUserId, 191),
        externalSourceId: sanitizeOptionalText(input.externalSourceId, 191),
      },
    });

    return {
      handled: true,
      token: input.token,
      pageId: token.pageId,
      variantId: token.variantId,
      ctaId: token.ctaId,
    };
  }
}

export const smartLinkPagesService = new SmartLinkPagesService();
