import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import {
  getAudienceProviderLabel,
  listDateRangeDays,
  shiftDateString,
  socialAudienceProviderDbToSlug,
  toDateString,
  type AudienceMetricSnapshot,
} from '../socialAudienceTypes';
import {
  buildInstagramAudienceInsightWindow,
  buildMetaAudienceInsightWindow,
  clampInstagramAudienceSyncEndDate,
  extractMetricCount,
  inferInsightDateFromEndTime,
  isReconnectRequiredError,
  withRetry,
} from './shared';

export type AudienceSyncConnection = {
  provider: keyof typeof socialAudienceProviderDbToSlug;
  externalAccountId: string;
  encryptedAccessToken: string | null;
};

const META_AUDIENCE_MAX_REQUEST_RANGE_DAYS = 29;

type AudienceMovementCounts = {
  audienceLoss: number;
  newAudience: number;
  rawPayloads: unknown[];
};

const facebookPageMovementMetricCandidates = [
  { audienceLossMetric: 'page_daily_unfollows_unique', newAudienceMetric: 'page_daily_follows_unique' },
  { audienceLossMetric: 'page_fan_removes_unique', newAudienceMetric: 'page_fan_adds_unique' },
];

function buildChunkedAudienceRanges(dateFrom: string, dateTo: string) {
  const ranges: Array<{ start: string; end: string }> = [];
  let currentStart = dateFrom;

  while (currentStart <= dateTo) {
    const maxChunkEnd = shiftDateString(currentStart, META_AUDIENCE_MAX_REQUEST_RANGE_DAYS - 1);
    const currentEnd = maxChunkEnd < dateTo ? maxChunkEnd : dateTo;
    ranges.push({ start: currentStart, end: currentEnd });
    currentStart = shiftDateString(currentEnd, 1);
  }

  return ranges;
}

function dedupeSnapshotsByDate(snapshots: AudienceMetricSnapshot[]) {
  return Array.from(new Map(snapshots.map((snapshot) => [snapshot.date, snapshot])).values())
    .sort((left, right) => left.date.localeCompare(right.date));
}

function createMovementCounts(): AudienceMovementCounts {
  return { audienceLoss: 0, newAudience: 0, rawPayloads: [] };
}

function summarizeMetaInsightsData(data: unknown) {
  const metrics = Array.isArray(data) ? data as Array<Record<string, unknown>> : [];

  return metrics.map((metric) => {
    const values = Array.isArray(metric.values) ? metric.values as unknown[] : [];

    return {
      name: metric.name ?? null,
      period: metric.period ?? null,
      valuesCount: values.length,
      values: values.slice(0, 35),
      totalValue: metric.total_value ?? null,
    };
  });
}

function summarizeMovementsByDate(movementsByDate: Map<string, AudienceMovementCounts>, dateFrom: string, dateTo: string) {
  return Array.from(movementsByDate.entries())
    .filter(([date]) => date >= dateFrom && date <= dateTo)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, movement]) => ({
      date,
      newAudience: movement.newAudience,
      audienceLoss: movement.audienceLoss,
      netAudienceChange: movement.newAudience - movement.audienceLoss,
      rawPayloadCount: movement.rawPayloads.length,
    }));
}

function hasMovementsInRange(movementsByDate: Map<string, AudienceMovementCounts>, dateFrom: string, dateTo: string) {
  return Array.from(movementsByDate.keys()).some((date) => date >= dateFrom && date <= dateTo);
}

function summarizeSnapshots(snapshots: AudienceMetricSnapshot[], dateFrom: string, dateTo: string) {
  return snapshots
    .filter((snapshot) => snapshot.date >= dateFrom && snapshot.date <= dateTo)
    .map((snapshot) => ({
      date: snapshot.date,
      audienceCountEndOfDay: snapshot.audienceCountEndOfDay,
      newAudience: snapshot.newAudience ?? null,
      audienceLoss: snapshot.audienceLoss ?? null,
      movementMetricStatus: readRecord(snapshot.rawPayload)?.movementMetricStatus ?? null,
      movementMetricChecked: readRecord(snapshot.rawPayload)?.movementMetricChecked ?? null,
    }));
}

function readRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readInsightCount(value: unknown) {
  const count = extractMetricCount(value);
  return count === null ? null : Math.max(0, count);
}

function inferInstagramInsightDateFromEndTime(endTime: string) {
  const parsed = new Date(endTime);
  return Number.isNaN(parsed.getTime()) ? null : toDateString(parsed);
}

function readCountFromKeys(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null) {
      continue;
    }

    const count = readInsightCount(value);
    if (count !== null) {
      return count;
    }
  }

  return null;
}

function readMovementBreakdowns(record: Record<string, unknown>) {
  const breakdowns = Array.isArray(record.breakdowns) ? record.breakdowns as Array<Record<string, unknown>> : [];
  const movement = createMovementCounts();
  let hasMovement = false;

  breakdowns.forEach((breakdown) => {
    const results = Array.isArray(breakdown.results) ? breakdown.results as Array<Record<string, unknown>> : [];
    results.forEach((result) => {
      const label = Array.isArray(result.dimension_values)
        ? result.dimension_values.map((value) => String(value).toLowerCase()).join(' ')
        : String(result.dimension_value || result.dimension || '').toLowerCase();
      const normalizedLabel = label.replace(/[-_]+/g, ' ');
      const count = readInsightCount(result.value);
      if (count === null) {
        return;
      }

      if (normalizedLabel.includes('unfollow') || normalizedLabel.includes('non follower') || normalizedLabel.includes('remove') || normalizedLabel.includes('lost')) {
        movement.audienceLoss += count;
        hasMovement = true;
      } else if (normalizedLabel.includes('follow') || normalizedLabel.includes('add') || normalizedLabel.includes('gain')) {
        movement.newAudience += count;
        hasMovement = true;
      }
    });
  });

  return hasMovement ? movement : null;
}

function readMovementCounts(value: unknown): Pick<AudienceMovementCounts, 'audienceLoss' | 'newAudience'> | null {
  const record = readRecord(value);
  if (!record) {
    return null;
  }

  const directNewAudience = readCountFromKeys(record, ['newAudience', 'follows', 'follow', 'followers', 'followers_gained', 'follower_adds', 'adds']);
  const directAudienceLoss = readCountFromKeys(record, ['audienceLoss', 'unfollows', 'unfollow', 'unfollowers', 'followers_lost', 'follower_removes', 'removes']);
  if (directNewAudience !== null || directAudienceLoss !== null) {
    return { newAudience: directNewAudience || 0, audienceLoss: directAudienceLoss || 0 };
  }

  const breakdownMovement = readMovementBreakdowns(record);
  if (breakdownMovement) {
    return breakdownMovement;
  }

  return readMovementCounts(record.value) || readMovementCounts(record.total_value);
}

function addMovement(
  movementsByDate: Map<string, AudienceMovementCounts>,
  date: string,
  movement: Pick<AudienceMovementCounts, 'audienceLoss' | 'newAudience'>,
  rawPayload: unknown,
) {
  const current = movementsByDate.get(date) || createMovementCounts();
  current.newAudience += movement.newAudience;
  current.audienceLoss += movement.audienceLoss;
  current.rawPayloads.push(rawPayload);
  movementsByDate.set(date, current);
}

function addMovementMetricValues(
  movementsByDate: Map<string, AudienceMovementCounts>,
  metric: Record<string, unknown> | null,
  kind: 'newAudience' | 'audienceLoss',
  fallbackDate: string | null = null,
  inferDateFromEndTime: (endTime: string) => string | null = inferInsightDateFromEndTime,
) {
  const values = Array.isArray(metric?.values) ? metric.values as Array<Record<string, unknown>> : [];
  values.forEach((value) => {
    const endTime = typeof value.end_time === 'string' ? value.end_time : null;
    const date = endTime ? inferDateFromEndTime(endTime) : fallbackDate;
    const count = readInsightCount(value.value);
    if (!date || count === null) {
      return;
    }

    addMovement(movementsByDate, date, {
      newAudience: kind === 'newAudience' ? count : 0,
      audienceLoss: kind === 'audienceLoss' ? count : 0,
    }, value);
  });
}

function addCombinedMovementMetricValues(
  movementsByDate: Map<string, AudienceMovementCounts>,
  metric: Record<string, unknown> | null,
  fallbackDate: string | null = null,
  inferDateFromEndTime: (endTime: string) => string | null = inferInsightDateFromEndTime,
) {
  const values = Array.isArray(metric?.values) ? metric.values as Array<Record<string, unknown>> : [];
  values.forEach((value) => {
    const endTime = typeof value.end_time === 'string' ? value.end_time : null;
    const date = endTime ? inferDateFromEndTime(endTime) : fallbackDate;
    const movement = readMovementCounts(value.value);
    if (!date || !movement) {
      return;
    }

    addMovement(movementsByDate, date, movement, value);
  });

  const totalValueMovement = readMovementCounts(metric?.total_value);
  if (fallbackDate && totalValueMovement) {
    addMovement(movementsByDate, fallbackDate, totalValueMovement, metric?.total_value);
  }
}

function mergeMovementIntoSnapshots(snapshots: AudienceMetricSnapshot[], movementsByDate: Map<string, AudienceMovementCounts>) {
  if (movementsByDate.size === 0) {
    return snapshots;
  }

  const snapshotsByDate = new Map(snapshots.map((snapshot) => [snapshot.date, snapshot]));
  movementsByDate.forEach((movement, date) => {
    const existing = snapshotsByDate.get(date);
    snapshotsByDate.set(date, {
      date,
      audienceCountEndOfDay: existing?.audienceCountEndOfDay ?? null,
      newAudience: movement.newAudience,
      audienceLoss: movement.audienceLoss,
      rawPayload: {
        ...(existing?.rawPayload || {}),
        movementMetricStatus: 'exact',
        newAudience: movement.newAudience,
        audienceLoss: movement.audienceLoss,
        movementRawPayloads: movement.rawPayloads,
      },
    });
  });

  return Array.from(snapshotsByDate.values()).sort((left, right) => left.date.localeCompare(right.date));
}

function markMovementMetricChecked(snapshots: AudienceMetricSnapshot[], metricName: string, movementsByDate: Map<string, AudienceMovementCounts>) {
  return snapshots.map((snapshot) => ({
    ...snapshot,
    rawPayload: {
      ...snapshot.rawPayload,
      movementMetricChecked: metricName,
      movementMetricStatus: movementsByDate.has(snapshot.date) ? 'exact' : 'unavailable',
    },
  }));
}

export class MetaAudienceGraphProvider {
  private readonly tokenEncryptionService = new TokenEncryptionService();

  constructor(private readonly graphVersion: string) {}

  private get graphBaseUrl() {
    return `https://graph.facebook.com/${this.graphVersion}`;
  }

  private async fetchInstagramFollowerMovement(accessToken: string, instagramAccountId: string, dateFrom: string, dateTo: string) {
    const movementsByDate = new Map<string, AudienceMovementCounts>();
    const dailyFallbackRanges: Array<{ start: string; end: string }> = [];

    for (const range of buildChunkedAudienceRanges(dateFrom, dateTo)) {
      try {
        const window = buildInstagramAudienceInsightWindow(range.start, range.end);
        const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${instagramAccountId}/insights`, {
          params: {
            metric: 'follows_and_unfollows',
            period: 'day',
            metric_type: 'total_value',
            breakdown: 'follow_type',
            since: window.since,
            until: window.until,
            access_token: accessToken,
          },
        }));
        const metrics = Array.isArray(response?.data?.data) ? (response.data.data as Array<Record<string, unknown>>) : [];
        const movementMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === 'follows_and_unfollows') || metrics[0] || null;
        addCombinedMovementMetricValues(movementsByDate, movementMetric, range.start === range.end ? range.start : null, inferInstagramInsightDateFromEndTime);
        const rangeNeedsDailyFallback = Boolean(
          range.start !== range.end
          && readMovementCounts(movementMetric?.total_value)
          && !hasMovementsInRange(movementsByDate, range.start, range.end),
        );
        if (rangeNeedsDailyFallback) {
          dailyFallbackRanges.push(range);
        }
        logger.info('meta_instagram_follows_unfollows_response', {
          instagramAccountId,
          dateFrom: range.start,
          dateTo: range.end,
          rangeNeedsDailyFallback,
          rawMetrics: summarizeMetaInsightsData(response?.data?.data),
          parsedMovements: summarizeMovementsByDate(movementsByDate, range.start, range.end),
        });
      } catch (error) {
        logger.info('instagram_follows_unfollows_metric_unavailable', {
          instagramAccountId,
          error,
        });
      }
    }

    for (const range of dailyFallbackRanges) {
      for (const date of listDateRangeDays(range)) {
        try {
          const window = buildInstagramAudienceInsightWindow(date, date);
          const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${instagramAccountId}/insights`, {
            params: {
              metric: 'follows_and_unfollows',
              period: 'day',
              metric_type: 'total_value',
              breakdown: 'follow_type',
              since: window.since,
              until: window.until,
              access_token: accessToken,
            },
          }));
          const metrics = Array.isArray(response?.data?.data) ? (response.data.data as Array<Record<string, unknown>>) : [];
          const movementMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === 'follows_and_unfollows') || metrics[0] || null;
          addCombinedMovementMetricValues(movementsByDate, movementMetric, date, inferInstagramInsightDateFromEndTime);
          logger.info('meta_instagram_daily_follows_unfollows_response', {
            instagramAccountId,
            date,
            rawMetrics: summarizeMetaInsightsData(response?.data?.data),
            parsedMovements: summarizeMovementsByDate(movementsByDate, date, date),
          });
        } catch (error) {
          logger.info('instagram_daily_follows_unfollows_metric_unavailable', {
            instagramAccountId,
            date,
            error,
          });
        }
      }
    }

    return movementsByDate;
  }

  private async fetchFacebookPageMovement(accessToken: string, pageId: string, dateFrom: string, dateTo: string) {
    for (const candidate of facebookPageMovementMetricCandidates) {
      const movementsByDate = new Map<string, AudienceMovementCounts>();

      try {
        for (const range of buildChunkedAudienceRanges(dateFrom, dateTo)) {
          const window = buildMetaAudienceInsightWindow(range.start, range.end);
          const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${pageId}/insights`, {
            params: {
              metric: `${candidate.newAudienceMetric},${candidate.audienceLossMetric}`,
              period: 'day',
              since: window.since,
              until: window.until,
              access_token: accessToken,
            },
          }));
          const metrics = Array.isArray(response?.data?.data) ? (response.data.data as Array<Record<string, unknown>>) : [];
          const newAudienceMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === candidate.newAudienceMetric) || null;
          const audienceLossMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === candidate.audienceLossMetric) || null;
          const fallbackDate = range.start === range.end ? range.start : null;
          addMovementMetricValues(movementsByDate, newAudienceMetric, 'newAudience', fallbackDate);
          addMovementMetricValues(movementsByDate, audienceLossMetric, 'audienceLoss', fallbackDate);
          logger.info('meta_facebook_page_movement_response', {
            pageId,
            dateFrom: range.start,
            dateTo: range.end,
            metricNames: [candidate.newAudienceMetric, candidate.audienceLossMetric],
            rawMetrics: summarizeMetaInsightsData(response?.data?.data),
            parsedMovements: summarizeMovementsByDate(movementsByDate, range.start, range.end),
          });
        }

        if (movementsByDate.size > 0) {
          return movementsByDate;
        }
      } catch (error) {
        logger.info('facebook_page_movement_metric_candidate_unavailable', {
          pageId,
          metricNames: [candidate.newAudienceMetric, candidate.audienceLossMetric],
          error,
        });
      }
    }

    return new Map<string, AudienceMovementCounts>();
  }

  private async fetchInstagramFollowerSnapshots(accessToken: string, instagramAccountId: string, dateFrom: string, dateTo: string) {
    const syncEnd = clampInstagramAudienceSyncEndDate(dateTo);
    if (syncEnd < dateFrom) {
      return [];
    }

    const snapshots: AudienceMetricSnapshot[] = [];

    for (const range of buildChunkedAudienceRanges(dateFrom, syncEnd)) {
      const window = buildInstagramAudienceInsightWindow(range.start, range.end);
      const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${instagramAccountId}/insights`, {
        params: {
          metric: 'follower_count',
          period: 'day',
          since: window.since,
          until: window.until,
          access_token: accessToken,
        },
      }));

      const metrics = Array.isArray(response.data?.data) ? (response.data.data as Array<Record<string, unknown>>) : [];
      const followerMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === 'follower_count') || metrics[0] || null;
      const values = Array.isArray(followerMetric?.values) ? (followerMetric.values as Array<Record<string, unknown>>) : [];
      const snapshotsBeforeChunk = snapshots.length;

      snapshots.push(...values.flatMap((value) => {
        const endTime = typeof value.end_time === 'string' ? value.end_time : null;
        const followerCount = extractMetricCount(value.value);
        const date = endTime ? inferInstagramInsightDateFromEndTime(endTime) : null;

        if (!date || followerCount === null) {
          return [];
        }

        return [{
          date,
          audienceCountEndOfDay: null,
          newAudience: followerCount,
          rawPayload: {
            metricName: typeof followerMetric?.name === 'string' ? followerMetric.name : 'follower_count',
            endTime,
            rawSnapshot: value,
            rawValue: value.value ?? null,
          },
        } satisfies AudienceMetricSnapshot];
      }));
      logger.info('meta_instagram_follower_count_response', {
        instagramAccountId,
        dateFrom: range.start,
        dateTo: range.end,
        rawMetrics: summarizeMetaInsightsData(response.data?.data),
        parsedSnapshots: summarizeSnapshots(snapshots.slice(snapshotsBeforeChunk), range.start, range.end),
      });
    }

    const movementsByDate = await this.fetchInstagramFollowerMovement(accessToken, instagramAccountId, dateFrom, syncEnd);

    return mergeMovementIntoSnapshots(
      markMovementMetricChecked(dedupeSnapshotsByDate(snapshots), 'follows_and_unfollows', movementsByDate),
      movementsByDate,
    );
  }

  // Keep Page metric names isolated here so a future Graph API change only needs one update.
  // `page_follows` is preferred because it maps most directly to follower audience size by day.
  // `page_fans` remains as a fallback because some Pages still expose it more consistently.
  private async fetchFacebookPageSnapshots(accessToken: string, pageId: string, dateFrom: string, dateTo: string) {
    const metricCandidates = ['page_follows', 'page_fans'];

    for (const metricName of metricCandidates) {
      try {
        const snapshots: AudienceMetricSnapshot[] = [];

        for (const range of buildChunkedAudienceRanges(dateFrom, dateTo)) {
          const chunkWindow = buildMetaAudienceInsightWindow(range.start, range.end);
          const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/${pageId}/insights`, {
            params: {
              metric: metricName,
              period: 'day',
              since: chunkWindow.since,
              until: chunkWindow.until,
              access_token: accessToken,
            },
          }));

          const metrics = Array.isArray(response.data?.data) ? (response.data.data as Array<Record<string, unknown>>) : [];
          const selectedMetric = metrics.find((metric) => String(metric.name || '').toLowerCase() === metricName) || metrics[0] || null;
          const values = Array.isArray(selectedMetric?.values) ? (selectedMetric.values as Array<Record<string, unknown>>) : [];
          const snapshotsBeforeChunk = snapshots.length;

          snapshots.push(...values.flatMap((value) => {
            const endTime = typeof value.end_time === 'string' ? value.end_time : null;
            const audienceCount = extractMetricCount(value.value);
            const date = endTime ? inferInsightDateFromEndTime(endTime) : null;

            if (!date || audienceCount === null) {
              return [];
            }

            return [{
              date,
              audienceCountEndOfDay: audienceCount,
              rawPayload: {
                metricName,
                endTime,
                rawSnapshot: value,
                rawValue: value.value ?? null,
              },
            } satisfies AudienceMetricSnapshot];
          }));
          logger.info('meta_facebook_page_audience_snapshot_response', {
            pageId,
            metricName,
            dateFrom: range.start,
            dateTo: range.end,
            rawMetrics: summarizeMetaInsightsData(response.data?.data),
            parsedSnapshots: summarizeSnapshots(snapshots.slice(snapshotsBeforeChunk), range.start, range.end),
          });
        }

        if (snapshots.length > 0) {
          const movementsByDate = await this.fetchFacebookPageMovement(accessToken, pageId, dateFrom, dateTo);

          return mergeMovementIntoSnapshots(
            markMovementMetricChecked(dedupeSnapshotsByDate(snapshots), 'facebook_page_movement', movementsByDate),
            movementsByDate,
          );
        }
      } catch (error) {
        if (isReconnectRequiredError(error)) {
          throw error;
        }

        logger.info('facebook_page_metric_candidate_unavailable', {
          pageId,
          metricName,
          error,
        });
      }
    }

    return [];
  }

  async syncMetrics(connection: AudienceSyncConnection, dateFrom: string, dateTo: string): Promise<AudienceMetricSnapshot[]> {
    const accessToken = this.tokenEncryptionService.decrypt(connection.encryptedAccessToken);
    if (!accessToken) {
      throw new BadRequestError(`Reconnect ${getAudienceProviderLabel(socialAudienceProviderDbToSlug[connection.provider]).toLowerCase()} to continue syncing`);
    }

    const provider = socialAudienceProviderDbToSlug[connection.provider];
    if (provider === 'instagram') {
      return this.fetchInstagramFollowerSnapshots(accessToken, connection.externalAccountId, dateFrom, dateTo);
    }

    return this.fetchFacebookPageSnapshots(accessToken, connection.externalAccountId, dateFrom, dateTo);
  }
}
