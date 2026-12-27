export type OrganicSocialProviderSlug = 'x' | 'threads' | 'facebook_page' | 'instagram' | 'reddit';

export const organicSocialProviderSlugs = ['x', 'threads', 'facebook_page', 'instagram', 'reddit'] as const satisfies readonly OrganicSocialProviderSlug[];

export const organicSocialProviderLabels: Record<OrganicSocialProviderSlug, string> = {
  x: 'X',
  threads: 'Threads',
  facebook_page: 'Facebook Pages',
  instagram: 'Instagram',
  reddit: 'Reddit',
};

export const organicSocialReadOnlyScopes: Record<OrganicSocialProviderSlug, readonly string[]> = {
  x: ['tweet.read', 'users.read', 'offline.access'],
  threads: ['threads_basic', 'threads_manage_insights', 'threads_read_replies'],
  facebook_page: ['pages_show_list', 'pages_read_engagement', 'read_insights', 'pages_read_user_content'],
  instagram: ['instagram_basic', 'instagram_manage_insights'],
  reddit: ['identity', 'history'],
};

export const organicSocialMetricKeys = [
  'postsPublished',
  'repliesSent',
  'repliesReceived',
  'followerDelta',
  'impressions',
  'views',
  'profileViews',
  'reach',
  'engagements',
] as const;

export type OrganicSocialSumMetricKey = typeof organicSocialMetricKeys[number];

export interface OrganicSocialMetricInput {
  date: string;
  provider: OrganicSocialProviderSlug;
  externalAccountId: string;
  sourceName?: string | null;
  timezone?: string | null;
  postsPublished?: number | string | null;
  repliesSent?: number | string | null;
  repliesReceived?: number | string | null;
  followerCount?: number | string | null;
  followerDelta?: number | string | null;
  impressions?: number | string | null;
  views?: number | string | null;
  profileViews?: number | string | null;
  reach?: number | string | null;
  engagements?: number | string | null;
  rawMetrics?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
}

export interface OrganicSocialMetricRow {
  date: string;
  provider: OrganicSocialProviderSlug;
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

export type OrganicSocialMetricTotals = Record<OrganicSocialSumMetricKey, number> & {
  followerCountEndOfPeriod: number | null;
};

export interface OrganicSocialReportResponse {
  dateFrom: string;
  dateTo: string;
  providers: OrganicSocialProviderSlug[];
  rows: OrganicSocialMetricRow[];
  totals: OrganicSocialMetricTotals;
}

export type OrganicSocialConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'RECONNECT_REQUIRED';

export interface OrganicSocialProviderStatusResponse {
  provider: OrganicSocialProviderSlug;
  label: string;
  status: OrganicSocialConnectionStatus;
  isConfigured: boolean;
  connectedAccountCount: number;
  lastSyncedAt: string | null;
  requiredScopes: readonly string[];
}

export interface OrganicSocialConnectionItemResponse {
  id: string;
  provider: OrganicSocialProviderSlug;
  providerLabel: string;
  externalAccountId: string;
  externalAccountName: string;
  externalAccountUsername: string | null;
  status: OrganicSocialConnectionStatus;
  lastSyncedAt: string | null;
  metadata: Record<string, unknown> | null;
}

export interface OrganicSocialConnectionsOverviewResponse {
  statuses: OrganicSocialProviderStatusResponse[];
  connections: OrganicSocialConnectionItemResponse[];
}

export function getOrganicSocialProviderLabel(provider: OrganicSocialProviderSlug) {
  return organicSocialProviderLabels[provider];
}

export function isOrganicSocialProviderSlug(value: string): value is OrganicSocialProviderSlug {
  return (organicSocialProviderSlugs as readonly string[]).includes(value);
}
