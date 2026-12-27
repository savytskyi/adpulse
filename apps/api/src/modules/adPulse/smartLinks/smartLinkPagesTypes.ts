import type { ReportDataWarning } from '../types';

export const smartLinkPageStatusValues = ['draft', 'published', 'archived'] as const;
export const smartLinkPageVariantStatusValues = ['draft', 'active', 'archived'] as const;
export const smartLinkPageCtaTypeValues = ['telegram_bot', 'external_url', 'discord_invite', 'whatsapp', 'slack', 'app_store', 'google_play', 'email', 'phone', 'custom_redirect'] as const;
export const smartLinkPageTrafficModeValues = ['single', 'ab_test', 'smart_routing'] as const;
export const smartLinkExperimentGoalValues = ['CTA_CLICK', 'TELEGRAM_JOIN', 'LEAD', 'PURCHASE', 'REVENUE'] as const;
export const smartLinkExperimentStatusValues = ['RUNNING', 'PAUSED', 'ENDED'] as const;
export const smartLinkEventNameValues = [
  'ADPULSE_PAGE_VIEW',
  'ADPULSE_CTA_CLICK',
  'ADPULSE_REDIRECT',
  'ADPULSE_FORM_SUBMIT',
  'ADPULSE_TELEGRAM_OPEN',
  'ADPULSE_SLACK_OPEN',
  'ADPULSE_DISCORD_OPEN',
  'ADPULSE_WHATSAPP_OPEN',
  'ADPULSE_APP_STORE_OPEN',
  'ADPULSE_PURCHASE',
  'ADPULSE_LEAD',
  'ADPULSE_SIGNUP',
  'ADPULSE_CUSTOM',
] as const;
export const trackingProviderValues = [
  'META_PIXEL',
  'GOOGLE_GTAG',
  'GOOGLE_ANALYTICS_4',
  'GOOGLE_ADS',
  'TIKTOK_PIXEL',
  'LINKEDIN_INSIGHT',
  'POSTHOG',
  'MIXPANEL',
  'CUSTOM_SCRIPT',
] as const;
export const smartLinkSpacerSizeValues = ['sm', 'md', 'lg'] as const;
export const smartLinkPageBlockTypeValues = ['hero', 'text', 'image', 'buttonGroup', 'socialProof', 'spacer'] as const;

export type SmartLinkPageStatusSlug = (typeof smartLinkPageStatusValues)[number];
export type SmartLinkPageVariantStatusSlug = (typeof smartLinkPageVariantStatusValues)[number];
export type SmartLinkPageCtaTypeSlug = (typeof smartLinkPageCtaTypeValues)[number];
export type SmartLinkPageTrafficModeSlug = (typeof smartLinkPageTrafficModeValues)[number];
export type SmartLinkExperimentGoalSlug = (typeof smartLinkExperimentGoalValues)[number];
export type SmartLinkExperimentStatusSlug = (typeof smartLinkExperimentStatusValues)[number];
export type SmartLinkEventName = (typeof smartLinkEventNameValues)[number];
export type TrackingProviderSlug = (typeof trackingProviderValues)[number];
export type SmartLinkSpacerSizeSlug = (typeof smartLinkSpacerSizeValues)[number];

export type TrackingProviderConfigResponse = {
  id: string;
  trackingProfileId: string;
  provider: TrackingProviderSlug;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type TrackingProfileResponse = {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  providers: TrackingProviderConfigResponse[];
  createdAt: string;
  updatedAt: string;
};

export type SmartLinkPublicTrackingProvider = {
  id: string;
  provider: TrackingProviderSlug;
  name: string;
  config: Record<string, unknown>;
};

export type SmartLinkPublicTrackingResponse = {
  profileId: string;
  profileName: string;
  providers: SmartLinkPublicTrackingProvider[];
  eventMappings: Record<SmartLinkEventName, Partial<Record<TrackingProviderSlug, string>>>;
} | null;

export type SmartLinkHeroBlock = {
  id: string;
  type: 'hero';
  eyebrow?: string;
  title: string;
  subtitle?: string;
  primaryCtaId?: string;
  secondaryCtaId?: string;
};

export type SmartLinkTextBlock = {
  id: string;
  type: 'text';
  content: string;
};

export type SmartLinkImageBlock = {
  id: string;
  type: 'image';
  url: string;
  alt?: string;
};

export type SmartLinkButtonGroupBlock = {
  id: string;
  type: 'buttonGroup';
  ctaIds: string[];
};

export type SmartLinkSocialProofBlock = {
  id: string;
  type: 'socialProof';
  items: Array<{
    text: string;
    author?: string;
  }>;
};

export type SmartLinkSpacerBlock = {
  id: string;
  type: 'spacer';
  size: SmartLinkSpacerSizeSlug;
};

export type SmartLinkPageBlock =
  | SmartLinkHeroBlock
  | SmartLinkTextBlock
  | SmartLinkImageBlock
  | SmartLinkButtonGroupBlock
  | SmartLinkSocialProofBlock
  | SmartLinkSpacerBlock;

export type SmartLinkPageCtaResponse = {
  id: string;
  label: string;
  type: SmartLinkPageCtaTypeSlug;
  destinationUrl: string;
  trackingEnabled: boolean;
  appendUtmParams: boolean;
  openInNewTab: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SmartLinkPageVariantResponse = {
  id: string;
  name: string;
  status: SmartLinkPageVariantStatusSlug;
  trafficWeight: number;
  content: SmartLinkPageBlock[];
  ctas: SmartLinkPageCtaResponse[];
  createdAt: string;
  updatedAt: string;
};

export type SmartLinkPageListItemResponse = {
  id: string;
  name: string;
  slug: string;
  status: SmartLinkPageStatusSlug;
  publicUrl: string | null;
  variantCount: number;
  activeVariantCount: number;
  visitCount: number;
  ctaClickCount: number;
  ctr: number;
  primaryGoalCvr: number;
  activeExperimentStatus: string | null;
  updatedAt: string;
};

export type SmartLinkPageDetailResponse = {
  revision: number;
  id: string;
  name: string;
  slug: string;
  status: SmartLinkPageStatusSlug;
  trackingProfileId: string | null;
  trafficMode: SmartLinkPageTrafficModeSlug;
  preserveQueryParams: boolean;
  appendAdpulseClickId: boolean;
  publicUrl: string | null;
  templates: SmartLinkPageTemplateResponse[];
  destinationAllowlistRequired: boolean;
  trackingWebhookUrl: string;
  connectedTelegramBotUsername: string | null;
  variants: SmartLinkPageVariantResponse[];
  createdAt: string;
  updatedAt: string;
};

export type SmartLinkPageTemplateResponse = {
  id: string;
  name: string;
  description: string;
  ctaHint: string;
};

export type SmartLinkPageAnalyticsMetricRow = {
  label: string;
  visits: number;
  clicks: number;
  ctr: number;
  messagingStarts: number;
  telegramStarts: number;
  payments: number;
  /** Null when no sale in this row could be converted. */
  revenue: number | null;
  conversionRate: number;
  revenuePerVisitor: number | null;
};

export type SmartLinkPageAnalyticsResponse = {
  pageId: string;
  /** Currency of every revenue figure. Each sale is converted with the rate for its UTC conversion date. */
  currency: string;
  /** Sales counted in payments but missing from revenue because no exchange rate was available. */
  excludedPayments: number;
  warnings: ReportDataWarning[];
  summary: {
    visits: number;
    clicks: number;
    ctr: number;
    messagingStarts: number;
    telegramStarts: number;
    payments: number;
    revenue: number | null;
  };
  byVariant: Array<SmartLinkPageAnalyticsMetricRow & { variantId: string }>;
  byCta: SmartLinkPageAnalyticsMetricRow[];
  attributionModels: Array<{ model: string; payments: number; revenue: number | null }>;
  byUtmSource: Array<{ label: string; visits: number }>;
  byUtmCampaign: Array<{ label: string; visits: number }>;
  byDevice: Array<{ label: string; events: number }>;
};

export type SmartLinkPublicCtaResponse = {
  id: string;
  label: string;
  type: SmartLinkPageCtaTypeSlug;
  redirectUrl: string;
  openInNewTab: boolean;
};

export type SmartLinkPublicVariantResponse = {
  id: string;
  name: string;
  content: SmartLinkPageBlock[];
  ctas: SmartLinkPublicCtaResponse[];
};

export type SmartLinkPublicRenderResponse = {
  page: {
    id: string;
    name: string;
    slug: string;
    publicUrl: string;
  };
  visit: {
    id: string;
    visitorId: string;
    sessionId: string | null;
    clickId: string | null;
    proof: string;
  } | null;
  selectedVariant: SmartLinkPublicVariantResponse;
  tracking: SmartLinkPublicTrackingResponse;
};

export type SmartLinkPageEventResponse = {
  id: string;
  pageId: string;
  variantId: string | null;
  visitId: string | null;
  visitorId: string;
  sessionId: string | null;
  clickId: string | null;
  eventName: SmartLinkEventName;
  utmSource: string | null;
  utmCampaign: string | null;
  device: string | null;
  country: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type SmartLinkPageInsightResponse = {
  id: string;
  type: string;
  severity: 'INFO' | 'WARNING' | 'OPPORTUNITY';
  title: string;
  description: string;
  metadata: Record<string, unknown> | null;
  observation: {
    scope: 'all_recorded_history';
    firstEventAt: string | null;
    end: string;
    completeness: 'complete';
    eventCount: number;
    views: number;
    clicks: number;
    conversions: number;
    checked: string[];
  };
  createdAt: string;
};

export type SmartLinkPageExperimentResponse = {
  id: string | null;
  pageId: string;
  name: string;
  status: SmartLinkExperimentStatusSlug;
  primaryGoal: SmartLinkExperimentGoalSlug;
  startedAt: string;
  endedAt: string | null;
};
