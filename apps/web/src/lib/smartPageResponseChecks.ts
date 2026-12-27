import {
  isRecord, isText, isNullableText, isNumber, isNullableNumber, isArrayOf, optional, oneOf,
  isTimestamp, isCurrency, isCount,
} from './responseValues';
import { isReportingWarning } from './reportResponseChecks';
import type {
  SmartLinkPageAnalytics, SmartLinkPageDetail, SmartLinkPageListItem, SmartLinkPageTemplate, SmartLinkPublicRenderResponse,
} from './types';

const pageStatuses = ['draft', 'published', 'archived'];
const ctaTypes = ['telegram_bot', 'external_url', 'discord_invite', 'whatsapp', 'slack', 'app_store', 'google_play', 'email', 'phone', 'custom_redirect'];
const trackingProviders = ['META_PIXEL', 'GOOGLE_GTAG', 'GOOGLE_ANALYTICS_4', 'GOOGLE_ADS', 'TIKTOK_PIXEL', 'LINKEDIN_INSIGHT', 'POSTHOG', 'MIXPANEL', 'CUSTOM_SCRIPT'];
const eventNames = ['PAGE_VIEW', 'CTA_CLICK', 'REDIRECT', 'FORM_SUBMIT', 'TELEGRAM_OPEN', 'SLACK_OPEN', 'DISCORD_OPEN',
  'WHATSAPP_OPEN', 'APP_STORE_OPEN', 'PURCHASE', 'LEAD', 'SIGNUP', 'CUSTOM'].map((name) => `ADPULSE_${name}`);

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isBlock(value: unknown) {
  if (!isRecord(value) || !isText(value.id)) return false;
  switch (value.type) {
    case 'hero':
      return isText(value.title) && ['eyebrow', 'subtitle', 'primaryCtaId', 'secondaryCtaId'].every((key) => optional(value[key], isText));
    case 'text':
      return isText(value.content);
    case 'image':
      return isText(value.url) && optional(value.alt, isText);
    case 'buttonGroup':
      return isArrayOf(value.ctaIds, isText);
    case 'socialProof':
      return isArrayOf(value.items, (item) => isRecord(item) && isText(item.text) && optional(item.author, isText));
    case 'spacer':
      return oneOf(value.size, ['sm', 'md', 'lg']);
    default:
      return false;
  }
}

function isTemplate(value: unknown): value is SmartLinkPageTemplate {
  return isRecord(value) && isText(value.id) && isText(value.name) && isText(value.description) && isText(value.ctaHint);
}

function isCta(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isText(value.id) && isText(value.label) && oneOf(value.type, ctaTypes) && isBoolean(value.openInNewTab);
}

function isVariant(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isText(value.id) && isText(value.name) && isArrayOf(value.content, isBlock);
}

function isPageListItem(value: unknown): value is SmartLinkPageListItem {
  return isRecord(value) && isText(value.id) && isText(value.name) && isText(value.slug)
    && oneOf(value.status, pageStatuses) && isNullableText(value.publicUrl) && isTimestamp(value.updatedAt)
    && ['variantCount', 'activeVariantCount', 'visitCount', 'ctaClickCount'].every((key) => isCount(value[key]))
    && isNumber(value.ctr) && isNumber(value.primaryGoalCvr) && isNullableText(value.activeExperimentStatus);
}

export function readSmartPageList(value: unknown): SmartLinkPageListItem[] {
  if (!Array.isArray(value) || !value.every(isPageListItem)) throw new Error('Invalid Smart Pages list response');
  return value;
}

export function readSmartPageTemplates(value: unknown): SmartLinkPageTemplate[] {
  if (!Array.isArray(value) || !value.every(isTemplate)) throw new Error('Invalid Smart Page templates response');
  return value;
}

function isPageDetail(value: unknown): value is SmartLinkPageDetail {
  return isRecord(value) && isCount(value.revision) && isText(value.id) && isText(value.name) && isText(value.slug)
    && oneOf(value.status, pageStatuses) && isNullableText(value.trackingProfileId)
    && oneOf(value.trafficMode, ['single', 'ab_test', 'smart_routing']) && isNullableText(value.publicUrl)
    && isBoolean(value.preserveQueryParams) && isBoolean(value.appendAdpulseClickId)
    && isArrayOf(value.templates, isTemplate) && optional(value.destinationAllowlistRequired, isBoolean)
    && isText(value.trackingWebhookUrl) && isNullableText(value.connectedTelegramBotUsername)
    && isTimestamp(value.createdAt) && isTimestamp(value.updatedAt)
    && isArrayOf(value.variants, (variant) => isVariant(variant) && oneOf(variant.status, ['draft', 'active', 'archived'])
      && isNumber(variant.trafficWeight) && isTimestamp(variant.createdAt) && isTimestamp(variant.updatedAt)
      && isArrayOf(variant.ctas, (cta) => isCta(cta) && isText(cta.destinationUrl)
        && isBoolean(cta.trackingEnabled) && isBoolean(cta.appendUtmParams) && isTimestamp(cta.createdAt) && isTimestamp(cta.updatedAt)));
}

export function readSmartPageDetail(value: unknown): SmartLinkPageDetail {
  if (!isPageDetail(value)) throw new Error('Invalid Smart Page detail response');
  return value;
}

export function readSmartPageArchive(value: unknown) {
  if (!isRecord(value) || !isBoolean(value.success) || !isCount(value.revision)) throw new Error('Invalid Smart Page archive response');
  return { success: value.success, revision: value.revision };
}

function isMetricSet(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isCount(value.visits) && isCount(value.clicks) && isCount(value.telegramStarts)
    && optional(value.messagingStarts, isCount) && isNumber(value.payments) && isNumber(value.ctr) && isNumber(value.conversionRate)
    && isNullableNumber(value.revenue) && isNullableNumber(value.revenuePerVisitor);
}

function isAnalytics(value: unknown): value is SmartLinkPageAnalytics {
  return isRecord(value) && isText(value.pageId) && isCurrency(value.currency) && optional(value.excludedPayments, isNumber)
    && optional(value.warnings, (warnings) => isArrayOf(warnings, isReportingWarning)) && isMetricSet(value.summary)
    && isArrayOf(value.byVariant, (row) => isMetricSet(row) && isText(row.label) && optional(row.variantId, isText))
    && isArrayOf(value.byCta, (row) => isMetricSet(row) && isText(row.label))
    && isArrayOf(value.attributionModels, (row) => isRecord(row) && isText(row.model) && isNumber(row.payments) && isNullableNumber(row.revenue))
    && [value.byUtmSource, value.byUtmCampaign].every((rows) => isArrayOf(rows, (row) => isRecord(row) && isText(row.label) && isCount(row.visits)))
    && isArrayOf(value.byDevice, (row) => isRecord(row) && isText(row.label) && isCount(row.events));
}

export function readSmartPageAnalytics(value: unknown, pageId: string): SmartLinkPageAnalytics {
  if (!isAnalytics(value) || value.pageId !== pageId) throw new Error('Invalid Smart Page analytics response');
  return value;
}

function isProviderMapping(value: unknown) {
  return isRecord(value) && trackingProviders.every((provider) => optional(value[provider], isText));
}

function isTracking(value: unknown) {
  return isRecord(value) && isText(value.profileId) && isText(value.profileName)
    && isArrayOf(value.providers, (provider) => isRecord(provider) && isText(provider.id) && isText(provider.name)
      && oneOf(provider.provider, trackingProviders) && isRecord(provider.config))
    && isRecord(value.eventMappings) && eventNames.every((name) => isProviderMapping((value.eventMappings as Record<string, unknown>)[name]));
}

function isPublicRender(value: unknown): value is SmartLinkPublicRenderResponse {
  return isRecord(value) && isRecord(value.page) && isText(value.page.id) && isText(value.page.name)
    && isText(value.page.slug) && isText(value.page.publicUrl)
    && (value.visit === null || (isRecord(value.visit) && isText(value.visit.id) && isText(value.visit.visitorId)
      && isNullableText(value.visit.sessionId) && isNullableText(value.visit.clickId) && isText(value.visit.proof)))
    && isVariant(value.selectedVariant) && isArrayOf(value.selectedVariant.ctas, (cta) => isCta(cta) && isText(cta.redirectUrl))
    && (value.tracking === null || isTracking(value.tracking));
}

export function readSmartPageRender(value: unknown): SmartLinkPublicRenderResponse {
  if (!isPublicRender(value)) throw new Error('Invalid Smart Page render response');
  return value;
}
