import { nextProviderUrl, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import type { SocialAudienceProvider } from '../../../generated/prisma/client';
import { isTokenEncryptionConfigurationError, TokenEncryptionService } from '../../../lib/tokenEncryption';
import type { OrganicSocialMetricInput, OrganicSocialProviderSlug } from './organicSocialTypes';
import { listDateRangeDays, shiftDateString, socialAudienceProviderDbToSlug, toDateString } from '../socialAudienceTypes';
import {
  buildInstagramAudienceInsightWindow,
  buildMetaAudienceInsightWindow,
  clampInstagramAudienceSyncEndDate,
  extractMetricCount,
  inferInsightDateFromEndTime,
  isReconnectRequiredError,
  withRetry,
} from '../socialAudience/shared';
import { isOrganicSocialPermissionError } from './providerPermissionErrors';

export type MetaOrganicSyncConnection = {
  provider: SocialAudienceProvider;
  externalAccountId: string;
  externalAccountName: string;
  encryptedAccessToken: string | null;
};

export class MetaOrganicSourceReconnectRequiredError extends BadRequestError {}

type MetaDailyMetricKey = 'postsPublished' | 'repliesReceived' | 'impressions' | 'views' | 'profileViews' | 'reach' | 'engagements';

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readCount(value: unknown) {
  const count = extractMetricCount(value);
  return count === null ? null : Math.max(0, Math.round(count));
}

function toMetaMetricDate(value: unknown, inferDate: (endTime: string) => string | null = inferInsightDateFromEndTime) {
  if (typeof value === 'number') {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : toDateString(date);
  }

  if (typeof value !== 'string') {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : inferDate(value);
}

function buildRows(provider: OrganicSocialProviderSlug, connection: MetaOrganicSyncConnection, dateFrom: string, dateTo: string) {
  return new Map(listDateRangeDays({ start: dateFrom, end: dateTo }).map((date) => [date, {
    date,
    provider,
    externalAccountId: connection.externalAccountId,
    sourceName: connection.externalAccountName,
    postsPublished: 0,
    repliesReceived: 0,
    engagements: 0,
  } satisfies OrganicSocialMetricInput]));
}

function addMetric(row: OrganicSocialMetricInput, key: MetaDailyMetricKey, value: number | null) {
  if (value === null || !Number.isFinite(value)) {
    return;
  }

  row[key] = (Number(row[key] || 0) + value);
}

function metricValues(metric: Record<string, unknown> | null) {
  return Array.isArray(metric?.values) ? metric.values.filter(readRecord) as Array<Record<string, unknown>> : [];
}

function findMetric(metrics: Array<Record<string, unknown>>, metricName: string) {
  return metrics.find((metric) => String(metric.name || '').toLowerCase() === metricName) || null;
}

function summarizeMetric(metric: Record<string, unknown> | null) {
  return metric ? {
    name: metric.name ?? null,
    period: metric.period ?? null,
    valuesCount: metricValues(metric).length,
  } : null;
}

export class MetaOrganicGraphProvider {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  constructor(private readonly graphVersion: string) {}

  private get graphBaseUrl() {
    return `https://graph.facebook.com/${this.graphVersion}`;
  }

  private decryptAccessToken(connection: MetaOrganicSyncConnection) {
    let accessToken: string | null;
    try {
      accessToken = this.tokenEncryptionService.decrypt(connection.encryptedAccessToken);
    } catch (error) {
      if (isTokenEncryptionConfigurationError(error)) {
        throw error;
      }
      throw new MetaOrganicSourceReconnectRequiredError('Reconnect Meta audience sources to sync organic social metrics');
    }

    if (!accessToken) {
      throw new MetaOrganicSourceReconnectRequiredError('Reconnect Meta audience sources to sync organic social metrics');
    }

    return accessToken;
  }

  private async paginateEdge(url: string, params: Record<string, unknown>) {
    const rows: Array<Record<string, unknown>> = [];
    let nextUrl: string | null = url;
    let nextParams: Record<string, unknown> | undefined = params;
    let requestCount = 0;

    const seen = new Set<string>();
    while (nextUrl && requestCount < 50) {
      visitProviderPage(seen, nextUrl);
      requestCount += 1;
      const response = await withRetry(() => axios.get(nextUrl as string, { params: nextParams, maxRedirects: 0 }));
      rows.push(...requireProviderRows(response.data?.data));
      nextUrl = nextProviderUrl(response.data?.paging?.next, url);
      nextParams = undefined;
    }
    if (nextUrl) throw new Error('Provider discovery exceeded its page limit');

    return rows;
  }

  private async fetchInsights(accessToken: string, objectId: string, params: Record<string, unknown>) {
    const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${objectId}/insights`, {
      params: {
        ...params,
        access_token: accessToken,
      },
    }));

    return Array.isArray(response.data?.data)
      ? response.data.data.filter(readRecord) as Array<Record<string, unknown>>
      : [];
  }

  private applyDailyInsightMetric(
    rows: Map<string, OrganicSocialMetricInput>,
    metric: Record<string, unknown> | null,
    key: MetaDailyMetricKey,
    dateFrom: string,
    dateTo: string,
    inferDate: (endTime: string) => string | null = inferInsightDateFromEndTime,
  ) {
    metricValues(metric).forEach((value) => {
      const date = typeof value.end_time === 'string' ? inferDate(value.end_time) : null;
      const row = date ? rows.get(date) : null;
      const count = readCount(value.value);
      if (!date || !row || date < dateFrom || date > dateTo || count === null) {
        return;
      }

      addMetric(row, key, count);
    });
  }

  private async applyFacebookPosts(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, pageId: string, dateFrom: string, dateTo: string) {
    const posts = await this.paginateEdge(`${this.graphBaseUrl}/${pageId}/posts`, {
      fields: 'id,created_time,comments.summary(true).limit(0),likes.summary(true).limit(0),shares',
      since: `${dateFrom}T00:00:00+0000`,
      until: `${shiftDateString(dateTo, 1)}T00:00:00+0000`,
      limit: 100,
      access_token: accessToken,
    });

    posts.forEach((post) => {
      const date = toMetaMetricDate(post.created_time, (value) => {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? null : toDateString(parsed);
      });
      const row = date ? rows.get(date) : null;
      if (!row) {
        return;
      }

      const comments = readCount(readRecord(post.comments)?.summary && readRecord(readRecord(post.comments)?.summary)?.total_count);
      const likes = readCount(readRecord(post.likes)?.summary && readRecord(readRecord(post.likes)?.summary)?.total_count);
      const shares = readCount(readRecord(post.shares)?.count);
      addMetric(row, 'postsPublished', 1);
      addMetric(row, 'repliesReceived', comments);
      addMetric(row, 'engagements', (comments || 0) + (likes || 0) + (shares || 0));
    });
  }

  private async applyFacebookInsights(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, pageId: string, dateFrom: string, dateTo: string) {
    try {
      const window = buildMetaAudienceInsightWindow(dateFrom, dateTo);
      const metrics = await this.fetchInsights(accessToken, pageId, {
        metric: 'page_impressions,page_impressions_unique,page_post_engagements,page_views_total',
        period: 'day',
        since: window.since,
        until: window.until,
      });

      const impressions = findMetric(metrics, 'page_impressions');
      const reach = findMetric(metrics, 'page_impressions_unique');
      const engagements = findMetric(metrics, 'page_post_engagements');
      const profileViews = findMetric(metrics, 'page_views_total');
      this.applyDailyInsightMetric(rows, impressions, 'impressions', dateFrom, dateTo);
      this.applyDailyInsightMetric(rows, impressions, 'views', dateFrom, dateTo);
      this.applyDailyInsightMetric(rows, reach, 'reach', dateFrom, dateTo);
      this.applyDailyInsightMetric(rows, engagements, 'engagements', dateFrom, dateTo);
      this.applyDailyInsightMetric(rows, profileViews, 'profileViews', dateFrom, dateTo);
      logger.info('meta_facebook_organic_insights_synced', {
        pageId,
        dateFrom,
        dateTo,
        metrics: [impressions, reach, engagements, profileViews].map(summarizeMetric),
      });
    } catch (error) {
      if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
        throw error;
      }

      logger.info('meta_facebook_organic_insights_unavailable', {
        pageId,
        dateFrom,
        dateTo,
        error,
      });
    }
  }

  private async applyFacebookProfile(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, pageId: string, dateTo: string) {
    try {
      const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${pageId}`, {
        params: {
          fields: 'followers_count,fan_count,name',
          access_token: accessToken,
        },
      }));
      const data = readRecord(response.data) || {};
      const followerCount = readCount(data.followers_count) ?? readCount(data.fan_count);
      const row = rows.get(dateTo);
      if (row && followerCount !== null) {
        row.followerCount = followerCount;
      }
    } catch (error) {
      if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
        throw error;
      }

      logger.info('meta_facebook_organic_profile_unavailable', {
        pageId,
        error,
      });
    }
  }

  private async syncFacebookPage(connection: MetaOrganicSyncConnection, accessToken: string, dateFrom: string, dateTo: string) {
    const rows = buildRows('facebook_page', connection, dateFrom, dateTo);

    await this.applyFacebookPosts(rows, accessToken, connection.externalAccountId, dateFrom, dateTo);
    await this.applyFacebookInsights(rows, accessToken, connection.externalAccountId, dateFrom, dateTo);
    await this.applyFacebookProfile(rows, accessToken, connection.externalAccountId, dateTo);

    return Array.from(rows.values());
  }

  private async applyInstagramMedia(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, instagramAccountId: string, dateFrom: string, dateTo: string) {
    const media = await this.paginateEdge(`${this.graphBaseUrl}/${instagramAccountId}/media`, {
      fields: 'id,timestamp,comments_count,like_count,media_type',
      since: `${dateFrom}T00:00:00+0000`,
      until: `${shiftDateString(dateTo, 1)}T00:00:00+0000`,
      limit: 100,
      access_token: accessToken,
    });

    media.forEach((item) => {
      const date = toMetaMetricDate(item.timestamp, (value) => {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? null : toDateString(parsed);
      });
      const row = date ? rows.get(date) : null;
      if (!row) {
        return;
      }

      const comments = readCount(item.comments_count);
      const likes = readCount(item.like_count);
      addMetric(row, 'postsPublished', 1);
      addMetric(row, 'repliesReceived', comments);
      addMetric(row, 'engagements', (comments || 0) + (likes || 0));
    });
  }

  private async applyInstagramInsights(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, instagramAccountId: string, dateFrom: string, dateTo: string) {
    const insightDateTo = clampInstagramAudienceSyncEndDate(dateTo);
    if (insightDateTo < dateFrom) {
      return;
    }

    const window = buildInstagramAudienceInsightWindow(dateFrom, insightDateTo);
    const metricCandidates = [
      ['impressions', 'reach', 'profile_views'],
      ['views', 'reach', 'profile_views'],
    ];

    for (const metricNames of metricCandidates) {
      try {
        const metrics = await this.fetchInsights(accessToken, instagramAccountId, {
          metric: metricNames.join(','),
          period: 'day',
          since: window.since,
          until: window.until,
        });
        const impressions = findMetric(metrics, 'impressions');
        const views = findMetric(metrics, 'views');
        const reach = findMetric(metrics, 'reach');
        const profileViews = findMetric(metrics, 'profile_views');
        this.applyDailyInsightMetric(rows, impressions, 'impressions', dateFrom, insightDateTo, inferInsightDateFromEndTime);
        this.applyDailyInsightMetric(rows, views, 'views', dateFrom, insightDateTo, inferInsightDateFromEndTime);
        this.applyDailyInsightMetric(rows, reach, 'reach', dateFrom, insightDateTo, inferInsightDateFromEndTime);
        this.applyDailyInsightMetric(rows, profileViews, 'profileViews', dateFrom, insightDateTo, inferInsightDateFromEndTime);
        logger.info('meta_instagram_organic_insights_synced', {
          instagramAccountId,
          dateFrom,
          dateTo: insightDateTo,
          metricNames,
          metrics: [impressions, views, reach, profileViews].map(summarizeMetric),
        });
        return;
      } catch (error) {
        if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
          throw error;
        }

        logger.info('meta_instagram_organic_insight_candidate_unavailable', {
          instagramAccountId,
          metricNames,
          error,
        });
      }
    }
  }

  private async applyInstagramProfile(rows: Map<string, OrganicSocialMetricInput>, accessToken: string, instagramAccountId: string, dateTo: string) {
    try {
      const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${instagramAccountId}`, {
        params: {
          fields: 'followers_count,username,name',
          access_token: accessToken,
        },
      }));
      const followerCount = readCount(readRecord(response.data)?.followers_count);
      const row = rows.get(dateTo);
      if (row && followerCount !== null) {
        row.followerCount = followerCount;
      }
    } catch (error) {
      if (isReconnectRequiredError(error) || isOrganicSocialPermissionError(error)) {
        throw error;
      }

      logger.info('meta_instagram_organic_profile_unavailable', {
        instagramAccountId,
        error,
      });
    }
  }

  private async syncInstagram(connection: MetaOrganicSyncConnection, accessToken: string, dateFrom: string, dateTo: string) {
    const rows = buildRows('instagram', connection, dateFrom, dateTo);

    await this.applyInstagramMedia(rows, accessToken, connection.externalAccountId, dateFrom, dateTo);
    await this.applyInstagramInsights(rows, accessToken, connection.externalAccountId, dateFrom, dateTo);
    await this.applyInstagramProfile(rows, accessToken, connection.externalAccountId, dateTo);

    return Array.from(rows.values());
  }

  async syncMetrics(connection: MetaOrganicSyncConnection, dateFrom: string, dateTo: string) {
    const accessToken = this.decryptAccessToken(connection);
    const provider = socialAudienceProviderDbToSlug[connection.provider];

    if (provider === 'facebook_page') {
      return this.syncFacebookPage(connection, accessToken, dateFrom, dateTo);
    }

    if (provider === 'instagram') {
      return this.syncInstagram(connection, accessToken, dateFrom, dateTo);
    }

    throw new BadRequestError('Unsupported Meta organic social provider');
  }
}
