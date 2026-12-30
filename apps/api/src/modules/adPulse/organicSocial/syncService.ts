import { runWithSchedulerLock } from '../../../lib/schedulerLock';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { nextProviderUrl, readProviderCursor, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { serverExtension } from '../../../serverExtension';
import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { isTokenEncryptionConfigurationError, TokenEncryptionService } from '../../../lib/tokenEncryption';
import {
  getOrganicSocialProviderLabel,
  isOrganicSocialProviderSlug,
  type OrganicSocialMetricInput,
  type OrganicSocialProviderSlug,
} from './organicSocialTypes';
import { shiftDateString, socialAudienceProviderDbToSlug, socialAudienceProviderSlugToDb, toDateString } from '../socialAudienceTypes';
import { isReconnectRequiredError, readAxiosErrorMessage, safeNumber, withRetry } from '../socialAudience/shared';
import { markAuthReconnectRequired, markMetaSourceSynced, markSourceReconnectRequired } from '../socialAudience/connectionGuards';
import { socialAudienceService } from '../socialAudience/socialAudienceService';
import { MetaOrganicGraphProvider, MetaOrganicSourceReconnectRequiredError } from './metaOrganicGraphAdapter';
import { organicSocialMetricsService } from './metricsService';
import { isOrganicSocialPermissionError } from './providerPermissionErrors';
import { redactOrganicSocialTokenPayload } from './tokenPayloadRedaction';

type OrganicConnectionForSync = {
  id: string;
  userId?: string;
  workspaceId?: string | null;
  authConnectionId: string | null;
  provider: string;
  externalAccountId: string;
  externalAccountName: string;
  encryptedAccessToken: string | null;
  authEncryptedAccessToken: string | null;
  authEncryptedRefreshToken: string | null;
  encryptedRefreshToken: string | null;
  tokenExpiresAt: Date | null;
  lastSyncedAt?: Date | null;
  createdAt: Date | null;
  metadata: Prisma.JsonValue | null;
};

type TokenRefreshResult = {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  rawPayload: Record<string, unknown>;
};

type MetaManagedConnectionForSync = Prisma.SocialAudienceConnectionGetPayload<{
  include: { authConnection: true };
}>;

type SyncConnectionBatchResult = {
  syncedAccountCount: number;
  syncedDays: number;
  syncedConnectionIds: string[];
  failedAccountCount: number;
  firstError?: unknown;
  firstErrorMessage?: string;
};

type XSyncKind = 'initial_backfill' | 'recent' | 'archive';

type OrganicConnectionSyncOptions = {
  continueOnError?: boolean;
  signal?: AbortSignal;
  xSyncKind?: XSyncKind;
  includeXProfile?: boolean;
};

type XTweet = {
  id?: string;
  created_at?: string;
  referenced_tweets?: Array<{ type?: string }>;
  public_metrics?: Record<string, unknown>;
  organic_metrics?: Record<string, unknown>;
  non_public_metrics?: Record<string, unknown>;
};

type RedditThing = {
  kind?: string;
  data?: Record<string, unknown>;
};

class MetaManagedAuthReconnectRequiredError extends BadRequestError {}
class MetaManagedSourceReconnectRequiredError extends BadRequestError {}

const tokenEncryptionService = new TokenEncryptionService();
const nonMetaOrganicProviders = ['x', 'threads', 'reddit'] as const satisfies readonly OrganicSocialProviderSlug[];
const xTweetFieldsWithPrivateMetrics = 'created_at,referenced_tweets,public_metrics,organic_metrics,non_public_metrics';
const xTweetPublicMetricFields = 'created_at,referenced_tweets,public_metrics';
const xApiBillingRequiredMessage = 'X API credits are required to sync organic social posts. Add credits or raise the app budget in the X Developer Console, then sync again.';
const threadsMediaInsightMetricNames = ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'] as const;
const threadsLongLivedTokenMinimumRefreshAgeMs = 24 * 60 * 60 * 1000;
const xRecentSyncIntervalMs = 6 * 60 * 60 * 1000;
const xArchiveSyncIntervalMs = 24 * 60 * 60 * 1000;

function readEnv(...keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) {
      return value;
    }
  }

  return '';
}

function readPositiveIntegerEnv(value: string | undefined, fallback: number) {
  const parsed = value ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
}

function readXRecentSyncIntervalMs() {
  return readPositiveIntegerEnv(process.env.AD_PULSE_X_ORGANIC_RECENT_SYNC_INTERVAL_MS, xRecentSyncIntervalMs);
}

function readXArchiveSyncIntervalMs() {
  return readPositiveIntegerEnv(process.env.AD_PULSE_X_ORGANIC_ARCHIVE_SYNC_INTERVAL_MS, xArchiveSyncIntervalMs);
}

function buildBasicAuthHeader(clientId: string, clientSecret: string) {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function readXClientId() {
  return readEnv('AD_PULSE_X_ORGANIC_CLIENT_ID', 'X_CLIENT_ID', 'TWITTER_CLIENT_ID');
}

function readXClientSecret() {
  return readEnv('AD_PULSE_X_ORGANIC_CLIENT_SECRET', 'X_CLIENT_SECRET', 'TWITTER_CLIENT_SECRET');
}

function readThreadsGraphVersion() {
  return readEnv('AD_PULSE_THREADS_ORGANIC_API_VERSION', 'AD_PULSE_THREADS_API_VERSION') || 'v1.0';
}

function readRedditClientId() {
  return readEnv('AD_PULSE_REDDIT_ORGANIC_CLIENT_ID', 'REDDIT_ORGANIC_CLIENT_ID');
}

function readRedditClientSecret() {
  return readEnv('AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET', 'REDDIT_ORGANIC_CLIENT_SECRET');
}

function readRedditUserAgent() {
  return readEnv('AD_PULSE_REDDIT_ORGANIC_USER_AGENT', 'AD_PULSE_REDDIT_USER_AGENT') || 'ad-pulse-organic-social/1.0';
}

function buildOrganicReconnectMessage(provider: OrganicSocialProviderSlug) {
  return `Reconnect ${getOrganicSocialProviderLabel(provider)} organic social to continue syncing`;
}

function isOrganicReconnectRequestError(error: unknown) {
  return error instanceof BadRequestError
    && readAxiosErrorMessage(error).toLowerCase().startsWith('reconnect ');
}

function isRecoverableConnectionSyncError(error: unknown) {
  return error instanceof BadRequestError || axios.isAxiosError(error);
}

function tokenExpiresSoon(expiresAt: Date | null) {
  return Boolean(expiresAt && expiresAt.getTime() <= Date.now() + (24 * 60 * 60 * 1000));
}

function parseTimestamp(value: unknown) {
  const parsed = value instanceof Date
    ? value
    : typeof value === 'string' || typeof value === 'number'
      ? new Date(value)
      : null;

  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
}

function readConnectionMetadata(connection: Pick<OrganicConnectionForSync, 'metadata'>) {
  return readRecord(connection.metadata) || {};
}

function readXSyncTimestamp(connection: OrganicConnectionForSync, key: 'xInitialBackfilledAt' | 'xRecentSyncedAt' | 'xArchiveSyncedAt') {
  const metadata = readConnectionMetadata(connection);
  return parseTimestamp(metadata[key]) || (key === 'xRecentSyncedAt' ? parseTimestamp(connection.lastSyncedAt || null) : null);
}

function hasXInitialSyncBaseline(connection: OrganicConnectionForSync) {
  const metadata = readConnectionMetadata(connection);
  return Boolean(parseTimestamp(metadata.xInitialBackfilledAt) || parseTimestamp(connection.lastSyncedAt || null));
}

function isXRecentSyncDue(connection: OrganicConnectionForSync) {
  const lastSyncedAt = readXSyncTimestamp(connection, 'xRecentSyncedAt');
  return !lastSyncedAt || lastSyncedAt.getTime() <= Date.now() - readXRecentSyncIntervalMs();
}

function isXArchiveSyncDue(connection: OrganicConnectionForSync) {
  if (!hasXInitialSyncBaseline(connection)) {
    return false;
  }

  const lastSyncedAt = readXSyncTimestamp(connection, 'xArchiveSyncedAt');
  return !lastSyncedAt || lastSyncedAt.getTime() <= Date.now() - readXArchiveSyncIntervalMs();
}

function hasXInitialBackfill(connection: OrganicConnectionForSync) {
  return hasXInitialSyncBaseline(connection);
}

function buildXSyncMetadataPatch(kind: XSyncKind | undefined, dateFrom: string, dateTo: string) {
  if (!kind) {
    return null;
  }

  const syncedAt = new Date().toISOString();
  if (kind === 'initial_backfill') {
    return {
      xInitialBackfilledAt: syncedAt,
      xInitialBackfillDateFrom: dateFrom,
      xInitialBackfillDateTo: dateTo,
      xRecentSyncedAt: syncedAt,
      xRecentDateFrom: dateFrom,
      xRecentDateTo: dateTo,
      xArchiveSyncedAt: syncedAt,
      xArchiveDateFrom: dateFrom,
      xArchiveDateTo: dateTo,
    };
  }

  if (kind === 'recent') {
    return {
      xRecentSyncedAt: syncedAt,
      xRecentDateFrom: dateFrom,
      xRecentDateTo: dateTo,
    };
  }

  return {
    xArchiveSyncedAt: syncedAt,
    xArchiveDateFrom: dateFrom,
    xArchiveDateTo: dateTo,
  };
}

function readOrganicTokenTimestamp(connection: OrganicConnectionForSync) {
  const metadata = readRecord(connection.metadata);
  return parseTimestamp(metadata?.refreshedAt)
    || parseTimestamp(metadata?.tokenStoredAt)
    || parseTimestamp(connection.createdAt);
}

function connectionTokenOlderThan(connection: OrganicConnectionForSync, cutoffAgeMs: number) {
  const tokenTimestamp = readOrganicTokenTimestamp(connection);
  return Boolean(tokenTimestamp && tokenTimestamp.getTime() <= Date.now() - cutoffAgeMs);
}

function shouldRefreshOrganicToken(connection: OrganicConnectionForSync) {
  if (tokenExpiresSoon(connection.tokenExpiresAt)) {
    return true;
  }

  if (connection.tokenExpiresAt !== null) {
    return false;
  }

  if (connection.provider === 'threads') {
    return connectionTokenOlderThan(connection, threadsLongLivedTokenMinimumRefreshAgeMs);
  }

  return (connection.provider === 'x' || connection.provider === 'reddit')
    && Boolean(connection.encryptedRefreshToken);
}

function jsonParam(value: unknown) {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function normalizeOptionalText(value: unknown, maxLength = 255) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function toMetricDate(value: unknown) {
  const rawDate = typeof value === 'number'
    ? new Date(value * 1000)
    : typeof value === 'string'
      ? new Date(value)
      : null;

  if (!rawDate || Number.isNaN(rawDate.getTime())) {
    return null;
  }

  return toDateString(rawDate);
}

function buildEmptyDailyRows(provider: OrganicSocialProviderSlug, connection: OrganicConnectionForSync, dateFrom: string, dateTo: string) {
  const rows = new Map<string, OrganicSocialMetricInput>();
  let cursor = dateFrom;
  while (cursor <= dateTo) {
    const row: OrganicSocialMetricInput = {
      date: cursor,
      provider,
      externalAccountId: connection.externalAccountId,
      sourceName: connection.externalAccountName,
      postsPublished: 0,
      repliesSent: 0,
    };

    if (provider === 'x' || provider === 'threads' || provider === 'reddit') {
      row.repliesReceived = 0;
      row.engagements = 0;
    }

    rows.set(cursor, row);
    cursor = shiftDateString(cursor, 1);
  }

  return rows;
}

function addMetric(row: OrganicSocialMetricInput, key: 'postsPublished' | 'repliesSent' | 'repliesReceived' | 'impressions' | 'views' | 'profileViews' | 'engagements', value: number | null) {
  if (value === null || !Number.isFinite(value)) {
    return;
  }

  row[key] = (Number(row[key] || 0) + value);
}

function readMetricCount(...values: unknown[]) {
  for (const value of values) {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.round(parsed));
    }
  }

  return null;
}

function readXImpressions(tweet: XTweet) {
  return readMetricCount(
    tweet.organic_metrics?.impression_count,
    tweet.non_public_metrics?.impression_count,
    tweet.public_metrics?.impression_count,
  );
}

function readXEngagements(tweet: XTweet) {
  const metrics = tweet.public_metrics || {};
  return ['like_count', 'reply_count', 'retweet_count', 'quote_count', 'bookmark_count']
    .reduce((sum, key) => sum + (readMetricCount(metrics[key]) || 0), 0);
}

function isXPrivateTweetMetricFieldUnavailable(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return false;
  }

  const status = error.response?.status;
  if (status !== 400 && status !== 402 && status !== 403) {
    return false;
  }

  const message = readAxiosErrorMessage(error).toLowerCase();
  return message.includes('organic_metrics')
    || message.includes('non_public_metrics')
    || (message.includes('tweet.fields') && message.includes('field'));
}

function isXApiBillingRequiredError(error: unknown) {
  return axios.isAxiosError(error) && error.response?.status === 402;
}

function buildXApiBillingRequiredError() {
  return new BadRequestError(xApiBillingRequiredMessage);
}

function readInsightMetricValue(metric: Record<string, unknown> | null) {
  const values = Array.isArray(metric?.values) ? metric.values.filter(readRecord) as Array<Record<string, unknown>> : [];
  const totalValue = readRecord(metric?.total_value);

  return readMetricCount(
    values[0]?.value,
    totalValue?.value,
    metric?.value,
  );
}

function findInsightMetric(metrics: Array<Record<string, unknown>>, name: string) {
  return metrics.find((metric) => String(metric.name || '').toLowerCase() === name) || null;
}

function buildExclusiveContentTimeWindow(dateFrom: string, dateTo: string) {
  const start = new Date(`${dateFrom}T00:00:00.000Z`);
  const requestedEnd = new Date(`${shiftDateString(dateTo, 1)}T00:00:00.000Z`);
  const latestAllowedEnd = new Date(Date.now() - 10_000);
  const end = requestedEnd.getTime() > latestAllowedEnd.getTime() ? latestAllowedEnd : requestedEnd;
  if (end.getTime() <= start.getTime()) {
    return null;
  }

  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

function toThreadsTimestamp(isoTimestamp: string) {
  return isoTimestamp.replace(/\.000Z$/, '+0000').replace(/Z$/, '+0000');
}

async function paginateXUserTweetsWithFields(accessToken: string, userId: string, dateFrom: string, dateTo: string, tweetFields: string) {
  const rows: XTweet[] = [];
  const timeWindow = buildExclusiveContentTimeWindow(dateFrom, dateTo);
  if (!timeWindow) {
    logger.info('x_organic_content_window_not_ready', { userId, dateFrom, dateTo });
    return rows;
  }

  const seen = new Set<string>();
  let paginationToken: string | undefined;
  let requestCount = 0;

  do {
    visitProviderPage(seen, paginationToken ?? '');
    requestCount += 1;
    const response = await withRetry(() => axios.get(`https://api.x.com/2/users/${encodeURIComponent(userId)}/tweets`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: {
        max_results: 100,
        start_time: timeWindow.start,
        end_time: timeWindow.end,
        'tweet.fields': tweetFields,
        exclude: 'retweets',
        ...(paginationToken ? { pagination_token: paginationToken } : {}),
      },
    }));
    if (response.data?.errors?.length) throw new Error('X returned partial timeline data');
    const page = response.data?.data === undefined && response.data?.meta?.result_count === 0
      ? [] : requireProviderRows(response.data?.data);
    rows.push(...page as XTweet[]);
    paginationToken = readProviderCursor(response.data?.meta?.next_token);
  } while (paginationToken && requestCount < 50);

  if (paginationToken) throw new Error('X timeline exceeded its page limit');
  return rows;
}

async function paginateXUserTweets(accessToken: string, userId: string, dateFrom: string, dateTo: string) {
  try {
    return await paginateXUserTweetsWithFields(accessToken, userId, dateFrom, dateTo, xTweetFieldsWithPrivateMetrics);
  } catch (error) {
    if (isReconnectRequiredError(error) || !isXPrivateTweetMetricFieldUnavailable(error)) {
      throw error;
    }

    logger.info('x_organic_private_tweet_metrics_unavailable', {
      userId,
      dateFrom,
      dateTo,
      error,
    });
    return paginateXUserTweetsWithFields(accessToken, userId, dateFrom, dateTo, xTweetPublicMetricFields);
  }
}

async function syncXConnection(
  connection: OrganicConnectionForSync,
  accessToken: string,
  dateFrom: string,
  dateTo: string,
  options: { includeProfile?: boolean; syncKind?: XSyncKind } = {},
) {
  try {
    const dailyRows = buildEmptyDailyRows('x', connection, dateFrom, dateTo);
    const includeProfile = options.includeProfile !== false;
    const syncedAt = new Date().toISOString();
    const postsByDate = new Map<string, Array<Record<string, unknown>>>();
    const tweetsPromise = paginateXUserTweets(accessToken, connection.externalAccountId, dateFrom, dateTo);
    const profilePromise = includeProfile
      ? withRetry(() => axios.get('https://api.x.com/2/users/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
        params: { 'user.fields': 'public_metrics' },
      }))
      : Promise.resolve(null);
    const [tweets, profileResponse] = await Promise.all([tweetsPromise, profilePromise]);

    tweets.forEach((tweet) => {
      const date = toMetricDate(tweet.created_at);
      if (!date) {
        return;
      }

      const row = dailyRows.get(date);
      if (!row) {
        return;
      }

      const referenceTypes = Array.isArray(tweet.referenced_tweets)
        ? tweet.referenced_tweets.map((reference) => reference.type)
        : [];
      if (referenceTypes.includes('retweeted')) {
        return;
      }

      const postType = referenceTypes.includes('replied_to') ? 'reply' : 'post';
      addMetric(row, postType === 'reply' ? 'repliesSent' : 'postsPublished', 1);
      addMetric(row, 'repliesReceived', readMetricCount(tweet.public_metrics?.reply_count));
      const impressions = readXImpressions(tweet);
      addMetric(row, 'impressions', impressions);
      addMetric(row, 'views', impressions);
      addMetric(row, 'engagements', readXEngagements(tweet));

      postsByDate.set(date, [...(postsByDate.get(date) || []), {
        id: tweet.id || null,
        createdAt: tweet.created_at || null,
        type: postType,
        publicMetrics: tweet.public_metrics || null,
        organicMetrics: tweet.organic_metrics || null,
        nonPublicMetrics: tweet.non_public_metrics || null,
      }]);
    });

    const profileMetrics = readRecord(profileResponse?.data?.data?.public_metrics);
    const followerCount = readMetricCount(profileMetrics?.followers_count);
    if (followerCount !== null) {
      const endRow = dailyRows.get(dateTo);
      if (endRow) {
        endRow.followerCount = followerCount;
      }
    }

    dailyRows.forEach((row, date) => {
      const posts = postsByDate.get(date) || [];
      const accountSnapshot = includeProfile && date === dateTo
        ? {
          id: connection.externalAccountId,
          followerCount,
          publicMetrics: profileMetrics || null,
        }
        : null;

      row.rawMetrics = {
        source: 'x_organic_sync',
        syncKind: options.syncKind || 'manual',
        postSnapshotCount: posts.length,
        ...(accountSnapshot ? { followerCount } : {}),
      };
      row.rawPayload = {
        source: 'x_organic_sync',
        syncKind: options.syncKind || 'manual',
        syncedAt,
        accountSnapshot,
        postSnapshots: posts,
      };
    });

    return Array.from(dailyRows.values());
  } catch (error) {
    if (isXApiBillingRequiredError(error)) {
      throw buildXApiBillingRequiredError();
    }

    throw error;
  }
}

async function paginateThreadsContent(
  graphVersion: string,
  accessToken: string,
  path: 'threads' | 'replies',
  fields: string,
  dateFrom: string,
  dateTo: string,
) {
  const rows: Array<Record<string, unknown>> = [];
  const timeWindow = buildExclusiveContentTimeWindow(dateFrom, dateTo);
  if (!timeWindow) {
    logger.info('threads_organic_content_window_not_ready', { path, dateFrom, dateTo });
    return rows;
  }

  let nextUrl: string | null = `https://graph.threads.net/${graphVersion}/me/${path}`;
  let params: Record<string, unknown> | undefined = {
    access_token: accessToken,
    fields,
    limit: 100,
    since: toThreadsTimestamp(timeWindow.start),
    until: toThreadsTimestamp(timeWindow.end),
  };
  let requestCount = 0;

  const seen = new Set<string>();
  while (nextUrl && requestCount < 50) {
    visitProviderPage(seen, nextUrl);
    requestCount += 1;
    const response = await withRetry(() => axios.get(nextUrl as string, { params, maxRedirects: 0 }));
    rows.push(...requireProviderRows(response.data?.data));
    nextUrl = nextProviderUrl(response.data?.paging?.next, 'https://graph.threads.net');
    params = undefined;
  }

  if (nextUrl) throw new Error('Threads timeline exceeded its page limit');
  return rows;
}

async function paginateThreads(graphVersion: string, accessToken: string, dateFrom: string, dateTo: string) {
  return paginateThreadsContent(
    graphVersion,
    accessToken,
    'threads',
    'id,timestamp,is_quote_post,media_type,reposted_post',
    dateFrom,
    dateTo,
  );
}

async function paginateThreadsReplies(graphVersion: string, accessToken: string, dateFrom: string, dateTo: string) {
  return paginateThreadsContent(
    graphVersion,
    accessToken,
    'replies',
    'id,timestamp,is_reply,replied_to,root_post,is_quote_post,media_type',
    dateFrom,
    dateTo,
  );
}

async function fetchThreadsInsights(graphVersion: string, accessToken: string, objectId: string, edge: 'insights' | 'threads_insights', metric: string, params: Record<string, unknown> = {}) {
  const response = await withRetry(() => axios.get(`https://graph.threads.net/${graphVersion}/${encodeURIComponent(objectId)}/${edge}`, {
    params: {
      ...params,
      access_token: accessToken,
      metric,
    },
  }));

  return Array.isArray(response.data?.data)
    ? response.data.data.filter(readRecord) as Array<Record<string, unknown>>
    : [];
}

async function fetchOptionalThreadsInsights(input: {
  graphVersion: string;
  accessToken: string;
  context: string;
  edge?: 'insights' | 'threads_insights';
  objectId: string;
  metric: string;
  params?: Record<string, unknown>;
}) {
  try {
    return await fetchThreadsInsights(input.graphVersion, input.accessToken, input.objectId, input.edge || 'insights', input.metric, input.params);
  } catch (error) {
    if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
      throw error;
    }

    logger.info('threads_organic_insights_unavailable', {
      context: input.context,
      objectId: input.objectId,
      metric: input.metric,
      error,
    });
    return [];
  }
}

function applyThreadsMediaInsights(row: OrganicSocialMetricInput, metrics: Array<Record<string, unknown>>) {
  const views = readInsightMetricValue(findInsightMetric(metrics, 'views'));
  const replies = readInsightMetricValue(findInsightMetric(metrics, 'replies'));
  const engagementTotal = ['likes', 'replies', 'reposts', 'quotes', 'shares']
    .reduce((sum, metricName) => sum + (readInsightMetricValue(findInsightMetric(metrics, metricName)) || 0), 0);

  addMetric(row, 'views', views);
  addMetric(row, 'impressions', views);
  addMetric(row, 'repliesReceived', replies);
  addMetric(row, 'engagements', engagementTotal);
}

async function applyThreadsUserInsights(rows: Map<string, OrganicSocialMetricInput>, connection: OrganicConnectionForSync, graphVersion: string, accessToken: string, dateTo: string) {
  const followerMetrics = await fetchOptionalThreadsInsights({
    graphVersion,
    accessToken,
    context: 'user_followers_count',
    edge: 'threads_insights',
    objectId: connection.externalAccountId,
    metric: 'followers_count',
  });

  const followerCount = readInsightMetricValue(findInsightMetric(followerMetrics, 'followers_count'));
  if (followerCount !== null) {
    const endRow = rows.get(dateTo);
    if (endRow) {
      endRow.followerCount = followerCount;
    }
  }
}

function isThreadsRepostFacade(thread: Record<string, unknown>) {
  const mediaType = normalizeOptionalText(thread.media_type, 100)?.toUpperCase();
  return mediaType === 'REPOST_FACADE'
    || Boolean(readRecord(thread.reposted_post))
    || Boolean(normalizeOptionalText(thread.reposted_post, 255));
}

function isThreadsReply(reply: Record<string, unknown>) {
  return reply.is_reply === true
    || Boolean(readRecord(reply.replied_to))
    || Boolean(normalizeOptionalText(reply.replied_to, 255));
}

async function syncThreadsConnection(connection: OrganicConnectionForSync, graphVersion: string, accessToken: string, dateFrom: string, dateTo: string) {
  const dailyRows = buildEmptyDailyRows('threads', connection, dateFrom, dateTo);
  const [threads, replies] = await Promise.all([
    paginateThreads(graphVersion, accessToken, dateFrom, dateTo),
    paginateThreadsReplies(graphVersion, accessToken, dateFrom, dateTo),
  ]);
  const syncedMediaIds = new Set<string>();
  const unreadRows = new Set<OrganicSocialMetricInput>();

  for (const thread of threads) {
    const date = toMetricDate(thread.timestamp);
    const row = date ? dailyRows.get(date) : null;
    if (!row || isThreadsRepostFacade(thread)) {
      continue;
    }
    const mediaId = normalizeOptionalText(thread.id);
    if (!mediaId) {
      continue;
    }

    syncedMediaIds.add(mediaId);
    addMetric(row, 'postsPublished', 1);
    const metrics = await fetchOptionalThreadsInsights({
      graphVersion,
      accessToken,
      context: 'media',
      objectId: mediaId,
      metric: threadsMediaInsightMetricNames.join(','),
    });
    if (metrics.length) applyThreadsMediaInsights(row, metrics);
    else unreadRows.add(row);
  }

  for (const reply of replies) {
    const date = toMetricDate(reply.timestamp);
    const row = date ? dailyRows.get(date) : null;
    const mediaId = normalizeOptionalText(reply.id);
    if (!row || !mediaId || syncedMediaIds.has(mediaId) || !isThreadsReply(reply)) {
      continue;
    }

    syncedMediaIds.add(mediaId);
    addMetric(row, 'repliesSent', 1);
    const metrics = await fetchOptionalThreadsInsights({
      graphVersion,
      accessToken,
      context: 'reply_media',
      objectId: mediaId,
      metric: threadsMediaInsightMetricNames.join(','),
    });
    if (metrics.length) applyThreadsMediaInsights(row, metrics);
    else unreadRows.add(row);
  }

  // Without the insights of every post the day has no total. Null keeps the figures of an earlier sync.
  for (const row of unreadRows) Object.assign(row, { views: null, impressions: null, repliesReceived: null, engagements: null });

  await applyThreadsUserInsights(dailyRows, connection, graphVersion, accessToken, dateTo);

  return Array.from(dailyRows.values());
}

async function paginateRedditListing(accessToken: string, username: string, listing: 'submitted' | 'comments', dateFrom: string) {
  const rows: RedditThing[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  let requestCount = 0;

  do {
    visitProviderPage(seen, after ?? '');
    requestCount += 1;
    const response = await withRetry(() => axios.get(`https://oauth.reddit.com/user/${encodeURIComponent(username)}/${listing}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': process.env.AD_PULSE_REDDIT_ORGANIC_USER_AGENT?.trim() || process.env.AD_PULSE_REDDIT_USER_AGENT?.trim() || 'ad-pulse-organic-social/1.0',
      },
      params: {
        limit: 100,
        sort: 'new',
        ...(after ? { after } : {}),
      },
    }));
    const children = requireProviderRows(response.data?.data?.children) as RedditThing[];
    rows.push(...children);
    after = readProviderCursor(response.data?.data?.after);
    const oldestDate = children
      .map((child) => toMetricDate(child.data?.created_utc))
      .filter((date): date is string => Boolean(date))
      .sort()[0];
    if (oldestDate && oldestDate < dateFrom) {
      return rows;
    }
  } while (after && requestCount < 50);

  if (after) throw new Error('Reddit timeline exceeded its page limit');
  return rows;
}

async function syncRedditConnection(connection: OrganicConnectionForSync, accessToken: string, dateFrom: string, dateTo: string) {
  const dailyRows = buildEmptyDailyRows('reddit', connection, dateFrom, dateTo);
  const username = normalizeOptionalText(readRecord(connection.metadata)?.username) || connection.externalAccountName;
  const [submitted, comments] = await Promise.all([
    paginateRedditListing(accessToken, username, 'submitted', dateFrom),
    paginateRedditListing(accessToken, username, 'comments', dateFrom),
  ]);

  submitted.forEach((thing) => {
    const date = toMetricDate(thing.data?.created_utc);
    const row = date ? dailyRows.get(date) : null;
    if (!row) {
      return;
    }
    addMetric(row, 'postsPublished', 1);
    addMetric(row, 'repliesReceived', readMetricCount(thing.data?.num_comments));
    addMetric(row, 'engagements', readMetricCount(thing.data?.score));
  });
  comments.forEach((thing) => {
    const date = toMetricDate(thing.data?.created_utc);
    const row = date ? dailyRows.get(date) : null;
    if (!row) {
      return;
    }
    addMetric(row, 'repliesSent', 1);
    addMetric(row, 'engagements', readMetricCount(thing.data?.score));
  });

  return Array.from(dailyRows.values());
}

class StaleOrganicConnectionError extends BadRequestError {
  constructor() {
    super('The organic social connection changed while synchronization was in progress');
  }
}

export class OrganicSocialSyncService {
  private get graphVersion() {
    return resolveMetaGraphVersion(process.env.AD_PULSE_META_AUDIENCE_API_VERSION, process.env.AD_PULSE_META_API_VERSION);
  }

  private buildDateRange(days: number) {
    const normalizedDays = Number.isFinite(days) && days > 0 ? Math.round(days) : 30;
    const dateTo = toDateString(new Date());
    const dateFrom = shiftDateString(dateTo, -(normalizedDays - 1));

    return { dateFrom, dateTo };
  }

  private buildXRecentDateRange() {
    return this.buildDateRange(7);
  }

  private buildXArchiveDateRange() {
    const dateTo = toDateString(new Date());
    return {
      dateFrom: shiftDateString(dateTo, -30),
      dateTo: shiftDateString(dateTo, -7),
    };
  }

  private async fetchOrganicConnections(userId: string, workspaceId: string, provider: OrganicSocialProviderSlug) {
    return prisma.$queryRaw<OrganicConnectionForSync[]>(Prisma.sql`
      SELECT c."id", c."userId", c."workspaceId", c."authConnectionId", c."provider", c."externalAccountId", c."externalAccountName", c."encryptedAccessToken", c."encryptedRefreshToken", c."tokenExpiresAt", c."lastSyncedAt", c."createdAt", c."metadata",
        a."encryptedAccessToken" AS "authEncryptedAccessToken", a."encryptedRefreshToken" AS "authEncryptedRefreshToken"
      FROM "OrganicSocialConnection" c
      JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"
      WHERE c."userId" = ${userId}
        AND c."workspaceId" = ${workspaceId}
        AND c."provider" = ${provider}
        AND c."status" = ${'CONNECTED'}::"PlatformConnectionStatus"
        AND c."encryptedAccessToken" IS NOT NULL
        AND a."status" = ${'CONNECTED'}::"PlatformConnectionStatus"
        AND a."externalUserId" = c."externalAccountId"
      ORDER BY c."updatedAt" ASC
    `);
  }

  private async fetchAllOrganicConnections() {
    const connections = await prisma.$queryRaw<OrganicConnectionForSync[]>(Prisma.sql`
      SELECT c."id", c."userId", c."workspaceId", c."authConnectionId", c."provider", c."externalAccountId", c."externalAccountName", c."encryptedAccessToken", c."encryptedRefreshToken", c."tokenExpiresAt", c."lastSyncedAt", c."createdAt", c."metadata",
        a."encryptedAccessToken" AS "authEncryptedAccessToken", a."encryptedRefreshToken" AS "authEncryptedRefreshToken"
      FROM "OrganicSocialConnection" c
      JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"
      WHERE c."provider" IN (${Prisma.join([...nonMetaOrganicProviders])})
        AND c."status" = ${'CONNECTED'}::"PlatformConnectionStatus"
        AND c."workspaceId" IS NOT NULL
        AND c."encryptedAccessToken" IS NOT NULL
        AND a."status" = ${'CONNECTED'}::"PlatformConnectionStatus"
        AND a."externalUserId" = c."externalAccountId"
      ORDER BY c."updatedAt" ASC
    `);

    // The X API is paid per request, so the entitlement policy decides which workspaces get its scheduled sync.
    const xWorkspaces = connections
      .flatMap(({ provider, userId, workspaceId }) => (
        provider === 'x' && userId && workspaceId ? [{ id: workspaceId, ownerUserId: userId }] : []));
    if (xWorkspaces.length === 0) return connections;

    const allowed = await serverExtension().entitlements.filterScheduledXSync(xWorkspaces);
    return connections.filter(({ provider, workspaceId }) => provider !== 'x' || allowed.has(workspaceId!));
  }

  private async fetchMetaConnections(userId: string, workspaceId: string, provider: Extract<OrganicSocialProviderSlug, 'facebook_page' | 'instagram'>) {
    return prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: socialAudienceProviderSlugToDb[provider],
        isSelected: true,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
      },
      include: {
        authConnection: true,
      },
      orderBy: { updatedAt: 'asc' },
    });
  }

  private async fetchAllMetaConnections() {
    return prisma.socialAudienceConnection.findMany({
      where: {
        provider: {
          in: [socialAudienceProviderSlugToDb.facebook_page, socialAudienceProviderSlugToDb.instagram],
        },
        isSelected: true,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
      },
      include: {
        authConnection: true,
      },
      orderBy: { updatedAt: 'asc' },
    });
  }

  private async refreshXAccessToken(refreshToken: string): Promise<TokenRefreshResult> {
    const clientId = readXClientId();
    if (!clientId) {
      throw new BadRequestError('X organic social connections are not configured');
    }

    const clientSecret = readXClientSecret();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (clientSecret) {
      headers.Authorization = buildBasicAuthHeader(clientId, clientSecret);
    } else {
      body.set('client_id', clientId);
    }

    const response = await withRetry(() => axios.post('https://api.x.com/2/oauth2/token', body.toString(), { headers }));
    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : null,
      refreshToken: typeof response.data?.refresh_token === 'string' ? response.data.refresh_token : refreshToken,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async refreshThreadsAccessToken(accessToken: string): Promise<TokenRefreshResult> {
    const response = await withRetry(() => axios.get('https://graph.threads.net/refresh_access_token', {
      params: {
        grant_type: 'th_refresh_token',
        access_token: accessToken,
      },
    }));
    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : accessToken,
      refreshToken: null,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async refreshRedditAccessToken(refreshToken: string): Promise<TokenRefreshResult> {
    const clientId = readRedditClientId();
    const clientSecret = readRedditClientSecret();
    if (!clientId || !clientSecret) {
      throw new BadRequestError('Reddit organic social connections are not configured');
    }

    const response = await withRetry(() => axios.post('https://www.reddit.com/api/v1/access_token', new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString(), {
      auth: {
        username: clientId,
        password: clientSecret,
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': readRedditUserAgent(),
      },
    }));
    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: typeof response.data?.access_token === 'string' ? response.data.access_token : null,
      refreshToken: typeof response.data?.refresh_token === 'string' ? response.data.refresh_token : refreshToken,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      rawPayload: readRecord(response.data) || {},
    };
  }

  private async refreshOrganicToken(connection: OrganicConnectionForSync, accessToken: string, refreshToken: string | null) {
    if (connection.provider === 'x') {
      if (!refreshToken) {
        throw new BadRequestError('Reconnect X organic social to continue syncing');
      }
      return this.refreshXAccessToken(refreshToken);
    }

    if (connection.provider === 'threads') {
      return this.refreshThreadsAccessToken(accessToken);
    }

    if (!refreshToken) {
      throw new BadRequestError('Reconnect Reddit organic social to continue syncing');
    }
    return this.refreshRedditAccessToken(refreshToken);
  }

  private async updateCurrentOrganicConnection(
    tx: Prisma.TransactionClient,
    connection: OrganicConnectionForSync,
    assignments: Prisma.Sql,
    startedAt?: Date,
  ) {
    if (connection.authConnectionId) {
      const auth = await tx.$executeRaw`
        UPDATE "OrganicSocialAuthConnection" SET ${assignments}, "updatedAt" = now()
        WHERE id = ${connection.authConnectionId}
          AND "status" <> 'DISCONNECTED'
          AND "encryptedAccessToken" IS NOT DISTINCT FROM ${connection.authEncryptedAccessToken}
          AND "encryptedRefreshToken" IS NOT DISTINCT FROM ${connection.authEncryptedRefreshToken}
      `;
      if (!auth) throw new StaleOrganicConnectionError();
    }
    const source = await tx.$executeRaw`
      UPDATE "OrganicSocialConnection" SET ${assignments}, "updatedAt" = now()
      WHERE id = ${connection.id}
        AND "status" <> 'DISCONNECTED'
        AND "encryptedAccessToken" IS NOT DISTINCT FROM ${connection.encryptedAccessToken}
        AND "encryptedRefreshToken" IS NOT DISTINCT FROM ${connection.encryptedRefreshToken}
        ${startedAt ? Prisma.sql`AND ("lastSyncedAt" IS NULL OR "lastSyncedAt" < ${startedAt})` : Prisma.empty}
    `;
    if (!source) throw new StaleOrganicConnectionError();
  }

  private async storeRefreshedOrganicToken(connection: OrganicConnectionForSync, refreshed: TokenRefreshResult, existingRefreshToken: string | null, signal: AbortSignal) {
    const encryptedAccessToken = tokenEncryptionService.encrypt(refreshed.accessToken);
    const encryptedRefreshToken = tokenEncryptionService.encrypt(refreshed.refreshToken ?? existingRefreshToken);
    const tokenPayload = jsonParam({
      refreshedAt: new Date().toISOString(),
      payload: redactOrganicSocialTokenPayload(refreshed.rawPayload),
    });
    if (!connection.workspaceId) throw new StaleOrganicConnectionError();

    await workspaceTransaction(connection.workspaceId, async (tx) => {
      signal.throwIfAborted();
      await this.updateCurrentOrganicConnection(tx, connection, Prisma.sql`
        "encryptedAccessToken" = ${encryptedAccessToken},
        "encryptedRefreshToken" = ${encryptedRefreshToken},
        "tokenExpiresAt" = ${refreshed.expiresAt},
        "status" = 'CONNECTED',
        "reconnectRequiredAt" = NULL,
        "metadata" = COALESCE("metadata", '{}'::jsonb) || ${tokenPayload}::jsonb
      `);
    });

    // Subsequent provider data uses the exact credential version committed above.
    connection.encryptedAccessToken = encryptedAccessToken;
    connection.encryptedRefreshToken = encryptedRefreshToken;
    connection.authEncryptedAccessToken = encryptedAccessToken;
    connection.authEncryptedRefreshToken = encryptedRefreshToken;
    connection.tokenExpiresAt = refreshed.expiresAt;
  }

  private async markOrganicReconnectRequired(connection: OrganicConnectionForSync) {
    if (!connection.workspaceId) return;
    try {
      await workspaceTransaction(connection.workspaceId, (tx) =>
        this.updateCurrentOrganicConnection(tx, connection, Prisma.sql`"status" = 'RECONNECT_REQUIRED', "reconnectRequiredAt" = now()`));
    } catch (error) {
      if (!(error instanceof StaleOrganicConnectionError)) throw error;
    }
  }

  private async ensureOrganicAccessToken(connection: OrganicConnectionForSync) {
    const provider = connection.provider as OrganicSocialProviderSlug;
    const reconnectMessage = buildOrganicReconnectMessage(provider);
    let accessToken: string | null;
    try {
      accessToken = tokenEncryptionService.decrypt(connection.encryptedAccessToken);
    } catch (error) {
      if (isTokenEncryptionConfigurationError(error)) {
        throw error;
      }
      await this.markOrganicReconnectRequired(connection);
      throw new BadRequestError(reconnectMessage);
    }

    if (!accessToken) {
      await this.markOrganicReconnectRequired(connection);
      throw new BadRequestError(reconnectMessage);
    }

    if (!shouldRefreshOrganicToken(connection)) {
      return accessToken;
    }

    let refreshToken: string | null;
    try {
      refreshToken = tokenEncryptionService.decrypt(connection.encryptedRefreshToken);
    } catch (error) {
      if (isTokenEncryptionConfigurationError(error)) {
        throw error;
      }
      await this.markOrganicReconnectRequired(connection);
      throw new BadRequestError(reconnectMessage);
    }

    try {
      const execution = await runWithSchedulerLock(`organic-refresh:${connection.authConnectionId || connection.id}`, async (signal) => {
        // A caller can have loaded its source before a prior refresh released the lease.
        const current = await prisma.organicSocialConnection.findUnique({ where: { id: connection.id } });
        if (!current || current.status === 'DISCONNECTED' || current.encryptedAccessToken !== connection.encryptedAccessToken
          || current.encryptedRefreshToken !== connection.encryptedRefreshToken) {
          throw new StaleOrganicConnectionError();
        }
        const refreshed = await this.refreshOrganicToken(connection, accessToken, refreshToken);
        if (!refreshed.accessToken) throw new BadRequestError(reconnectMessage);
        await this.storeRefreshedOrganicToken(connection, refreshed, refreshToken, signal);
        return refreshed.accessToken;
      });
      if (!execution.result) throw new StaleOrganicConnectionError();
      return execution.result;
    } catch (error) {
      if (isReconnectRequiredError(error) || isOrganicReconnectRequestError(error) || isOrganicSocialPermissionError(error)) {
        await this.markOrganicReconnectRequired(connection);
      }

      throw error;
    }
  }

  private async ensureMetaConnectionForOrganicSync(
    connection: MetaManagedConnectionForSync,
    provider: Extract<OrganicSocialProviderSlug, 'facebook_page' | 'instagram'>,
  ) {
    try {
      return await socialAudienceService.ensureUsableMetaManagedSourceConnection(connection.id, provider);
    } catch (error) {
      const message = readAxiosErrorMessage(error).toLowerCase();
      if (message.includes('connect meta audience sources') || message.startsWith('reconnect meta audience sources')) {
        throw new MetaManagedAuthReconnectRequiredError('Reconnect Meta audience sources to sync organic social metrics');
      }

      if (message.startsWith('reconnect ')) {
        throw new MetaManagedSourceReconnectRequiredError('Reconnect Meta audience sources to sync organic social metrics');
      }

      throw error;
    }
  }

  private async syncOrganicConnection(
    connection: OrganicConnectionForSync,
    provider: OrganicSocialProviderSlug,
    accessToken: string,
    dateFrom: string,
    dateTo: string,
    options: Pick<OrganicConnectionSyncOptions, 'xSyncKind' | 'includeXProfile'> = {},
  ) {
    if (provider === 'x') {
      return syncXConnection(connection, accessToken, dateFrom, dateTo, {
        includeProfile: options.includeXProfile,
        syncKind: options.xSyncKind,
      });
    }

    if (provider === 'threads') {
      return syncThreadsConnection(connection, readThreadsGraphVersion(), accessToken, dateFrom, dateTo);
    }

    return syncRedditConnection(connection, accessToken, dateFrom, dateTo);
  }

  private async syncOrganicConnections(userId: string, workspaceId: string, provider: OrganicSocialProviderSlug, connections: OrganicConnectionForSync[], dateFrom: string, dateTo: string, options: OrganicConnectionSyncOptions = {}) {
    let syncedDays = 0;
    let syncedAccountCount = 0;
    let failedAccountCount = 0;
    const syncedConnectionIds: string[] = [];
    let firstError: unknown;
    let firstErrorMessage: string | undefined;

    for (const connection of connections) {
      options.signal?.throwIfAborted();
      try {
        const startedAt = new Date();
        const accessToken = await this.ensureOrganicAccessToken(connection);
        const rows = await this.syncOrganicConnection(connection, provider, accessToken, dateFrom, dateTo, options);
        const patch = provider === 'x' ? buildXSyncMetadataPatch(options.xSyncKind, dateFrom, dateTo) : null;
        const metadata = patch
          ? Prisma.sql`, "metadata" = COALESCE("metadata", '{}'::jsonb) || ${jsonParam(patch)}::jsonb`
          : Prisma.empty;
        const result = await workspaceTransaction(workspaceId, async (tx) => {
          options.signal?.throwIfAborted();
          await this.updateCurrentOrganicConnection(tx, connection, Prisma.sql`
            "lastSyncedAt" = ${startedAt}, "status" = 'CONNECTED', "reconnectRequiredAt" = NULL${metadata}
          `, startedAt);
          return organicSocialMetricsService.upsertDailyMetrics({ userId, workspaceId }, rows, tx);
        });
        syncedDays += result.upserted;
        syncedAccountCount += 1;
        syncedConnectionIds.push(connection.id);
      } catch (error) {
        if (!isRecoverableConnectionSyncError(error)) {
          throw error;
        }

        failedAccountCount += 1;
        if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
          await this.markOrganicReconnectRequired(connection);
        }

        const errorMessage = readAxiosErrorMessage(error);
        if (!firstError) {
          firstError = error;
          firstErrorMessage = 'Organic social provider synchronization failed';
        }
        logger.warn('organic_social_connection_sync_failed', {
          userId,
          workspaceId,
          provider,
          sourceId: connection.externalAccountId,
          dateFrom,
          dateTo,
          error: errorMessage,
        });

        if (!options.continueOnError) {
          throw error instanceof BadRequestError ? error : new BadRequestError('Organic social provider synchronization failed');
        }
      }
    }

    return { syncedAccountCount, syncedDays, syncedConnectionIds, failedAccountCount, firstError, firstErrorMessage };
  }

  private async syncMetaConnections(userId: string, workspaceId: string, provider: Extract<OrganicSocialProviderSlug, 'facebook_page' | 'instagram'>, connections: MetaManagedConnectionForSync[], dateFrom: string, dateTo: string, options: { continueOnError?: boolean; signal?: AbortSignal } = {}) {
    const adapter = new MetaOrganicGraphProvider(this.graphVersion);
    let syncedDays = 0;
    let syncedAccountCount = 0;
    let failedAccountCount = 0;
    const syncedConnectionIds: string[] = [];
    let firstError: unknown;
    let firstErrorMessage: string | undefined;

    for (const connection of connections) {
      options.signal?.throwIfAborted();
      let failurePhase: 'validation' | 'metrics' = 'validation';
      let current = connection;
      try {
        const usableConnection = await this.ensureMetaConnectionForOrganicSync(connection, provider);
        current = usableConnection;
        failurePhase = 'metrics';
        const rows = await adapter.syncMetrics(usableConnection, dateFrom, dateTo);
        const result = await workspaceTransaction(workspaceId, async (tx) => {
          options.signal?.throwIfAborted();
          await markMetaSourceSynced(tx, usableConnection);
          return organicSocialMetricsService.upsertDailyMetrics({ userId, workspaceId }, rows, tx);
        });
        syncedDays += result.upserted;
        syncedAccountCount += 1;
        syncedConnectionIds.push(usableConnection.id);
      } catch (error) {
        if (!isRecoverableConnectionSyncError(error)) {
          throw error;
        }

        failedAccountCount += 1;
        const errorMessage = readAxiosErrorMessage(error);
        if (!firstError) {
          firstError = error;
          firstErrorMessage = 'Organic social provider synchronization failed';
        }
        const shouldMarkReconnect = error instanceof MetaManagedAuthReconnectRequiredError
          || error instanceof MetaManagedSourceReconnectRequiredError
          || error instanceof MetaOrganicSourceReconnectRequiredError
          || isReconnectRequiredError(error)
          || isOrganicSocialPermissionError(error)
          || errorMessage.toLowerCase().includes('reconnect meta audience sources');
        if (shouldMarkReconnect) {
          await markSourceReconnectRequired(current);
          if (error instanceof MetaManagedAuthReconnectRequiredError
            || isOrganicSocialPermissionError(error)
            || failurePhase === 'validation' && isReconnectRequiredError(error)) {
            await markAuthReconnectRequired(current.authConnection);
          }
        }

        logger.warn('meta_organic_social_connection_sync_failed', {
          userId,
          workspaceId,
          provider,
          sourceId: connection.externalAccountId,
          dateFrom,
          dateTo,
          error: errorMessage,
        });

        if (!options.continueOnError) {
          throw error instanceof BadRequestError ? error : new BadRequestError('Organic social provider synchronization failed');
        }
      }
    }

    return { syncedAccountCount, syncedDays, syncedConnectionIds, failedAccountCount, firstError, firstErrorMessage };
  }

  private throwIfEveryConnectionFailed(result: SyncConnectionBatchResult) {
    if (result.syncedAccountCount > 0 || result.failedAccountCount === 0) {
      return;
    }

    if (result.firstError instanceof BadRequestError) {
      throw result.firstError;
    }

    throw new BadRequestError(result.firstErrorMessage || 'Unable to sync organic social metrics');
  }

  async syncProvider(scope: AdPulseTenantScope, providerValue: string, days = 30) {
    const { userId, workspaceId } = scope;
    if (!isOrganicSocialProviderSlug(providerValue)) {
      throw new BadRequestError('Unsupported organic social provider');
    }

    const { dateFrom, dateTo } = providerValue === 'x' ? this.buildDateRange(30) : this.buildDateRange(days);
    if (providerValue === 'facebook_page' || providerValue === 'instagram') {
      const connections = await this.fetchMetaConnections(userId, workspaceId, providerValue);
      if (connections.length === 0) {
        throw new BadRequestError(`Select at least one ${getOrganicSocialProviderLabel(providerValue).toLowerCase()} source in Meta audience connections before syncing organic social metrics`);
      }

      const result = await this.syncMetaConnections(userId, workspaceId, providerValue, connections, dateFrom, dateTo, { continueOnError: true });
      this.throwIfEveryConnectionFailed(result);
      return {
        provider: providerValue,
        dateFrom,
        dateTo,
        syncedAccountCount: result.syncedAccountCount,
        syncedDays: result.syncedDays,
        failedAccountCount: result.failedAccountCount,
      };
    }

    const connections = await this.fetchOrganicConnections(userId, workspaceId, providerValue);
    if (connections.length === 0) {
      throw new BadRequestError('Connect this organic social provider before syncing');
    }

    if (providerValue === 'x') {
      const initialBackfillConnections = connections.filter((connection) => !hasXInitialBackfill(connection));
      if (initialBackfillConnections.length === 0) {
        logger.info('x_organic_manual_sync_skipped_stored_snapshots_only', {
          userId,
          connectionIds: connections.map((connection) => connection.id),
        });
        return {
          provider: providerValue,
          dateFrom,
          dateTo,
          syncedAccountCount: 0,
          syncedDays: 0,
          failedAccountCount: 0,
        };
      }

      const result = await this.syncOrganicConnections(userId, workspaceId, providerValue, initialBackfillConnections, dateFrom, dateTo, {
        continueOnError: true,
        includeXProfile: true,
        xSyncKind: 'initial_backfill',
      });
      this.throwIfEveryConnectionFailed(result);

      return {
        provider: providerValue,
        dateFrom,
        dateTo,
        syncedAccountCount: result.syncedAccountCount,
        syncedDays: result.syncedDays,
        failedAccountCount: result.failedAccountCount,
      };
    }

    const result = await this.syncOrganicConnections(userId, workspaceId, providerValue, connections, dateFrom, dateTo, { continueOnError: true });
    this.throwIfEveryConnectionFailed(result);

    return {
      provider: providerValue,
      dateFrom,
      dateTo,
      syncedAccountCount: result.syncedAccountCount,
      syncedDays: result.syncedDays,
      failedAccountCount: result.failedAccountCount,
    };
  }

  async syncRecentMetricsForAll(days = 7, signal?: AbortSignal) {
    signal?.throwIfAborted();

    const { dateFrom, dateTo } = this.buildDateRange(days);
    const xRecentRange = this.buildXRecentDateRange();
    const xArchiveRange = this.buildXArchiveDateRange();
    const [organicConnections, metaConnections] = await Promise.all([
      this.fetchAllOrganicConnections(),
      this.fetchAllMetaConnections(),
    ]);
    const syncedConnectionIds = new Set<string>();
    const organicGroups = new Map<string, OrganicConnectionForSync[]>();
    organicConnections.forEach((connection) => {
      if (!connection.userId || !connection.workspaceId || !isOrganicSocialProviderSlug(connection.provider)) {
        return;
      }
      const key = `${connection.userId}\u0001${connection.workspaceId}\u0001${connection.provider}`;
      organicGroups.set(key, [...(organicGroups.get(key) || []), connection]);
    });

    for (const [key, connections] of organicGroups.entries()) {
      signal?.throwIfAborted();
      const [userId, workspaceId, provider] = key.split('\u0001') as [string, string, OrganicSocialProviderSlug];
      if (!await hasActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: userId }, workspaceSubscriptionMaintenanceOptions)) continue;
      if (provider === 'x') {
        const recentConnections = connections.filter(isXRecentSyncDue);
        if (recentConnections.length > 0) {
          const result = await this.syncOrganicConnections(userId, workspaceId, provider, recentConnections, xRecentRange.dateFrom, xRecentRange.dateTo, {
            continueOnError: true,
            includeXProfile: true,
            signal,
            xSyncKind: 'recent',
          });
          result.syncedConnectionIds.forEach((connectionId) => syncedConnectionIds.add(connectionId));
        }

        const archiveConnections = connections.filter(isXArchiveSyncDue);
        if (archiveConnections.length > 0) {
          const result = await this.syncOrganicConnections(userId, workspaceId, provider, archiveConnections, xArchiveRange.dateFrom, xArchiveRange.dateTo, {
            continueOnError: true,
            includeXProfile: false,
            signal,
            xSyncKind: 'archive',
          });
          result.syncedConnectionIds.forEach((connectionId) => syncedConnectionIds.add(connectionId));
        }
        continue;
      }

      const result = await this.syncOrganicConnections(userId, workspaceId, provider, connections, dateFrom, dateTo, { continueOnError: true, signal });
      result.syncedConnectionIds.forEach((connectionId) => syncedConnectionIds.add(connectionId));
    }

    const metaGroups = new Map<string, MetaManagedConnectionForSync[]>();
    metaConnections.forEach((connection) => {
      const provider = socialAudienceProviderDbToSlug[connection.provider];
      if (!connection.workspaceId || provider !== 'facebook_page' && provider !== 'instagram') {
        return;
      }
      const key = `${connection.userId}\u0001${connection.workspaceId}\u0001${provider}`;
      metaGroups.set(key, [...(metaGroups.get(key) || []), connection]);
    });

    for (const [key, connections] of metaGroups.entries()) {
      signal?.throwIfAborted();
      const [userId, workspaceId, provider] = key.split('\u0001') as [string, string, Extract<OrganicSocialProviderSlug, 'facebook_page' | 'instagram'>];
      if (!await hasActiveWorkspaceSubscription({ id: workspaceId, ownerUserId: userId }, workspaceSubscriptionMaintenanceOptions)) continue;
      const result = await this.syncMetaConnections(userId, workspaceId, provider, connections, dateFrom, dateTo, { continueOnError: true, signal });
      result.syncedConnectionIds.forEach((connectionId) => syncedConnectionIds.add(connectionId));
    }

    return Array.from(syncedConnectionIds);
  }
}

export const organicSocialSyncService = new OrganicSocialSyncService();
