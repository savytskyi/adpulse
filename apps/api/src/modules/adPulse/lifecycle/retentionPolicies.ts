import type {
  AdPlatform, AttributionProvider, PaymentIntegrationProvider, SocialAudienceProvider,
} from '../../../generated/prisma/client';

/**
 * How long each provider lets us keep its data. Every number comes from the provider's own published rule, read on
 * 2026-12-23. Where a provider publishes no period, `basis` says so and nothing is deleted automatically: we do not
 * make up a number. docs/data-lifecycle.md explains the choices.
 */
export type PolicyBasis =
  /** The provider publishes this period. */
  | 'official'
  /** We read the provider's terms and they name no period. */
  | 'none_published'
  /** The terms could not be read, so the operator has to check them. */
  | 'unverified';

export type ProviderDataSources = {
  ads?: AdPlatform;
  audience?: SocialAudienceProvider[];
  /** `SocialAudienceAuthConnection.provider` values. */
  audienceAuth?: string[];
  organic?: string[];
  messaging?: string[];
  payments?: PaymentIntegrationProvider;
  attribution?: AttributionProvider;
  telegram?: boolean;
  /** Provider names in the audience CRM and in the event store. */
  people?: string[];
};

export type ProviderPolicy = {
  key: string;
  label: string;
  sources: ProviderDataSources;
  basis: PolicyBasis;
  policyUrl: string | null;
  /** Stored provider data may not become older than this. */
  maxAgeDays?: number;
  /** Data goes when a broken authorization was not renewed for this long. */
  maxDaysWithoutAuthorization?: number;
  /** After a disconnect: when the deletion starts, and the provider's own deadline. */
  afterDisconnect?: { startDays: number; deadlineDays: number };
  /** Orders and refunds are bookkeeping records, so an operator may have to keep them longer than the provider's rule. */
  holdsFinancialRecords?: boolean;
  /** Where the person removes the access when we cannot do it for them. */
  manualRevocation?: string;
};

export const providerPolicies: readonly ProviderPolicy[] = [
  {
    key: 'meta', label: 'Meta Ads', sources: { ads: 'META' }, basis: 'none_published',
    policyUrl: 'https://developers.facebook.com/terms/',
    manualRevocation: 'Facebook: Settings, Business integrations',
  },
  {
    key: 'meta_pages', label: 'Facebook Pages and Instagram',
    sources: {
      audience: ['FACEBOOK_PAGE', 'INSTAGRAM'], audienceAuth: ['meta'], organic: ['facebook_page', 'instagram'],
      people: ['facebook_page', 'instagram'],
    },
    basis: 'none_published', policyUrl: 'https://developers.facebook.com/terms/',
    manualRevocation: 'Facebook: Settings, Business integrations',
  },
  {
    key: 'meta_messaging', label: 'Messenger, Instagram messages and WhatsApp',
    sources: {
      audienceAuth: ['meta_messaging', 'whatsapp_messaging'],
      messaging: ['facebook_messenger', 'instagram_messaging', 'whatsapp_business'],
      people: ['facebook_messenger', 'instagram_messaging', 'whatsapp_business', 'whatsapp_business_messaging'],
    },
    basis: 'none_published', policyUrl: 'https://developers.facebook.com/terms/',
    manualRevocation: 'Facebook: Settings, Business integrations',
  },
  {
    key: 'google', label: 'Google Ads', sources: { ads: 'GOOGLE' }, basis: 'none_published',
    policyUrl: 'https://developers.google.com/google-ads/api/docs/api-policy/terms',
    manualRevocation: 'https://myaccount.google.com/connections',
  },
  {
    key: 'youtube', label: 'YouTube',
    sources: { audience: ['YOUTUBE'], audienceAuth: ['youtube'], people: ['youtube'] },
    basis: 'official', policyUrl: 'https://developers.google.com/youtube/terms/developer-policies',
    maxDaysWithoutAuthorization: 30, afterDisconnect: { startDays: 1, deadlineDays: 7 },
    manualRevocation: 'https://myaccount.google.com/connections',
  },
  {
    key: 'linkedin', label: 'LinkedIn Ads', sources: { ads: 'LINKEDIN' }, basis: 'official',
    policyUrl: 'https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements',
    maxAgeDays: 365, afterDisconnect: { startDays: 3, deadlineDays: 10 },
    manualRevocation: 'LinkedIn: Settings, Data privacy, Permitted services',
  },
  {
    key: 'tiktok', label: 'TikTok Ads', sources: { ads: 'TIKTOK' }, basis: 'unverified', policyUrl: null,
    manualRevocation: 'TikTok Business Center: remove the app authorization',
  },
  {
    key: 'reddit', label: 'Reddit', sources: { ads: 'REDDIT', organic: ['reddit'] }, basis: 'unverified', policyUrl: null,
    manualRevocation: 'https://www.reddit.com/prefs/apps',
  },
  {
    key: 'x', label: 'X', sources: { organic: ['x'] }, basis: 'none_published',
    policyUrl: 'https://docs.x.com/developer-terms/policy',
    manualRevocation: 'https://x.com/settings/connected_apps',
  },
  {
    key: 'threads', label: 'Threads', sources: { organic: ['threads'] }, basis: 'none_published',
    policyUrl: 'https://developers.facebook.com/terms/',
    manualRevocation: 'Threads: Settings, Website permissions',
  },
  {
    // Slack counts 14 business days. Calendar days are never later than that.
    key: 'slack', label: 'Slack',
    sources: { audience: ['SLACK'], audienceAuth: ['slack'], people: ['slack'] },
    basis: 'official', policyUrl: 'https://docs.slack.dev/developer-policy/',
    afterDisconnect: { startDays: 7, deadlineDays: 14 },
    manualRevocation: 'Slack: Manage apps, remove the app',
  },
  {
    key: 'discord', label: 'Discord',
    sources: { audience: ['DISCORD'], audienceAuth: ['discord'], people: ['discord'] },
    basis: 'unverified', policyUrl: null, manualRevocation: 'Discord: User settings, Authorized apps',
  },
  {
    key: 'telegram', label: 'Telegram',
    sources: { audience: ['TELEGRAM'], telegram: true, people: ['telegram', 'telegram_messaging'] },
    basis: 'none_published', policyUrl: 'https://telegram.org/tos/bot-developers',
    manualRevocation: 'Telegram: revoke the bot token in @BotFather',
  },
  {
    key: 'shopify', label: 'Shopify', sources: { payments: 'SHOPIFY', people: ['shopify'] }, basis: 'official',
    policyUrl: 'https://www.shopify.com/legal/api-terms',
    afterDisconnect: { startDays: 14, deadlineDays: 30 }, holdsFinancialRecords: true,
    manualRevocation: 'Shopify admin: Settings, Apps and sales channels, uninstall the app',
  },
  {
    key: 'stripe', label: 'Stripe', sources: { payments: 'STRIPE', people: ['stripe'] }, basis: 'none_published',
    policyUrl: 'https://stripe.com/legal/ssa', holdsFinancialRecords: true,
    manualRevocation: 'Stripe Dashboard: Developers, API keys, delete the restricted key',
  },
  {
    key: 'paddle', label: 'Paddle', sources: { payments: 'PADDLE', people: ['paddle'] }, basis: 'none_published',
    policyUrl: null, holdsFinancialRecords: true,
    manualRevocation: 'Paddle: Developer tools, Authentication, revoke the key and the notification destination',
  },
  {
    key: 'wayforpay', label: 'WayForPay', sources: { payments: 'WAYFORPAY', people: ['wayforpay'] }, basis: 'none_published',
    policyUrl: null, holdsFinancialRecords: true, manualRevocation: 'WayForPay: regenerate the merchant secret key',
  },
  {
    key: 'apple_iap', label: 'Apple In-App Purchase', sources: { payments: 'APPLE_IAP', people: ['apple_iap'] }, basis: 'none_published',
    policyUrl: null, holdsFinancialRecords: true,
    manualRevocation: 'App Store Connect: Users and Access, Integrations, revoke the key',
  },
  {
    key: 'google_play', label: 'Google Play', sources: { payments: 'GOOGLE_PLAY', people: ['google_play'] }, basis: 'none_published',
    policyUrl: null, holdsFinancialRecords: true,
    manualRevocation: 'Google Cloud: IAM, Service accounts, delete the key',
  },
  {
    key: 'appsflyer', label: 'AppsFlyer', sources: { attribution: 'APPSFLYER' }, basis: 'none_published',
    policyUrl: 'https://support.appsflyer.com/marketers/docs/user-level-data-retention',
    manualRevocation: 'AppsFlyer: Security center, reset the API token',
  },
];

export function findProviderPolicy(key: string): ProviderPolicy | undefined {
  return providerPolicies.find((policy) => policy.key === key);
}

const day = 24 * 60 * 60 * 1000;

export function daysAfter(date: Date, days: number) {
  return new Date(date.getTime() + days * day);
}

/**
 * Data that became too old is only counted until the operator turns deletion on. An update must never remove records of
 * an existing installation without a decision.
 */
export function isRetentionEnforced(env: NodeJS.ProcessEnv = process.env) {
  return env.ADPULSE_PROVIDER_RETENTION?.trim().toLowerCase() === 'enforce';
}
