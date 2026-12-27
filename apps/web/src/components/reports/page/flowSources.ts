import { getPlatformLabel } from '../../../lib/reportTable';
import type { CampaignRow } from '../../../lib/types';

export const otherCampaignNodeId = 'campaign:other';
export const notAttributedCampaignNodeId = 'campaign:not_attributed';
export const notAttributedSourceKey = 'not_attributed';
const notAttributedPaymentSourceSuffix = ':not_attributed';
export const paidAttributionSourceKeys = new Set(['meta', 'google', 'tiktok', 'linkedin', 'reddit', 'microsoft']);

export function formatSourceLabel(value: string): string {
  const normalized = value.trim();

  if (isNotAttributedPaymentSource(normalized)) {
    return `${formatSourceLabel(getPaymentAttributionBaseSource(normalized))} (not attributed)`;
  }

  const knownLabels: Record<string, string> = {
    apple_iap: 'Apple App Store',
    app_store: 'IAP (App Store)',
    facebook: 'Facebook',
    google: 'Google',
    google_play: 'Google Play',
    instagram: 'Instagram',
    iap: 'IAP (App Store)',
    link_clicks: 'Link clicks',
    ad_conversions: 'Ad conversions',
    telegram_bot_started: 'Telegram bot starts',
    meta: 'Meta Campaigns',
    paddle: 'Paddle',
    shopify: 'Shopify',
    stripe: 'Stripe',
    telegram: 'Telegram',
    tiktok: 'TikTok',
    wayforpay: 'WayForPay',
    website: 'Website',
    youtube: 'YouTube',
  };
  const key = normalized.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

  if (knownLabels[key]) {
    return knownLabels[key];
  }

  return normalized
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase()) || 'Unknown';
}

export function getNormalizedFlowSourceKey(value: string | null | undefined, fallback = notAttributedSourceKey) {
  return value?.trim().toLowerCase().replace(/\s+/g, '_') || fallback;
}

export function isNotAttributedPaymentSource(value: string | null | undefined) {
  return getNormalizedFlowSourceKey(value, '').endsWith(notAttributedPaymentSourceSuffix);
}

export function getPaymentAttributionBaseSource(value: string) {
  return isNotAttributedPaymentSource(value)
    ? value.trim().slice(0, -notAttributedPaymentSourceSuffix.length)
    : value.trim();
}

export function getFlowPlatformKey(label: string) {
  const lower = label.toLowerCase();

  if (lower.includes('instagram')) return 'instagram';
  if (lower.includes('facebook') || lower.includes('fb ')) return 'facebook_page';
  if (lower.includes('google') || lower.includes('search')) return 'google';
  if (lower.includes('youtube')) return 'youtube';
  if (lower.includes('tiktok')) return 'tiktok';
  if (lower.includes('linkedin')) return 'linkedin';
  if (lower.includes('reddit')) return 'reddit';
  if (lower.includes('meta')) return 'meta';

  return null;
}

export function getFlowSourceNodeId(source: string) {
  return `channel:${source.trim().toLowerCase().replace(/\s+/g, '_') || 'unknown'}`;
}

function getFlowSourceKeyFromNodeId(id: string) {
  return id.startsWith('channel:') ? id.slice('channel:'.length) : id;
}

export function isPaidAttributionSourceId(id: string) {
  return paidAttributionSourceKeys.has(getFlowSourceKeyFromNodeId(id));
}

export function isPaidAttributionSource(source: string) {
  return isPaidAttributionSourceId(getFlowSourceNodeId(source));
}

export function getInferredFlowChannelId(label: string) {
  return `channel:${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown'}`;
}

export function inferChannelLabel(row: CampaignRow) {
  const campaignText = row.campaignName.toLowerCase();

  if (campaignText.includes('to facebook page') || campaignText.includes('to facebook_page')) return 'Facebook Page';
  if (campaignText.includes('to website') || campaignText.includes('to site')) return 'Website';
  if (campaignText.includes('to discord')) return 'Discord';
  if (campaignText.includes('to instagram')) return 'Instagram';
  if (campaignText.includes('to telegram')) return 'Telegram';
  if (campaignText.includes('to youtube')) return 'YouTube';

  const text = `${row.campaignName} ${row.accountName} ${row.platform}`.toLowerCase();

  if (text.includes('instagram') || text.includes('ig ')) return 'Instagram';
  if (text.includes('facebook_page') || text.includes('facebook page')) return 'Facebook Page';
  if (text.includes('facebook') || text.includes('fb ')) return 'Facebook';
  if (text.includes('telegram')) return 'Telegram';
  if (text.includes('tiktok')) return 'TikTok';
  if (text.includes('youtube')) return 'YouTube';
  if (text.includes('search')) return 'Google Search';
  if (text.includes('website') || text.includes('site')) return 'Website';

  return getPlatformLabel(row.platform);
}
