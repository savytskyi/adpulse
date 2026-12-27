import type { ReportDataWarning } from '../types';

export type AttributionProviderSlug = 'appsflyer' | 'branch' | 'adjust' | 'singular';
export type AttributionProviderDb = 'APPSFLYER' | 'BRANCH' | 'ADJUST' | 'SINGULAR';
export type AttributionConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED';
export type AttributionAppPlatform = 'ios' | 'android' | 'other';
export type AttributionAppPlatformDb = 'IOS' | 'ANDROID' | 'OTHER';
export type AttributionEventType = 'install' | 'session' | 'purchase' | 'subscribe' | 'custom';
export type AttributionEventTypeDb = 'INSTALL' | 'SESSION' | 'PURCHASE' | 'SUBSCRIBE' | 'CUSTOM';
export type AttributionAttributionType = 'organic' | 'non_organic' | 'retargeting' | 'skan' | 'unknown';
export type AttributionAttributionTypeDb = 'ORGANIC' | 'NON_ORGANIC' | 'RETARGETING' | 'SKAN' | 'UNKNOWN';
export type AttributionIngestionSource = 'pull_api' | 'push_api' | 'master_api';
export type AttributionMatchStrength = 'direct' | 'weak' | 'unmatched';

export const ADPULSE_ATTRIBUTION_WEBHOOK_TOKEN_HEADER = 'x-adpulse-webhook-token';
export const knownAttributionProviderSlugs: AttributionProviderSlug[] = ['appsflyer', 'branch', 'adjust', 'singular'];
export const attributionProviderSlugs: AttributionProviderSlug[] = ['appsflyer'];

export const attributionProviderSlugToDb: Record<AttributionProviderSlug, AttributionProviderDb> = {
  appsflyer: 'APPSFLYER',
  branch: 'BRANCH',
  adjust: 'ADJUST',
  singular: 'SINGULAR',
};

export const attributionProviderDbToSlug: Record<AttributionProviderDb, AttributionProviderSlug> = {
  APPSFLYER: 'appsflyer',
  BRANCH: 'branch',
  ADJUST: 'adjust',
  SINGULAR: 'singular',
};

export const attributionAppPlatformToDb: Record<AttributionAppPlatform, AttributionAppPlatformDb> = {
  ios: 'IOS',
  android: 'ANDROID',
  other: 'OTHER',
};

export const attributionEventTypeToDb: Record<AttributionEventType, AttributionEventTypeDb> = {
  install: 'INSTALL',
  session: 'SESSION',
  purchase: 'PURCHASE',
  subscribe: 'SUBSCRIBE',
  custom: 'CUSTOM',
};

export const attributionAttributionTypeToDb: Record<AttributionAttributionType, AttributionAttributionTypeDb> = {
  organic: 'ORGANIC',
  non_organic: 'NON_ORGANIC',
  retargeting: 'RETARGETING',
  skan: 'SKAN',
  unknown: 'UNKNOWN',
};

const attributionProviderLabels: Record<AttributionProviderSlug, string> = {
  appsflyer: 'AppsFlyer',
  branch: 'Branch',
  adjust: 'Adjust',
  singular: 'Singular',
};

export function getAttributionProviderLabel(provider: AttributionProviderSlug) {
  return attributionProviderLabels[provider] || provider;
}

export interface AttributionProviderAppInput {
  externalAppId: string;
  name: string;
  appPlatform: AttributionAppPlatform;
  bundleId?: string | null;
  appStoreId?: string | null;
  timezone?: string | null;
  currency?: string | null;
  isSelected?: boolean;
  metadata?: Record<string, unknown> | null;
}

export interface AttributionProviderConnectionInput {
  apiToken: string;
  webhookSecret?: string | null;
  accountName?: string | null;
  externalAccountId?: string | null;
  metadata?: Record<string, unknown> | null;
  apps: AttributionProviderAppInput[];
}

export interface AttributionSyncInput {
  startDate: string;
  endDate: string;
  pullEvents: boolean;
  pullCohorts: boolean;
  pullLinks: boolean;
}

export interface StoredAttributionProviderAccount {
  id: string;
  userId: string;
  workspaceId: string;
  provider: AttributionProviderSlug;
  status: AttributionConnectionStatus;
  externalAccountId: string | null;
  accountName: string | null;
  apiToken: string | null;
  webhookSecret: string | null;
  metadata: Record<string, unknown> | null;
}

export interface StoredAttributionApp {
  id: string;
  userId: string;
  workspaceId: string | null;
  providerAccountId: string;
  provider: AttributionProviderSlug;
  externalAppId: string;
  name: string;
  appPlatform: AttributionAppPlatform;
  bundleId: string | null;
  appStoreId: string | null;
  timezone: string | null;
  currency: string | null;
  isSelected: boolean;
  metadata: Record<string, unknown> | null;
}

export interface AttributionProviderContext {
  account: StoredAttributionProviderAccount;
  apps: StoredAttributionApp[];
}

export interface NormalizedAttributionEvent {
  provider: AttributionProviderSlug;
  ingestionSource: AttributionIngestionSource;
  dedupeKey: string;
  appExternalId: string;
  eventType: AttributionEventType;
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
  appPlatform?: AttributionAppPlatform;
  attributionType: AttributionAttributionType;
  revenue?: number;
  currency?: string;
  deepLinkUrl?: string;
  externalLinkId?: string;
  externalEventId?: string;
  rawPayload: Record<string, unknown>;
}

export interface NormalizedAttributionCohort {
  provider: AttributionProviderSlug;
  dedupeKey: string;
  appExternalId: string;
  cohortDate: Date;
  retentionDay: number;
  mediaSource?: string;
  campaignName?: string;
  campaignId?: string;
  countryCode?: string;
  appPlatform?: AttributionAppPlatform;
  installs?: number | null;
  purchasers?: number | null;
  revenue?: number | null;
  currency?: string | null;
  retentionRate?: number | null;
  ltv?: number | null;
  rawPayload?: Record<string, unknown> | null;
}

export interface NormalizedAttributionLink {
  provider: AttributionProviderSlug;
  appExternalId: string;
  externalLinkId: string;
  url: string;
  linkType: string;
  name?: string | null;
  mediaSource?: string;
  campaignName?: string;
  campaignId?: string;
  rawPayload?: Record<string, unknown> | null;
}

export interface AttributionProviderSyncResult {
  events: NormalizedAttributionEvent[];
  cohorts: NormalizedAttributionCohort[];
  links: NormalizedAttributionLink[];
}

export interface AttributionProvider {
  readonly provider: AttributionProviderSlug;
  parseConnectionInput(input: unknown): AttributionProviderConnectionInput;
  sync(context: AttributionProviderContext, input: AttributionSyncInput): Promise<AttributionProviderSyncResult>;
  parseWebhookPayload(context: AttributionProviderContext, payload: unknown): Promise<AttributionProviderSyncResult>;
}

export interface AttributionProviderStatusResponse {
  provider: AttributionProviderSlug;
  label: string;
  status: AttributionConnectionStatus;
  isConfigured: boolean;
  accountName: string | null;
  lastSyncedAt: string | null;
  connectedAt: string | null;
  appCount: number;
  selectedAppCount: number;
  webhookUrl?: string | null;
  webhookHeaderName?: string | null;
  hasWebhookSecret?: boolean;
}

export interface AttributionAppItemResponse {
  id: string;
  provider: AttributionProviderSlug;
  providerLabel: string;
  appName: string;
  externalAppId: string;
  appPlatform: AttributionAppPlatform;
  isSelected: boolean;
  metadata: Record<string, unknown> | null;
}

export interface AttributionConnectionsOverviewResponse {
  statuses: AttributionProviderStatusResponse[];
  apps: AttributionAppItemResponse[];
}

export interface AttributionSyncResponse {
  provider: AttributionProviderSlug;
  label: string;
  status: AttributionConnectionStatus;
  startDate: string;
  endDate: string;
  importedEvents: number;
  importedCohorts: number;
  importedLinks: number;
  lastSyncedAt: string | null;
}

export interface MobileAttributionSummary {
  installs: number;
  cpi: number | null;
  appRevenue: number;
  installToPurchaseRate: number | null;
  roas: number | null;
  directMatchedInstalls: number;
  weakMatchedInstalls: number;
  unmatchedInstalls: number;
}

export interface MobileAttributionTimelinePoint {
  date: string;
  spend: number;
  installs: number;
  revenue: number;
}

export interface MobileAttributionCampaignRow {
  provider: AttributionProviderSlug;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  installs: number;
  sessions: number;
  purchases: number;
  subscriptions: number;
  revenue: number;
  matchedSpend: number;
  cpi: number | null;
  roas: number | null;
  installToPurchaseRate: number | null;
  matchStrength: AttributionMatchStrength;
}

export interface MobileAttributionMediaSourceRow {
  mediaSource: string | null;
  installs: number;
  purchases: number;
  revenue: number;
  matchedSpend: number;
  cpi: number | null;
  roas: number | null;
}

export interface MobileAttributionCohortRow {
  cohortDate: string;
  retentionDay: number;
  mediaSource: string | null;
  campaignId: string | null;
  campaignName: string | null;
  installs: number;
  purchasers: number;
  /** Null when no revenue in this row could be converted. */
  revenue: number | null;
  retentionRate: number | null;
  ltv: number | null;
}

export interface MobileAttributionCohortsResponse {
  startDate: string;
  endDate: string;
  currency: string;
  rows: MobileAttributionCohortRow[];
  warnings?: ReportDataWarning[];
}

export interface MobileAttributionInsightItem {
  type: 'low_quality_traffic' | 'scale_candidate' | 'delayed_conversions' | 'organic_brand_lift';
  tone: 'positive' | 'warning' | 'neutral';
  title: string;
  description: string;
  evidence: Record<string, unknown>;
}

export interface MobileAttributionReportResponse {
  startDate: string;
  endDate: string;
  currency: string;
  summary: MobileAttributionSummary;
  timeline: MobileAttributionTimelinePoint[];
  campaigns: MobileAttributionCampaignRow[];
  mediaSources: MobileAttributionMediaSourceRow[];
  cohorts: MobileAttributionCohortRow[];
  insights: MobileAttributionInsightItem[];
  /** Present when revenue was left out or converted with a provisional exchange rate. */
  warnings?: ReportDataWarning[];
}
