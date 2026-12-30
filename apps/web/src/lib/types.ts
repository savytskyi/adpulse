import type { CoverageMetric } from '../../../api/src/modules/adPulse/reportMetricPolicy';
import type {
  AccountInterpretationSummary,
  FunnelType,
  PrimaryKpi,
} from './accountInterpretation';
import type { AudienceGrowthMetricSummary } from './audienceGrowthMetrics';
import type { ReportAttributionModel } from './reportAttribution';

export interface FrontendUser {
  id: string;
  email: string | null;
  phoneNumber?: string | null;
  name: string;
  profilePhotoUrl?: string | null;
  gravatarUrl?: string | null;
  emailVerified?: boolean;
  isStaff?: boolean;
  preferredCurrency?: string;
}

export type SocialAuthProvider = 'google' | 'apple';

export interface AttributionData {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  referrer: string | null;
  landingPath: string | null;
  landingUrl: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  msclkid: string | null;
  adId: string | null;
  adSetId: string | null;
  externalCampaignId: string | null;
  rawParams: Record<string, string> | null;
  firstSeenAt: string | null;
}

export interface AttributionContext {
  firstTouch: AttributionData | null;
  latestTouch: AttributionData | null;
  touches: AttributionData[];
}

export interface AuthResponse {
  user: FrontendUser;
  access: string;
  isNewUser?: boolean;
}

export interface AuthTokensResponse {
  access: string;
}

export type WorkspaceRole = 'OWNER' | 'GUEST';

export interface WorkspaceAccess {
  id: string;
  name: string;
  ownerUserId: string;
  role: WorkspaceRole;
  /** To work in the workspace. Only `role` says who owns it. */
  canWrite: boolean;
  /** The role that an edition gave this person. */
  grantedRole?: string;
}

export interface WorkspaceSummary extends WorkspaceAccess {
  domainRatingTarget?: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  memberCount: number;
  createdAt: string;
}

export interface WorkspaceSettingsResponse {
  id: string;
  name: string;
  domainRatingTarget: string | null;
  updatedAt: string;
  /** The settings are saved, but Ahrefs did not answer for the domain. */
  domainRatingUnavailable?: boolean;
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  role: WorkspaceRole;
  name: string;
  email: string | null;
  profilePhotoUrl?: string | null;
  createdAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
}

export interface WorkspaceMembersResponse {
  members: WorkspaceMember[];
  invitations: WorkspaceInvitation[];
}

export interface WorkspaceInvitationPreview {
  email: string;
  workspaceName: string;
  invitedByName: string | null;
  invitedByEmail: string | null;
  expiresAt: string;
}


/** Reconciles campaign rows with the conversions credited in the same period. */
export interface AttributedRevenueReconciliation {
  status: 'available' | 'unavailable';
  dateBasis: 'conversion_day';
  attributionModel: string;
  /** Absent in runs saved with v1. */
  attributionModelVersion?: string;
  /** Converted revenue assigned to campaigns. */
  assigned: number | null;
  /** True when assigned revenue is a subtotal due to missing exchange rates. */
  assignedIncomplete?: boolean;
  /** Credited revenue with no campaign row. Null when a filter makes its owner unknowable. */
  unassigned: number | null;
  /** assigned + unassigned. Null whenever unassigned is null. */
  total: number | null;
  unassignedByReason: { noCampaign: number; campaignNotInReport: number; ambiguousCampaign: number; notAttributed?: number } | null;
}

export interface MetricSummary {
  partialMetrics?: CoverageMetric[];
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm?: number | null;
  conversions: number | null;
  conversionRate?: number | null;
  cpa: number | null;
  instagramFollows?: number | null;
  costPerInstagramFollow?: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  newAudience?: number | null;
  costPerNewAudience?: number | null;
  audienceLoss?: number | null;
  audienceLeakRate?: number | null;
  audienceRevenue?: number | null;
  audiencePaybackRatio?: number | null;
  revenue: number | null;
  roas: number | null;
  /** Conversion value as the ad platform reported it. Never added to revenue. */
  providerConversionValue?: number | null;
}

export interface CampaignRow {
  partialMetrics?: CoverageMetric[];
  platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit';
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  cpa: number | null;
  instagramFollows?: number | null;
  costPerInstagramFollow?: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  /** Campaign-attributed purchases, dated by conversion day. */
  revenue: number | null;
  roas: number | null;
  providerConversionValue?: number | null;
  deltas: {
    spend?: number;
    revenue?: number;
    ctr?: number;
    cpc?: number;
    cpm?: number;
    cpa?: number;
    roas?: number;
    impressions?: number;
    clicks?: number;
    conversions?: number;
    instagramFollows?: number;
    costPerInstagramFollow?: number;
    instagramProfileVisits?: number;
    costPerInstagramProfileVisit?: number;
  };
}

export interface ReportTrendPoint {
  date: string;
  rows: CampaignRow[];
  summary: MetricSummary;
  unassignedRevenue?: number | null;
}

export interface ReportTrendComparison {
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  warnings?: ReportDataWarning[];
  summary?: MetricSummary;
  deltas?: ReportSummaryDeltaSet;
  startDate: string;
  endDate: string;
  points: ReportTrendPoint[];
}

export interface ReportTrendResponse {
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  points: ReportTrendPoint[];
  warnings?: ReportDataWarning[];
  summary?: MetricSummary;
  distribution?: Omit<ReportDistributionResponse, 'startDate' | 'endDate' | 'currency' | 'warnings' | 'provenance'>;
  comparison: ReportTrendComparison | null;
}

export interface ReportHourlyCell {
  dayOfWeek: number;
  dayLabel: string;
  hour: number;
  rows: CampaignRow[];
  summary: MetricSummary;
}

export type ReportHourlyAvailabilityStatus = 'available' | 'unsupported' | 'no_data' | 'temporary_failure';

export interface ReportHourlyAvailability {
  status: ReportHourlyAvailabilityStatus;
  failedPlatforms: Array<CampaignRow['platform']>;
}

export interface ReportHourlyResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  cells: ReportHourlyCell[];
  availability?: ReportHourlyAvailability;
  unsupportedPlatforms: Array<'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit'>;
  warnings?: ReportDataWarning[];
}

export type ConversionBreakdownAvailability = 'available' | 'partial' | 'unavailable';
export type ConversionBreakdownRowAvailability = 'full' | 'partial';
export type ConversionQualityTier = 'purchase' | 'paid_subscription' | 'trial' | 'lead' | 'signup' | 'audience_join' | 'profile_visit' | 'engagement' | 'traffic_click' | 'unknown';
export type ConversionStrength = 'hard' | 'medium' | 'soft' | 'diagnostic';

export interface ConversionBreakdownRow {
  platform: CampaignRow['platform'];
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  entityLevel?: 'campaign' | 'adset' | 'ad';
  entityId?: string | null;
  entityName?: string | null;
  adSetId?: string | null;
  adSetName?: string | null;
  status: string;
  conversionKey: string;
  conversionLabel: string;
  sourceLabel: string | null;
  count: number;
  value: number | null;
  attributedCostPerConversion?: number | null;
  conversionQualityTier?: ConversionQualityTier;
  conversionStrength?: ConversionStrength;
  availability: ConversionBreakdownRowAvailability;
  metadata?: Record<string, unknown> | null;
}

export interface ConversionBreakdownSummary {
  retrievalCompleteness?: 'complete' | 'partial' | 'failed';
  totalConversions: number | null;
  totalConversionValue: number | null;
  audienceGrowthMetric?: AudienceGrowthMetricSummary | null;
  breakdownAvailability: ConversionBreakdownAvailability;
  breakdownNotes: string[];
  unsupportedPlatforms: Array<CampaignRow['platform']>;
  partialPlatforms: Array<CampaignRow['platform']>;
  rows: ConversionBreakdownRow[];
}

export interface ReportConversionBreakdownResponse extends ConversionBreakdownSummary {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  warnings?: ReportDataWarning[];
}

export interface ReportSummaryDeltaSet {
  spend?: number;
  revenue?: number;
  roas?: number;
  conversions?: number;
  cpa?: number;
  instagramFollows?: number;
  costPerInstagramFollow?: number;
  instagramProfileVisits?: number;
  costPerInstagramProfileVisit?: number;
  cpc?: number;
  cpm?: number;
  ctr?: number;
  impressions?: number;
  clicks?: number;
}

export interface ReportSummaryResponse {
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  /** Null when no ad account in the scope returned data. */
  summary: MetricSummary | null;
  warnings?: ReportDataWarning[];
  comparison: {
    startDate: string;
    endDate: string;
    summary: MetricSummary;
    deltas: ReportSummaryDeltaSet;
  } | null;
}

export interface ReportDistributionItem {
  platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit';
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  value: number;
}

export interface ReportDistributionResponse {
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  spendByPlatform: Array<{ platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit'; value: number }>; 
  spendByCampaign: ReportDistributionItem[];
  revenueByCampaign: ReportDistributionItem[];
  conversionsByCampaign: ReportDistributionItem[];
  instagramFollowsByCampaign?: ReportDistributionItem[];
  instagramProfileVisitsByCampaign?: ReportDistributionItem[];
  warnings?: ReportDataWarning[];
}

type AdHistoryCoverageStatus = 'COMPLETE' | 'EMPTY' | 'PARTIAL' | 'FAILED' | 'UNSUPPORTED';

export interface IntegrationAccount {
  historyCoverage?: {
    verifiedFrom: string | null;
    verifiedThrough: string | null;
    firstIncompleteDay: {
      date: string;
      campaign: AdHistoryCoverageStatus;
      performance: AdHistoryCoverageStatus;
      conversion: AdHistoryCoverageStatus;
    } | null;
  };
  id: string;
  name: string;
  externalAccountId: string;
  isSelected: boolean;
  currency: string | null;
  timezone: string | null;
}

export interface IntegrationItem {
  platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit' | 'telegram';
  status: string;
  accountCount: number;
  selectedAccountIds: string[];
  accounts: IntegrationAccount[];
  enabled?: boolean;
}

export type AudienceProvider = 'instagram' | 'facebook_page' | 'telegram' | 'discord' | 'slack' | 'youtube';
export type AudienceMetricMode = 'growth' | 'total';
export type SpendProvider = 'meta_ads' | 'google_ads' | 'tiktok_ads' | 'linkedin_ads' | 'reddit_ads';
export type PaymentProvider = 'stripe' | 'apple_iap' | 'google_play' | 'wayforpay' | 'shopify' | 'paddle';
export type AttributionProvider = 'appsflyer' | 'branch' | 'adjust' | 'singular';
export type AttributionAppPlatform = 'ios' | 'android' | 'other';
export type ConnectionStatus = 'CONNECTED' | 'RECONNECT_REQUIRED' | 'DISCONNECTED' | 'UNKNOWN';
export type AttributionConfidence = 'direct' | 'probable' | 'directional' | 'unknown';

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

export interface AttributionConnectionInput {
  accountName?: string | null;
  externalAccountId?: string | null;
  apiToken: string;
  webhookSecret?: string | null;
  metadata?: Record<string, unknown> | null;
  apps: AttributionProviderAppInput[];
}

export interface AttributionConnectionStatus {
  provider: AttributionProvider;
  label: string;
  status: ConnectionStatus;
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

export interface AttributionAppItem {
  id: string;
  provider: AttributionProvider;
  providerLabel: string;
  appName: string;
  externalAppId: string;
  appPlatform: AttributionAppPlatform;
  isSelected: boolean;
  metadata: Record<string, unknown> | null;
}

export interface AttributionConnectionsOverview {
  statuses: AttributionConnectionStatus[];
  apps: AttributionAppItem[];
}

export interface AttributionSyncResponse {
  provider: AttributionProvider;
  label: string;
  status: ConnectionStatus;
  startDate: string;
  endDate: string;
  importedEvents: number;
  importedCohorts: number;
  importedLinks: number;
  lastSyncedAt: string | null;
}

export interface WayForPayConnectionInput {
  merchantAccount: string;
  secretKey: string;
}

export interface PaddleConnectionInput {
  apiKey: string;
  webhookSecret: string;
  environment: 'production' | 'sandbox';
}

export interface ShopifyConnectionInput {
  shop: string;
  redirectUri: string;
}

export interface ShopifyOAuthCompleteInput {
  code: string;
  state: string;
  shop: string;
  hmac: string;
  platform?: 'shopify';
  host?: string | null;
  timestamp?: string | null;
}

export interface AppleIapConnectionInput {
  appName: string;
  bundleId: string;
  appAppleId?: string | null;
  issuerId: string;
  keyId: string;
  privateKey: string;
  webhookSecret: string;
  environment: 'sandbox' | 'production';
}

export interface GooglePlayConnectionInput {
  appName: string;
  packageName: string;
  serviceAccountJson: string;
  webhookSecret: string;
  productCatalogJson?: string;
}

export interface PaymentConnectionStatus {
  provider: PaymentProvider;
  label: string;
  status: ConnectionStatus;
  isConfigured: boolean;
  accountName: string | null;
  lastSyncedAt: string | null;
  connectedAt: string | null;
  appName?: string | null;
  appIdentifier?: string | null;
  appIdentifierLabel?: string | null;
  environment?: string | null;
  webhookUrl?: string | null;
  webhookHeaderName?: string | null;
  hasWebhookSecret?: boolean;
  supportsSync?: boolean;
}

export interface PaymentConnectionsOverview {
  statuses: PaymentConnectionStatus[];
}

export interface AudienceConnectionStatus {
  provider: AudienceProvider;
  label: string;
  status: ConnectionStatus;
  isConfigured: boolean;
  availableCount: number;
  selectedCount: number;
  lastSyncedAt: string | null;
}

export interface AudienceSourceItem {
  id: string;
  provider: AudienceProvider;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  isSelected: boolean;
  status: ConnectionStatus;
  lastSyncedAt: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AudienceConnectionsOverview {
  statuses: AudienceConnectionStatus[];
  sources: AudienceSourceItem[];
}

export type ConversationAttributionConfidence = 'exact' | 'strong_inferred' | 'weak_inferred' | 'unknown';

export interface ConversationEventItem {
  id: string;
  conversationId: string | null;
  personId: string | null;
  personLabel: string | null;
  personEmail?: string | null;
  personPhone?: string | null;
  personUsername?: string | null;
  provider: string;
  providerAccountId?: string | null;
  providerAccountLabel?: string | null;
  eventType: string;
  occurredAt: string;
  sourceToken: string | null;
  sourceType: string | null;
  sourceCampaign: string | null;
  converted: boolean | null;
  attributionConfidence: ConversationAttributionConfidence | string;
  timeToPurchaseDays?: number | null;
  paymentAt?: string | null;
}

export interface ConversationSummaryResponse {
  totalConversationsStarted: number;
  convertedConversations: number;
  conversionRateFromConversation?: number | null;
  averageTimeToPurchaseDays: number | null;
  medianTimeToPurchaseDays?: number | null;
  averageTimeFromConversationToPayment?: number | null;
  medianTimeFromConversationToPayment?: number | null;
  topChannel: string | null;
  bestChannel?: string | null;
  conversationsWithKnownSourceToken: number;
  conversationsByProvider: Array<{ provider: string; count: number }>;
  providerAccounts?: Array<{ provider: string; providerAccountId: string; displayName: string | null; count: number }>;
  topSources: Array<{ sourceToken: string; sourceType: string | null; count: number; converted?: number; conversionRate?: number }>;
  topProvidersByConversionRate?: Array<{ provider: string; conversations: number; converted: number; conversionRate: number; averageTimeToPurchaseDays: number | null }>;
  topProvidersByTimeToPurchase?: Array<{ provider: string; conversations: number; converted: number; conversionRate: number; averageTimeToPurchaseDays: number | null }>;
  recentConversationEvents: ConversationEventItem[];
}

export interface ConversationEventsResponse {
  events: ConversationEventItem[];
}

export interface ConversationTimelineItem {
  id: string;
  type: 'conversation_event' | 'payment';
  eventType: string;
  provider: string;
  occurredAt: string;
  conversationId?: string | null;
  amount?: number;
  currency?: string;
  paymentSource?: string;
  attributionConfidence?: string;
}

export interface ConversationTimelineResponse {
  personId: string;
  timeline: ConversationTimelineItem[];
}

export type MessagingIntegrationStatus = 'CONNECTED' | 'DISCONNECTED' | 'COMING_SOON' | 'UNKNOWN' | 'NEEDS_REVIEW' | 'ERROR';

export interface MessagingIntegrationProviderStatus {
  provider: string;
  label: string;
  status: MessagingIntegrationStatus;
  permissionStatus: string;
  tracks: string;
  lastEventReceivedAt: string | null;
  setupPath: string | null;
  isActionable: boolean;
  webhookStatus?: string | null;
  webhookUrl?: string | null;
  requiredPermissions?: string[];
  lastError?: string | null;
}

export interface MessagingIntegrationsOverview {
  providers: MessagingIntegrationProviderStatus[];
}

export type MetaMessagingProvider = 'instagram_messaging' | 'facebook_messenger';

export interface MetaMessagingAccountOption {
  id: string;
  provider: MetaMessagingProvider;
  sourceProvider: 'instagram' | 'facebook_page';
  providerAccountId: string;
  displayName: string;
  isConnected: boolean;
  status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
  lastError: string | null;
  metadata: Record<string, unknown> | null;
}

export interface MetaMessagingAccountsResponse {
  provider: MetaMessagingProvider;
  isConfigured: boolean;
  authStatus: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED' | 'UNKNOWN';
  accounts: MetaMessagingAccountOption[];
  selectedAccountIds: string[];
}

export interface WhatsAppMessagingManualConnectInput {
  wabaId?: string | null;
  phoneNumberId: string;
  displayName?: string | null;
  accessToken?: string | null;
  webhookVerifyToken?: string | null;
  permissions?: string[] | null;
  metadata?: Record<string, unknown> | null;
}

export interface WhatsAppMessagingAccountOption {
  id: string;
  wabaId: string;
  phoneNumberId: string;
  displayName: string;
  isConnected: boolean;
  status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
  lastError: string | null;
  metadata: Record<string, unknown> | null;
}

export interface WhatsAppMessagingAccountsResponse {
  isConfigured: boolean;
  authStatus: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED' | 'UNKNOWN';
  accounts: WhatsAppMessagingAccountOption[];
  lastError?: string | null;
  selectedAccountIds: string[];
}

export type OrganicSocialProvider = 'x' | 'threads' | 'facebook_page' | 'instagram' | 'reddit';

export interface OrganicSocialMetricRow {
  date: string;
  provider: OrganicSocialProvider;
  providerLabel: string;
  externalAccountId: string;
  sourceName: string | null;
  sourceUsername: string | null;
  timezone: string | null;
  postsPublished: number | null;
  repliesSent: number | null;
  repliesReceived: number | null;
  followerCount: number | null;
  followerDelta: number | null;
  impressions: number | null;
  views: number | null;
  profileViews: number | null;
  reach: number | null;
  engagements: number | null;
  rawMetrics: Record<string, unknown> | null;
  rawPayload: Record<string, unknown> | null;
}

export interface OrganicSocialReportResponse {
  dateFrom: string;
  dateTo: string;
  providers: OrganicSocialProvider[];
  rows: OrganicSocialMetricRow[];
  totals: {
    postsPublished: number;
    repliesSent: number;
    repliesReceived: number;
    followerDelta: number;
    followerCountEndOfPeriod: number | null;
    impressions: number;
    views: number;
    profileViews: number;
    reach: number;
    engagements: number;
  };
}

export interface OrganicSocialProviderStatusResponse {
  provider: OrganicSocialProvider;
  label: string;
  status: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED';
  isConfigured: boolean;
  connectedAccountCount: number;
  lastSyncedAt: string | null;
  requiredScopes: readonly string[];
}

export interface OrganicSocialConnectionItemResponse {
  id: string;
  provider: OrganicSocialProvider;
  providerLabel: string;
  externalAccountId: string;
  externalAccountName: string;
  externalAccountUsername: string | null;
  status: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED';
  lastSyncedAt: string | null;
  metadata: Record<string, unknown> | null;
}

export interface OrganicSocialConnectionsOverviewResponse {
  statuses: OrganicSocialProviderStatusResponse[];
  connections: OrganicSocialConnectionItemResponse[];
}

export interface MetaMessagingManualConnectInput {
  provider: MetaMessagingProvider;
  providerAccountId: string;
  displayName?: string | null;
  accessToken?: string | null;
  webhookVerifyToken?: string | null;
  permissions?: string[] | null;
  metadata?: Record<string, unknown> | null;
}

export interface SlackTrackedLinkInput {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  slackUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
}

export interface SlackTrackedLinkResponse {
  redirectUrl: string;
}

export interface DiscordTrackedLinkInput {
  connectionId: string;
  destinationUrl: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  discordUserId?: string | null;
  email?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
}

export interface DiscordTrackedLinkResponse {
  redirectUrl: string;
}

export interface AudienceOverviewResponse {
  cards: {
    totalPeople: number;
    newPeopleThisPeriod: number;
    identifiedPeople: number;
    anonymousSocialOnlyPeople: number;
    customers: number;
    /** Null when no purchase could be converted. */
    totalLtv: number | null;
    ltvCurrency?: string;
    averageTimeToPurchaseDays: number | null;
    bestSourceByLtv: { sourceId: string; name: string; provider: string; ltv: number | null; customers: number } | null;
  };
  reports: {
    audienceGrowthOverTime: Array<{ date: string; count: number }>;
    newPeopleBySource: Array<{ sourceId: string; sourceName: string; provider: string; count: number }>;
    purchasesBySource: Array<{ sourceId: string; sourceName: string; provider: string; purchases: number }>;
    ltvBySource: Array<{ sourceId: string; sourceName: string; provider: string; ltv: number | null }>;
    identifiedVsAnonymous: { identified: number; anonymous: number };
    sourceCatalog: Array<{ id: string; name: string; provider: string; sourceType: string }>;
  };
  warnings?: ReportDataWarning[];
}

export type CurrencyAmount = { currency: string; amount: number };

export interface AudiencePersonListItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  username: string | null;
  providers: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  communitiesJoined: number;
  purchases: number;
  ltv: number | null;
  ltvExact?: string | null;
  ltvCurrency: string | null;
  /** What was paid per currency, if it was more than one. */
  ltvByCurrency?: CurrencyAmount[];
  status: string;
}

export interface AudiencePeopleResponse {
  nextCursor?: string | null;
  ltvCurrency?: string;
  people: AudiencePersonListItem[];
}

export interface AudienceSourceResponseItem {
  id: string;
  provider: string;
  providerLabel: string;
  sourceType: string;
  name: string;
  externalSourceId: string | null;
  status: string;
  metadata: Record<string, unknown> | null;
  membershipCount: number;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AudienceSourcesResponse {
  sources: AudienceSourceResponseItem[];
}

export interface AudienceEventsResponse {
  events: Array<{
    id: string;
    personId: string | null;
    personName: string | null;
    eventType: string;
    provider: string;
    sourceName: string | null;
    occurredAt: string;
    amount: number | null;
    currency: string | null;
    utmSource: string | null;
    utmCampaign: string | null;
  }>;
}

export interface AudiencePersonDetailResponse {
  profile: {
    id: string;
    displayName: string | null;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    avatarUrl: string | null;
    firstSeenAt: string;
    lastSeenAt: string;
    ltvAmount: number | null;
    ltvExact?: string | null;
    ltvCurrency: string | null;
    ltvByCurrency?: CurrencyAmount[];
    purchaseCount: number;
    lastPurchaseAt: string | null;
    metadata: Record<string, unknown> | null;
  };
  identities: Array<{
    id: string;
    provider: string;
    providerAccountId: string | null;
    providerUserId: string | null;
    externalId: string | null;
    username: string | null;
    email: string | null;
    phone: string | null;
    displayName: string | null;
    identityConfidence: string;
    firstSeenAt: string;
    lastSeenAt: string;
  }>;
  memberships: Array<{
    id: string;
    provider: string;
    providerUserId: string | null;
    status: string;
    joinedAt: string | null;
    leftAt: string | null;
    source: { id: string; provider: string; sourceType: string; name: string };
  }>;
  timeline: Array<{
    id: string;
    eventType: string;
    provider: string;
    sourceName: string | null;
    occurredAt: string;
    externalEventId: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    amount: number | null;
    currency: string | null;
    properties: Record<string, unknown> | null;
  }>;
  purchases: Array<{
    id: string;
    provider: string;
    purchaseKind: string;
    externalId: string;
    amount: number;
    currency: string;
    occurredAt: string;
    productId: string | null;
    planId: string | null;
    attributionMethod: string | null;
    attributionConfidence: number | null;
    attributionModels: Array<{
      model: string;
      touchId: string;
      credit: number;
      revenueCredit: number;
      confidence: number | null;
      source: string | null;
      medium: string | null;
      campaign: string | null;
    }>;
  }>;
  revenue: Array<{ id: string; provider: string; amount: number; currency: string; occurredAt: string; sourceLabel: string | null; productName: string | null }>;
  attributionSummary: {
    firstTouch: { occurredAt: string; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; sourceName: string | null } | null;
    firstPurchaseAt: string | null;
    timeToPurchaseDays: number | null;
    modelCredits: Array<{ model: string; currency: string; revenueCredit: number; touchCount: number }>;
  };
  rawEvents: Array<{ id: string; eventType: string; rawPayload: Record<string, unknown> | null; properties: Record<string, unknown> | null }>;
}

export interface AudienceWebhookSetupResponse {
  endpointUrl: string;
  projectId: string;
  secretToken: string | null;
  secretPreview: string;
  rotatedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  examples: {
    curl: string;
    js: string;
    payloads: Record<string, Record<string, unknown>>;
  };
}

export interface AudienceGrowthVsSpendSeriesPoint {
  date: string;
  value: number | null;
  newAudience?: number | null;
  audienceLoss?: number | null;
  audienceGrowth?: number | null;
  movementStatus?: AudienceMovementStatus;
  audienceSize?: number | null;
}

export interface AudienceGrowthVsSpendSeries {
  key: string;
  label: string;
  type: 'spend' | 'audience_growth' | 'payments';
  provider?: string | null;
  sourceId?: string | null;
  sourceName?: string | null;
  sourceUsername?: string | null;
  data: AudienceGrowthVsSpendSeriesPoint[];
}

export type PaybackConfidence = 'none' | 'weak' | 'directional' | 'moderate' | 'strong';
export type PaybackStatus = 'not_enough_data' | 'not_visible_yet' | 'visible_after_growth' | 'leakage_risk';

export interface PaybackSignal {
  paybackStatus: PaybackStatus;
  explanation: string;
  confidence: PaybackConfidence;
  directionalOnly: boolean;
  audienceMovementStatus?: AudienceMovementStatus;
  metrics: {
    /** Null when ad spend is incomplete. */
    totalSpend: number | null;
    newAudience: number | null;
    audienceLoss: number | null;
    netAudienceChange: number | null;
    paymentsCount: number | null;
    netRevenue: number | null;
    costPerProfileVisit: number | null;
    costPerNewAudienceMember: number | null;
    audienceChurnRate: number | null;
    audienceLeakageRate?: number | null;
    directionalRevenuePerAudienceMember: number | null;
    paybackRatio: number | null;
    delayedPaymentSignal: {
      lagDays: number;
      targetMetric: 'netRevenue' | 'paymentsCount';
      afterGrowthAverage: number;
      baselineAverage: number;
      growthDayCount: number;
      targetActiveDays: number;
    } | null;
  };
  missingData: string[];
  supportingSignals: string[];
  caveats: string[];
}

export interface SpendSourceCampaignMetadata {
  campaignSelectionId?: string;
  campaignId: string;
  campaignName: string;
}

export interface SpendSourceMetadata {
  selectionId: string;
  provider: SpendProvider;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  campaigns: SpendSourceCampaignMetadata[];
}

export interface AudienceSourceMetadata {
  selectionId: string;
  provider: AudienceProvider;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
  isSelected: boolean;
  status: AudienceSourceItem['status'];
  lastSyncedAt?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface PaymentSourceMetadata {
  provider: PaymentProvider;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
}

export interface CrossFunnelSummary {
  confidence: AttributionConfidence;
  attributionConfidence: AttributionConfidence;
  audienceMemberCount: number;
  payingAudienceMemberCount: number;
  audiencePaymentRate: number | null;
  paymentIdentityMatchCount: number;
  directPaymentCount: number;
  directGrossRevenue: number;
  directRefunds: number;
  directNetRevenue: number;
  directRevenuePerAudienceMember: number | null;
  averageDaysFromJoinToPayment: number | null;
  probableAttributedPaymentCount: number;
  probableAttributedRevenue: number;
  blendedPaymentCount: number;
  blendedNetRevenue: number;
  excludedMockRowCount: number;
}

export interface AudienceGrowthVsSpendResponse {
  cashAvailability?: PaymentCoverage;
  /** partial or unavailable: spend is missing for some or all accounts, so it must not be read as zero. */
  spendStatus?: 'complete' | 'partial' | 'unavailable';
  dateFrom: string;
  dateTo: string;
  audienceMetric: AudienceMetricMode;
  currency: string | null;
  series: AudienceGrowthVsSpendSeries[];
  warnings?: ReportDataWarning[];
  crossFunnel?: CrossFunnelSummary;
  paybackSignal?: PaybackSignal;
  sources: {
    spend: SpendSourceMetadata[];
    audience: AudienceSourceMetadata[];
    selectedAudience?: AudienceSourceMetadata[];
    payments: PaymentSourceMetadata[];
  };
}

export interface PaymentCoverage {
  state: 'no_source' | 'never_synced' | 'unavailable' | 'partial' | 'complete' | 'verified_zero';
  data: 'available' | 'partial' | 'unavailable';
  configuredCount: number;
  connectedCount: number;
  measuredMovements: number;
  excludedMovements: number;
  uncoveredProviders: PaymentProvider[];
}

export interface PaymentSummary {
  grossReceived: number;
  refunds: number;
  netReceived: number;
  exact?: { grossReceived: string; refunds: string; netReceived: string };
  paymentCount: number;
  uniquePayerCount?: number;
  unidentifiedPaymentCount?: number;
  refundCount: number;
}

export interface PaymentSummaryDeltaSet {
  grossReceived?: number;
  refunds?: number;
  netReceived?: number;
  paymentCount?: number;
  uniquePayerCount?: number;
  refundCount?: number;
}

export interface PaymentReportPoint extends PaymentSummary {
  date: string;
  availability?: PaymentCoverage;
}

export interface PaymentInsightItem {
  type: 'payment_growth' | 'payment_drop' | 'refund_spike' | 'fx_rate_missing' | 'fx_rate_provisional' | 'payment_coverage';
  tone: 'positive' | 'warning';
  title: string;
  description: string;
}

export interface PaymentBreakdownRow extends PaymentSummary {
  label: string;
  sourceType: string | null;
}

export interface PaymentSourceContributionPoint extends PaymentBreakdownRow {
  date: string;
}

export interface PaymentsReportResponse {
  availability?: PaymentCoverage;
  comparisonAvailability?: { startDate: string; endDate: string; availability: PaymentCoverage; summary: PaymentSummary | null } | null;
  dayAvailability?: Array<{ date: string; availability: PaymentCoverage }>;
  provenance?: {
    workspaceId: string;
    scope: 'workspace';
    paymentProviders: PaymentProvider[];
    generatedAt: string;
    readRevision?: string;
    completeness: 'complete' | 'partial' | 'unavailable';
    warnings: string[];
  };
  timezone?: string;
  startDate: string;
  endDate: string;
  currency: string;
  summary: PaymentSummary | null;
  points: PaymentReportPoint[];
  sourceContributionPoints?: PaymentSourceContributionPoint[];
  providerBreakdown: PaymentBreakdownRow[];
  sourceBreakdown: PaymentBreakdownRow[];
  omittedSourceCount?: number;
  insights: PaymentInsightItem[];
  comparison: {
    startDate: string;
    endDate: string;
    summary: PaymentSummary;
    deltas: PaymentSummaryDeltaSet;
  } | null;
}

export type AudienceMovementStatus = 'exact' | 'inferred' | 'partial' | 'unavailable';

export type CoreFunnelStageKey = 'spend' | 'intentSignals' | 'audience' | 'payments';

export interface CoreFunnelStage {
  key: CoreFunnelStageKey;
  label: string;
  type: 'money' | 'count';
  /** Null when the source could not be read. Zero is always a known zero. */
  value: number | null;
  status?: 'complete' | 'partial' | 'unavailable';
  /** Null when comparison is disabled or the periods cannot be compared. */
  previousValue: number | null;
  changePercent: number | null;
  hasData: boolean;
  breakdown: Array<{ source: string; value: number }>;
}

export interface CoreFunnelTimeseriesPoint {
  date: string;
  spend: number | null;
  intentSignals: number | null;
  audience: number | null;
  payments: number | null;
  netCashPerIntentSignal?: number | null;
}

export interface CoreFunnelFlowLink {
  sourceStage: CoreFunnelStageKey;
  targetStage: CoreFunnelStageKey;
  source: string;
  target: string;
  value: number;
}

export type CoreFunnelAdDataStatus = 'complete' | 'partial' | 'unavailable' | 'not_connected';

export interface CoreFunnelDashboardResponse {
  cashAvailability?: { current: PaymentCoverage; comparison: PaymentCoverage | null };
  adData?: {
    current: CoreFunnelAdDataStatus;
    comparison: CoreFunnelAdDataStatus | null;
    provenance?: ReportingProvenance;
    comparisonProvenance?: ReportingProvenance;
  };
  currency: string;
  dateRange: { start: string; end: string };
  comparisonRange: { start: string; end: string } | null;
  stages: CoreFunnelStage[];
  comparisonTimeseries?: CoreFunnelTimeseriesPoint[];
  timeseries: CoreFunnelTimeseriesPoint[];
  flowLinks?: CoreFunnelFlowLink[];
  crossFunnel?: CrossFunnelSummary;
  paybackSignal?: PaybackSignal;
  ratios: {
    costPerIntentSignal?: number | null;
    /** Null in the next five: a filter covers only one of the two sides, so the ratio would mix populations. */
    costPerNetAudienceGrowth?: number | null;
    netCashPerIntentSignal?: number | null;
    /** Net cash received divided by all ad spend. Not attributed ROAS. */
    cashToSpend?: number | null;
    netAudienceGrowthPerIntentSignal?: number | null;
    netCashPerNetAudienceGrowth?: number | null;
  };
  comparisonRatios?: CoreFunnelDashboardResponse['ratios'] | null;
  populations?: { adsMatchCash: boolean; adsMatchAudience: boolean; cashMatchesAudience: boolean };
  audienceMovement?: {
    status: AudienceMovementStatus;
    newAudience: number | null;
    audienceLoss: number | null;
    netAudienceChange: number | null;
    openingAudience: number | null;
    endingAudience: number | null;
  };
  insights: Array<{ type: 'positive' | 'warning'; message: string }>;
  warnings?: ReportDataWarning[];
}

export interface DomainRatingReportPoint {
  date: string;
  rating: number;
}

export interface DomainRatingReportResponse {
  configured: boolean;
  target: string | null;
  latest: {
    date: string;
    fetchedAt: string;
    rating: number;
  } | null;
  change: {
    absolute: number;
    direction: 'up' | 'down' | 'flat';
    fromDate: string;
    fromRating: number;
    toDate: string;
    toRating: number;
  } | null;
  points: DomainRatingReportPoint[];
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
  provider: AttributionProvider;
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
  matchStrength: 'direct' | 'weak' | 'unmatched';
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
  warnings?: ReportDataWarning[];
}

export type TelegramChatType = 'channel' | 'supergroup' | 'bot';
export type TelegramConnectionMethod = 'username' | 'bot_start';
export type TelegramDestinationType = 'channel' | 'bot' | 'external';

export interface TelegramChatConnection {
  id: string;
  telegramChatId: string;
  telegramChatUsername: string | null;
  telegramChatTitle: string;
  chatType: TelegramChatType;
  isActive: boolean;
  connectionMethod: TelegramConnectionMethod;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramTrackingSettings {
  provider: 'telegram';
  customerBotUsername: string | null;
  customerBotForwardingStatus: 'not_configured' | 'configured';
  customerBotConfiguredAt: string | null;
  customerBotForwardingUrl: string;
  customerBotForwardingSecret: string | null;
  channelTrackerBotUsername: string | null;
  channels: TelegramChatConnection[];
}

export interface TelegramTrackingSettingsUpdate {
  botUsername: string;
}

export interface TelegramCustomerBotSenderSettings {
  provider: 'telegram';
  botUsername: string | null;
  targetChatId: string | null;
  targetChatUsername: string | null;
  targetChatTitle: string | null;
  targetChatType: TelegramChatType | null;
  connectedAt: string | null;
  lastSentAt: string | null;
}

export interface TelegramCustomerBotSenderSettingsUpdate {
  botToken: string;
  chatUsername: string;
}

export interface TelegramTrackedLink {
  id: string;
  telegramChatConnectionId: string;
  telegramChatId: string;
  telegramChatTitle: string;
  telegramChatUsername: string | null;
  chatType: TelegramChatType;
  inviteLinkUrl: string | null;
  redirectUrl: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  adPlatform: string | null;
  adAccountId: string | null;
  campaignId: string | null;
  adSetId: string | null;
  adId: string | null;
  destinationType: TelegramDestinationType;
  destinationUrl: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramTrackedLinkInput {
  telegramChatConnectionId: string;
  destinationType: TelegramDestinationType;
  destinationUrl?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  adPlatform?: string | null;
  adAccountId?: string | null;
  campaignId?: string | null;
  adSetId?: string | null;
  adId?: string | null;
}

export interface TelegramTrackedLinkUpdate {
  destinationUrl?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  adPlatform?: string | null;
  adAccountId?: string | null;
  campaignId?: string | null;
  adSetId?: string | null;
  adId?: string | null;
  isActive?: boolean;
}

export interface TelegramReportSummary {
  newUsers: number;
  newChannelSubscribers: number;
  newBotUsers: number;
  memberCountDelta: number;
}

export interface TelegramReportDailyPoint {
  date: string;
  spend: number;
  newUsers: number;
  newChannelSubscribers: number;
  newBotUsers: number;
  memberCountDelta: number;
}

export interface TelegramReportFilterChat {
  id: string;
  label: string;
  chatType: TelegramChatType;
}

export interface TelegramReportResponse {
  dateFrom: string;
  dateTo: string;
  currency: string | null;
  summary: TelegramReportSummary;
  points: TelegramReportDailyPoint[];
  series: AudienceGrowthVsSpendSeries[];
  filters: {
    chats: TelegramReportFilterChat[];
    sources: string[];
    adPlatforms: string[];
  };
}

export type SmartLinkPageStatus = 'draft' | 'published' | 'archived';
export type SmartLinkPageVariantStatus = 'draft' | 'active' | 'archived';
export type SmartLinkPageCtaType = 'telegram_bot' | 'external_url' | 'discord_invite' | 'whatsapp' | 'slack' | 'app_store' | 'google_play' | 'email' | 'phone' | 'custom_redirect';
export type SmartLinkPageTrafficMode = 'single' | 'ab_test' | 'smart_routing';
export type SmartLinkEventName = 'ADPULSE_PAGE_VIEW' | 'ADPULSE_CTA_CLICK' | 'ADPULSE_REDIRECT' | 'ADPULSE_FORM_SUBMIT' | 'ADPULSE_TELEGRAM_OPEN' | 'ADPULSE_SLACK_OPEN' | 'ADPULSE_DISCORD_OPEN' | 'ADPULSE_WHATSAPP_OPEN' | 'ADPULSE_APP_STORE_OPEN' | 'ADPULSE_PURCHASE' | 'ADPULSE_LEAD' | 'ADPULSE_SIGNUP' | 'ADPULSE_CUSTOM';
export type TrackingProvider = 'META_PIXEL' | 'GOOGLE_GTAG' | 'GOOGLE_ANALYTICS_4' | 'GOOGLE_ADS' | 'TIKTOK_PIXEL' | 'LINKEDIN_INSIGHT' | 'POSTHOG' | 'MIXPANEL' | 'CUSTOM_SCRIPT';
export type SmartLinkSpacerSize = 'sm' | 'md' | 'lg';

export interface TrackingProviderConfig {
  id: string;
  trackingProfileId: string;
  provider: TrackingProvider;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface TrackingProfile {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  providers: TrackingProviderConfig[];
  createdAt: string;
  updatedAt: string;
}

export interface SmartLinkPublicTrackingProvider {
  id: string;
  provider: TrackingProvider;
  name: string;
  config: Record<string, unknown>;
}

export interface SmartLinkPublicTracking {
  profileId: string;
  profileName: string;
  providers: SmartLinkPublicTrackingProvider[];
  eventMappings: Record<SmartLinkEventName, Partial<Record<TrackingProvider, string>>>;
}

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
  size: SmartLinkSpacerSize;
};

export type SmartLinkPageBlock =
  | SmartLinkHeroBlock
  | SmartLinkTextBlock
  | SmartLinkImageBlock
  | SmartLinkButtonGroupBlock
  | SmartLinkSocialProofBlock
  | SmartLinkSpacerBlock;

export interface SmartLinkPageCta {
  id: string;
  label: string;
  type: SmartLinkPageCtaType;
  destinationUrl: string;
  trackingEnabled: boolean;
  appendUtmParams: boolean;
  openInNewTab: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SmartLinkPageVariant {
  id: string;
  name: string;
  status: SmartLinkPageVariantStatus;
  trafficWeight: number;
  content: SmartLinkPageBlock[];
  ctas: SmartLinkPageCta[];
  createdAt: string;
  updatedAt: string;
}

export interface SmartLinkPageTemplate {
  id: string;
  name: string;
  description: string;
  ctaHint: string;
}

export interface SmartLinkPageListItem {
  id: string;
  name: string;
  slug: string;
  status: SmartLinkPageStatus;
  publicUrl: string | null;
  variantCount: number;
  activeVariantCount: number;
  visitCount: number;
  ctaClickCount: number;
  ctr: number;
  primaryGoalCvr: number;
  activeExperimentStatus: string | null;
  updatedAt: string;
}

export interface SmartLinkPageDetail {
  revision: number;
  id: string;
  name: string;
  slug: string;
  status: SmartLinkPageStatus;
  trackingProfileId: string | null;
  trafficMode: SmartLinkPageTrafficMode;
  preserveQueryParams: boolean;
  appendAdpulseClickId: boolean;
  publicUrl: string | null;
  templates: SmartLinkPageTemplate[];
  destinationAllowlistRequired?: boolean;
  trackingWebhookUrl: string;
  connectedTelegramBotUsername: string | null;
  variants: SmartLinkPageVariant[];
  createdAt: string;
  updatedAt: string;
}

export interface SmartLinkAnalyticsMetricRow {
  label: string;
  visits: number;
  clicks: number;
  ctr: number;
  messagingStarts?: number;
  telegramStarts: number;
  payments: number;
  revenue: number | null;
  conversionRate: number;
  revenuePerVisitor: number | null;
}

export interface SmartLinkPageAnalytics {
  pageId: string;
  /** Currency of every revenue figure. */
  currency: string;
  /** Sales counted in payments but missing from revenue because no exchange rate was available. */
  excludedPayments?: number;
  warnings?: ReportDataWarning[];
  summary: {
    visits: number;
    clicks: number;
    ctr: number;
    messagingStarts?: number;
    telegramStarts: number;
    payments: number;
    revenue: number | null;
    conversionRate: number;
    revenuePerVisitor: number | null;
  };
  byVariant: Array<SmartLinkAnalyticsMetricRow & { variantId?: string }>;
  byCta: SmartLinkAnalyticsMetricRow[];
  attributionModels: Array<{ model: string; payments: number; revenue: number | null }>;
  byUtmSource: Array<{ label: string; visits: number }>;
  byUtmCampaign: Array<{ label: string; visits: number }>;
  byDevice: Array<{ label: string; events: number }>;
}

export interface SmartLinkPublicCta {
  id: string;
  label: string;
  type: SmartLinkPageCtaType;
  redirectUrl: string;
  openInNewTab: boolean;
}

export interface SmartLinkPublicVariant {
  id: string;
  name: string;
  content: SmartLinkPageBlock[];
  ctas: SmartLinkPublicCta[];
}

export interface SmartLinkPublicRenderResponse {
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
  selectedVariant: SmartLinkPublicVariant;
  tracking: SmartLinkPublicTracking | null;
}

export interface SmartLinkPageEvent {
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
}

export interface SmartLinkPageInsight {
  id: string;
  type: string;
  severity: 'INFO' | 'WARNING' | 'OPPORTUNITY';
  title: string;
  description: string;
  metadata: Record<string, unknown> | null;
  observation?: {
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
}

export interface SmartLinkPageExperiment {
  id: string | null;
  pageId: string;
  name: string;
  status: 'RUNNING' | 'PAUSED' | 'ENDED';
  primaryGoal: 'CTA_CLICK' | 'TELEGRAM_JOIN' | 'LEAD' | 'PURCHASE' | 'REVENUE';
  startedAt: string;
  endedAt: string | null;
}

export interface CreateSmartLinkPageInput {
  templateId: string;
  name?: string | null;
}

export interface SaveSmartLinkPageInput {
  revision: number;
  name?: string;
  slug?: string;
  status?: SmartLinkPageStatus;
  trackingProfileId?: string | null;
  trafficMode?: SmartLinkPageTrafficMode;
  preserveQueryParams?: boolean;
  appendAdpulseClickId?: boolean;
  variants?: Array<{
    id?: string;
    name?: string;
    status?: SmartLinkPageVariantStatus;
    trafficWeight?: number;
    content?: SmartLinkPageBlock[];
    ctas?: Array<{
      id?: string;
      label?: string;
      type?: SmartLinkPageCtaType;
      destinationUrl?: string;
      trackingEnabled?: boolean;
      appendUtmParams?: boolean;
      openInNewTab?: boolean;
    }>;
  }>;
}

export interface ReportScopeStatus {
  state: 'ready' | 'partial' | 'unavailable';
  explicit: boolean;
  unavailableAccounts: Array<{
    id: string;
    accountId: string | null;
    name: string | null;
    platform: CampaignRow['platform'] | null;
    reason: 'reconnect_required' | 'disconnected' | 'not_selected' | 'removed';
  }>;
  message: string | null;
  availableAccountIds: string[];
  blocksScheduledDelivery: boolean;
}

export interface ReportConfig {
  id: string;
  /** Read-only. */
  scopeStatus?: ReportScopeStatus;
  timezone: string;
  deliveryTime: string;
  deliveryCadence: 'daily' | 'weekly';
  deliveryWeekday: number;
  reportPeriod: 'yesterday' | 'last3Days' | 'last7Days';
  comparisonMode: 'none' | 'previousPeriod' | 'previousDay';
  funnelType?: FunnelType | null;
  primaryKpi?: PrimaryKpi | null;
  primaryKpiMode?: 'auto' | 'manual';
  includedPlatforms: Array<'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit'>;
  includedAccountIds: string[];
  deliveryChannels: Array<'email' | 'telegram' | 'slack'>;
  reportContentMode?: 'standard' | 'custom';
  customReportTemplate?: string | null;
  isEnabled: boolean;
  dailyBriefEnabled?: boolean;
  urgentAlertsEnabled?: boolean;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  minimumSeverity?: 'critical' | 'high' | 'medium' | 'low';
  weakSignalAlertsEnabled?: boolean;
}

export interface ReportGenerationOptions {
  startDate: string;
  endDate: string;
  includeComparison?: boolean;
  comparisonMode?: 'none' | 'previousPeriod' | 'previousDay';
  platform?: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit';
  platforms?: Array<'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit'>;
  accountId?: string;
  accountIds?: string[];
  /** Exact "platform:accountId" pairs. */
  accountScopeKeys?: string[];
  status?: 'all' | 'enabled' | 'paused' | 'removed';
  attributionModel?: ReportAttributionModel;
}

export interface ReportBreakdownOptions extends ReportGenerationOptions {
  campaignId?: string;
  entityLevel?: 'campaign' | 'adset' | 'ad';
}

export interface ReportBreakdownRow {
  partialMetrics?: CoverageMetric[];
  platform: CampaignRow['platform'];
  accountId: string;
  accountName: string;
  entityLevel: 'campaign' | 'adset' | 'ad';
  entityLabel: string;
  entityId: string;
  entityName: string;
  adSetId?: string | null;
  adSetName?: string | null;
  campaignId: string;
  campaignName: string;
  status: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  cpa: number | null;
  instagramFollows?: number | null;
  costPerInstagramFollow?: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  revenue: number | null;
  roas: number | null;
}

export interface ReportBreakdownResponse {
  provenance?: ReportingProvenance;
  startDate: string;
  endDate: string;
  currency?: string | null;
  rows: ReportBreakdownRow[];
  warnings?: ReportDataWarning[];
}

export interface ReportDataWarningAccount {
  accountId: string;
  accountName: string;
  platform: CampaignRow['platform'];
  reason: 'reconnect_required' | 'provider_unavailable' | 'missing_currency' | 'missing_timezone' | 'unknown_provider_status' | 'different_calendar' | 'incomplete_retrieval' | 'account_unavailable';
}

export interface ReportDataWarning {
  code: 'partial_live_data' | 'scope_unavailable' | 'comparison_unavailable' | 'missing_fx_rate' | 'provisional_fx_rate' | 'incomplete_provider_data' | 'operational_anomaly' | 'provider_calendar' | 'attribution_incomplete';
  message: string;
  affectedAccounts: ReportDataWarningAccount[];
  /** Set when only sales are affected and ad spend is whole. */
  affects?: 'revenue';
}

export type ChangeMarkerType =
  | 'changed_landing_page'
  | 'updated_creative'
  | 'changed_targeting'
  | 'increased_budget'
  | 'decreased_budget'
  | 'paused_campaign'
  | 'resumed_campaign'
  | 'changed_bidding'
  | 'changed_offer'
  | 'other';

export type ChangeMarkerCategory =
  | 'marketing'
  | 'product'
  | 'sales'
  | 'audience'
  | 'operations'
  | 'lifestyle'
  | 'team'
  | 'experiment'
  | 'other';

export type ChangeMarkerEvaluationStatus = 'improved' | 'worsened' | 'neutral' | 'inconclusive' | 'too_early' | 'insufficient_data';

export type ChangeExperimentState =
  | 'active_waiting_for_data'
  | 'promising'
  | 'likely_helped'
  | 'likely_hurt'
  | 'failed_to_move_metric'
  | 'inconclusive'
  | 'not_enough_data';

export interface ChangeEvaluationReadiness {
  readiness: 'ready' | 'too_early' | 'needs_more_active_days' | 'needs_more_volume' | 'window_too_sparse';
  estimatedReadyInDays: number | null;
  needed: {
    activeDays?: number;
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    profileVisits?: number;
    audienceEvents?: number;
  };
  explanation: string;
}

export type ChangeInfluenceLevel = 'strong_possible_influence' | 'possible_influence' | 'weak_possible_influence' | 'unlikely_related' | 'unknown';
export type ChangeInfluenceRelationship = 'supports_current_signal' | 'may_explain_drop' | 'may_explain_improvement' | 'experiment_failed' | 'experiment_still_running' | 'not_relevant';

export interface InsightRelatedChange {
  markerId: string;
  type: ChangeMarkerType;
  date: string;
  status: ChangeMarkerEvaluationStatus;
  experimentState: ChangeExperimentState;
  influence: ChangeInfluenceLevel;
  relationship: ChangeInfluenceRelationship;
  relevanceScore: number;
  summary: string;
  caveats: string[];
}

export interface ChangeMarkerPlatformCoverage {
  platform: CampaignRow['platform'];
  activityDaysAfterChange: number;
  isMarkerScope: boolean;
  latestActivityDate: string | null;
}

export interface ChangeMarkerEvaluation {
  markerId: string;
  status: ChangeMarkerEvaluationStatus;
  experimentState?: ChangeExperimentState;
  summary: string;
  action?: string | null;
  baselineSummary?: string | null;
  readinessSummary?: string | null;
  readiness?: ChangeEvaluationReadiness;
  beforeMetrics: MetricSummary | null;
  afterMetrics: MetricSummary | null;
  platformCoverage?: ChangeMarkerPlatformCoverage[];
  windowDays: number | null;
  beforeDays?: number | null;
  afterDays?: number | null;
  usesPartialData?: boolean;
  overlappingMarkerCount?: number;
  confidence?: number;
}

export interface ChangeMarker {
  id: string;
  accountId: string | null;
  platform: CampaignRow['platform'] | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: string;
  type: ChangeMarkerType;
  typeLabel: string;
  category?: ChangeMarkerCategory | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  evaluation: ChangeMarkerEvaluation | null;
}

export interface ChangeMarkerInput {
  accountId?: string | null;
  platform?: CampaignRow['platform'] | null;
  campaignId?: string | null;
  subcampaignId?: string | null;
  date: string;
  type: ChangeMarkerType;
  category?: ChangeMarkerCategory | null;
  note?: string | null;
}

export interface ChangeMarkerCampaignOption {
  platform: CampaignRow['platform'];
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
}

export interface ChangeMarkerListOptions {
  startDate?: string;
  endDate?: string;
  platform?: CampaignRow['platform'];
  accountId?: string;
  campaignId?: string;
  includeEvaluation?: boolean;
}

export interface ReportingProvenance {
  workspaceId: string;
  accountScopeKeys: string[];
  accountIds?: string[];
  statusFilter?: string;
  attributionModel?: string;
  attributionModelVersion?: string;
  financialDefinitions?: string;
  kind?: 'live' | ReportRunKind;
  source?: 'live_provider' | 'saved_report_runs' | 'synthetic';
  /** Accounts in the scope that returned no data. */
  unavailableAccountScopeKeys?: string[];
  range: { start: string; end: string };
  currency: string | null;
  timezone: string;
  generatedAt: string;
  completeness: 'complete' | 'partial' | 'unavailable' | 'unknown';
  /** open: late data, refunds or exchange rates can still change the figures. Absent in older runs. */
  finality?: 'open' | 'settled';
  /** Insights only: the oldest reading among the days shown. */
  sourceCheckedAt?: string;
  warnings: string[];
}

export type ReportRunKind = 'preview' | 'daily_snapshot' | 'manual_delivery' | 'scheduled_delivery';

export interface ReportRunState {
  /** Null for runs saved before kinds were recorded. */
  kind?: ReportRunKind | null;
  status?: string;
  dataCompleteness?: 'complete' | 'partial' | 'unavailable' | 'unknown' | null;
}

type SavedPaymentReport = Pick<PaymentsReportResponse,
  'startDate' | 'endDate' | 'currency' | 'timezone' | 'summary' | 'availability' | 'provenance' | 'comparison' | 'comparisonAvailability'
>;

export interface LatestReport extends ReportRunState {
  cash?: SavedPaymentReport;
  attribution?: AttributedRevenueReconciliation;
  provenance?: ReportingProvenance;
  brief?: { reportRunId?: string; cash?: SavedPaymentReport; provenance: ReportingProvenance; warnings: ReportDataWarning[] };
  id: string;
  createdAt: string;
  currency?: string | null;
  summary: MetricSummary;
  conversionBreakdown?: ConversionBreakdownSummary;
  message: string | null;
  rows: CampaignRow[];
  issues: Array<{
    type: 'bestRoas' | 'worstRoas' | 'highSpendZeroConversions';
    label: string;
    campaignId: string;
  }>;
  warnings?: ReportDataWarning[];
  topCampaigns: CampaignRow[];
  periodStart: string;
  periodEnd: string;
  comparisonStart: string | null;
  comparisonEnd: string | null;
}

export interface ReportRunListItem extends ReportRunState {
  currency: string | null;
  id: string;
  status: string;
  createdAt: string;
  periodStart?: string;
  periodEnd?: string;
  summary: Pick<MetricSummary, 'spend' | 'roas' | 'cpa' | 'costPerInstagramFollow'>;
  conversionBreakdown?: {
    audienceGrowthMetric?: Pick<NonNullable<ConversionBreakdownSummary['audienceGrowthMetric']>, 'family' | 'kind' | 'costMetricLabel'> | null;
  };
}

export type InsightType =
  | 'performance_drop'
  | 'early_learning'
  | 'traffic_without_results'
  | 'funnel_mismatch'
  | 'wasted_spend'
  | 'scaling_opportunity'
  | 'cost_increase'
  | 'engagement_drop'
  | 'traffic_quality_issue'
  | 'positive_spike'
  | 'data_tracking_issue'
  | 'change_improved'
  | 'change_worsened'
  | 'stable_performance';

export type InsightSeverity = 'critical' | 'high' | 'medium' | 'low';
export type InsightEntityLevel = 'account' | 'campaign' | 'adset';
export type InsightContributorMetric = 'spend' | 'impressions' | 'clicks' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits';
export type InsightEvidenceStrength = 'weak' | 'moderate' | 'strong';
export type InsightDecisionReadiness = 'too_early' | 'directional' | 'actionable';
export type InsightActionability = 'watch' | 'review' | 'act';
export type InsightPriorityGroup = 'fix_now' | 'opportunity' | 'watch' | 'learning';
export type InsightConfidenceLevel = 'high' | 'medium' | 'low';
export type InsightSignalBucket = 'low_volume' | 'too_new' | 'limited_trend' | 'sparse_outcomes' | 'mixed_signal' | 'ready';
export type InsightPrimaryGoal = 'profit' | 'purchases' | 'leads' | 'audience_growth' | 'engagement' | 'traffic' | 'awareness' | 'mixed';
export type InsightFunnelType = 'direct_response' | 'ecommerce' | 'leadgen' | 'creator' | 'community' | 'content' | 'messy' | 'unknown';
export type InsightAttributionQuality = 'strong' | 'partial' | 'weak' | 'none';
export type InsightSpendTier = 'micro' | 'small' | 'medium' | 'large' | 'enterprise';
export type InsightLifecycleStage = 'new' | 'learning' | 'testing' | 'stabilizing' | 'stable' | 'scaling' | 'fatiguing' | 'declining' | 'unknown';
export type InsightEvidenceQuality = 'insufficient' | 'weak' | 'moderate' | 'strong';
export type InsightRecommendationStrength = 'wait' | 'monitor' | 'soft_action' | 'action' | 'urgent_action';
export type InsightDeliveryStatus = 'enabled' | 'paused' | 'removed' | 'unknown';

export interface InsightMetricChange {
  current: number | null;
  baseline: number | null;
  deltaPercentage: number | null;
  comparison: 'previous_day' | 'previous_window' | 'trailing_7d_avg' | null;
}

export interface InsightContributor {
  entityLevel: InsightEntityLevel;
  entityLabel: string;
  entityId: string;
  entityName: string;
  metric: InsightContributorMetric;
  value: number;
  share: number | null;
}

export interface InsightPriority {
  score: number;
  tier: InsightPriorityGroup;
  tierLabel: string;
  confidenceLevel: InsightConfidenceLevel;
  confidenceLabel: string;
  summary: string;
  explanation: string;
  reasons: string[];
  inputs?: {
    spendBucket: 'none' | 'low' | 'meaningful' | 'high' | 'very_high';
    spendThresholds: {
      meaningful: number;
      high: number;
      veryHigh: number;
    };
    spendWeight: number;
    resultSignal: string | null;
    trendSignal: string | null;
    confidenceWeight: number;
    readiness: InsightDecisionReadiness | null;
    evidenceStrength: InsightEvidenceStrength | null;
    isLearning: boolean;
    isOngoing: boolean;
  };
}

export interface InsightConfidenceAssessment {
  level: InsightConfidenceLevel;
  label: string;
  score: number;
  reason: string;
}

export interface InsightConfidenceBreakdown {
  signal: InsightConfidenceAssessment;
  businessOutcome: InsightConfidenceAssessment;
  recommendation: InsightConfidenceAssessment;
  summary: string;
}

export interface InsightContextSummary {
  primaryGoal: InsightPrimaryGoal;
  funnelType: InsightFunnelType;
  attributionQuality: InsightAttributionQuality;
  lifecycleStage: InsightLifecycleStage;
  spendTier: InsightSpendTier;
  evidenceQuality: InsightEvidenceQuality;
  recommendationStrengthCap: InsightRecommendationStrength;
  objective?: string | null;
  optimizationGoal?: string | null;
  daysSinceStart?: number | null;
  activeDaysInWindow?: number;
  conversionQualityTier?: ConversionQualityTier;
  conversionStrength?: ConversionStrength;
  deliveryStatus?: InsightDeliveryStatus;
}

export interface InsightPolicySummary {
  strengthCap: InsightRecommendationStrength;
  shouldAvoidDefinitiveLanguage: boolean;
  shouldPreferDirectionalLanguage: boolean;
  shouldShowWaitForMoreData: boolean;
  suggestedRecheckDays: number | null;
  suggestedEvidenceNeeded: {
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    activeDays?: number;
  };
}

export interface ConfidenceProgression {
  current: 'insufficient' | 'weak' | 'moderate' | 'strong';
  confidenceScore: number;
  reasons: string[];
  nextMilestone: 'more_clicks' | 'more_conversions' | 'more_runtime' | 'more_spend' | 'stable_trend' | 'none';
  estimatedAdditional: {
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    activeDays?: number;
  };
  estimatedTimeToModerateDays: number | null;
  estimatedTimeToStrongDays: number | null;
  volatility: 'very_high' | 'high' | 'moderate' | 'stable';
  explanation: string;
}

export interface ContextualInterpretation {
  status: 'excellent' | 'strong' | 'stable' | 'mixed' | 'weak' | 'poor' | 'unclear';
  interpretation: string;
  comparedTo: {
    accountAverage?: string;
    previousWindow?: string;
    peerCampaigns?: string;
  };
  caveats: string[];
  directionalOnly: boolean;
}

export interface FinancialImpactEstimate {
  estimatedWasteMinor: number | null;
  estimatedRecoverableMinor: number | null;
  estimatedUpsideMinor: number | null;
  confidence: InsightConfidenceLevel;
  basis: 'cpa_deterioration' | 'roas_drop' | 'conversion_drop' | 'audience_inefficiency' | 'fatigue' | 'blended_signal' | 'directional_only';
  explanation: string;
  directionalOnly: boolean;
}

export interface OperationalPriority {
  id: string;
  title: string;
  shortReason: string;
  category: 'fix_now' | 'monitor' | 'opportunity' | 'learning' | 'stable';
  urgencyScore: number;
  estimatedImpactMinor: number | null;
  confidence: InsightConfidenceLevel;
  action: 'pause' | 'reduce_budget' | 'refresh_creative' | 'wait' | 'monitor' | 'increase_budget' | 'investigate' | 'validate';
  entityLevel: 'account_total' | 'account' | 'campaign' | 'adset';
  entityId: string;
  explanation: string;
  whyNow: string;
  trustExplanation?: InsightTrustExplanation;
  suggestedNextCheckHours: number | null;
}

export interface InsightTrustExplanation {
  why: string;
  evidence: string[];
  missingEvidence: string[];
  confidenceReason: string;
  expectedOutcome: string;
  whatWouldChangeThis: string;
  caveats: string[];
}

export interface InsightNarrative {
  entityId: string;
  entityName: string;
  mainDiagnosis: string;
  supportingSignals: string[];
  primaryAction: string;
  confidence: number;
  estimatedImpact: FinancialImpactEstimate | null;
  explanation: string;
  trustExplanation?: InsightTrustExplanation;
  suppressedInsightIds: string[];
}

export type CampaignRole =
  | 'current_leader'
  | 'emerging_candidate'
  | 'watch'
  | 'learning'
  | 'at_risk'
  | 'historical_benchmark'
  | 'low_volume'
  | 'no_clear_role';

export type InsightComparativeState =
  | 'provisional_leader'
  | 'confirmed_leader'
  | 'emerging_challenger'
  | 'comparable_watcher'
  | 'learning_low_volume'
  | 'underperforming_candidate';

export type InsightOperatorAction =
  | 'hold_budget_flat'
  | 'recheck_in_2_days'
  | 'compare_primary_kpi'
  | 'consolidate_to_top_2'
  | 'do_not_scale_yet'
  | 'test_small_budget_increase'
  | 'pause_only_if_efficiency_breaks'
  | 'rotate_creative_if_ctr_or_cpc_worsens'
  | 'keep_learning_until_min_days'
  | 'split_winner_vs_challenger'
  | 'scale_budget_cautiously'
  | 'reduce_budget'
  | 'pause_campaign'
  | 'investigate_tracking'
  | 'fix_landing_page'
  | 'refresh_creative'
  | 'monitor_cpa_roas';

export type InsightAttributionMode = 'audience_efficiency' | 'revenue_attributed' | 'mixed' | 'unattributed';
export type InsightProofLevel = 'learning' | 'directional' | 'actionable' | 'confirmed';

export type ConsolidationReadiness =
  | 'not_applicable'
  | 'too_early'
  | 'watch_candidates'
  | 'ready_to_compare'
  | 'ready_to_consolidate';

export interface CampaignRoleAssignment {
  campaignId: string;
  campaignName: string;
  comparableGroupKey: string;
  role: CampaignRole;
  comparativeState?: InsightComparativeState;
  roleReason: string;
  supportingSignals: string[];
  consolidationReadiness: ConsolidationReadiness;
  isCurrentLeader: boolean;
  isConsolidationTarget: boolean;
  primaryDecisionMetric?: string;
  proofLevel?: InsightProofLevel;
}

export interface AccountGroupDecision {
  id: string;
  label: string;
  comparableGroupKey: string;
  primaryDecisionMetric: string;
  attributionMode: InsightAttributionMode;
  proofLevel: InsightProofLevel;
  provisionalLeader: { campaignId: string; campaignName: string } | null;
  confirmedLeader: { campaignId: string; campaignName: string } | null;
  emergingChallenger: { campaignId: string; campaignName: string } | null;
  watchers: Array<{ campaignId: string; campaignName: string }>;
  currentAction: InsightOperatorAction[];
  actionSummary: string;
  decisionRule: string;
  sharedCaveats: string[];
}

export interface AccountDecisionSummary {
  accountNarrative: string;
  primaryRecommendation: string;
  primaryAction: 'wait' | 'monitor' | 'continue_test' | 'compare' | 'consolidate_later' | 'consolidate_now' | 'reduce_budget' | 'pause' | 'scale_cautiously';
  currentLeaderCampaignId: string | null;
  noClearLeaderReason: string | null;
  nextDecisionCondition: string;
  recheckInDays: number | null;
  sharedCaveats: string[];
  supportingSignals: string[];
  consolidationReadiness: ConsolidationReadiness;
  campaignRoles: CampaignRoleAssignment[];
  groupDecisions?: AccountGroupDecision[];
}

export interface InsightItem {
  id: string;
  type: InsightType;
  severity: InsightSeverity;
  score: number;
  confidence: number;
  signalBucket?: InsightSignalBucket;
  signalReason?: string;
  evidenceStrength?: InsightEvidenceStrength;
  decisionReadiness?: InsightDecisionReadiness;
  actionability?: InsightActionability;
  isProvisional?: boolean;
  statusLabel?: string;
  priorityGroup?: InsightPriorityGroup;
  platform: CampaignRow['platform'] | null;
  entityLevel: InsightEntityLevel;
  entityLabel: string;
  entityId: string;
  entityName: string;
  parentCampaignId?: string | null;
  parentCampaignName?: string | null;
  accountId: string | null;
  accountName: string | null;
  observedAt?: string | null;
  externalAccountId?: string | null;
  currency?: string | null;
  contributor?: InsightContributor;
  isOngoing?: boolean;
  priority?: InsightPriority;
  confidenceBreakdown?: InsightConfidenceBreakdown;
  confidenceProgression?: ConfidenceProgression;
  contextualInterpretation?: ContextualInterpretation;
  financialImpactEstimate?: FinancialImpactEstimate;
  narrative?: InsightNarrative;
  trustExplanation?: InsightTrustExplanation;
  lifecycleStageLabel?: string;
  whatHappened: string;
  why: string;
  action: string;
  context?: InsightContextSummary;
  policy?: InsightPolicySummary;
  campaignRole?: CampaignRoleAssignment;
  comparativeState?: InsightComparativeState;
  operatorAction?: InsightOperatorAction;
  sharedCaveats?: string[];
  hiddenRepeatedCaveats?: string[];
  primaryDecisionMetric?: string;
  attributionMode?: InsightAttributionMode;
  proofLevel?: InsightProofLevel;
  nextCheckReason?: string;
  relatedChanges?: InsightRelatedChange[];
  metrics?: Partial<Record<'spend' | 'impressions' | 'clicks' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'revenue' | 'ctr' | 'cpc' | 'cpm' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit' | 'roas' | 'frequency' | 'conversionRate', InsightMetricChange>>;
}

export interface InsightsResponse {
  provenance?: ReportingProvenance;
  range: {
    start: string;
    end: string;
  };
  summary: string;
  brief: string;
  interpretation?: AccountInterpretationSummary;
  globalRecommendation?: {
    summary: string;
    steps: string[];
    trustExplanation?: InsightTrustExplanation;
    leadOpportunity?: {
      entityName: string;
      mode: 'measured_budget_test' | 'current_efficiency_winner';
    };
  };
  accountDecisionSummary?: AccountDecisionSummary;
  sharedCaveats?: string[];
  groupDecision?: AccountGroupDecision;
  topPriority?: OperationalPriority | null;
  primaryRecommendation?: OperationalPriority | null;
  insights: InsightItem[];
  groupedBySeverity: Record<InsightSeverity, InsightItem[]>;
  overview?: {
    evaluatedCampaigns: number;
    fixNow: number;
    opportunities: number;
    watch: number;
    learning: number;
    stable: number;
  };
  meta: {
    selectedAccountId: string | null;
    selectedPlatform: CampaignRow['platform'] | null;
    returnedInsights: number;
    evaluatedEntities: number;
    availableDataDays: number;
    latestDataDate: string | null;
  };
}

export interface SettingsProfile {
  id: string;
  email: string | null;
  phoneNumber: string | null;
  name: string;
  bio: string | null;
  birthdate: string | null;
  profilePhotoUrl: string | null;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  preferredCurrency: string;
  /** False when the operator set up no email service, so nothing can be sent. */
  emailDeliveryConfigured: boolean;
  /** False when the operator set up no report bot. */
  telegramDeliveryConfigured: boolean;
  isStaff: boolean;
  authConnections: {
    google: boolean;
    apple: boolean;
    facebook: boolean;
    password: boolean;
    phone: boolean;
  };
  attribution: AttributionData | null;
}

/** What happened to the access that AdPulse had at a provider. */
export interface AccessRevocation {
  provider: string;
  label: string;
  outcome: 'revoked' | 'shared_grant' | 'manual' | 'failed';
  manualRevocation: string | null;
}

export interface ProviderDataSummary {
  provider: string;
  label: string;
  connected: boolean;
  rows: number;
  policy: { basis: 'official' | 'none_published' | 'unverified'; url: string | null; maxAgeDays: number | null };
  holdsFinancialRecords: boolean;
  manualRevocation: string | null;
  deletion: { startsAt: string; dueAt: string | null; onHold: boolean } | null;
}
