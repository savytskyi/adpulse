import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { commitWithLease, SchedulerLockLostError } from '../../../lib/schedulerLock';
import type { CollectionRunOptions } from '../history/collectionState';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { MetaAudienceGraphProvider } from './metaGraphAdapter';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { hasActiveWorkspaceSubscription, reportProviderSyncCompleted, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import { recordProviderSyncCompletion } from '../workspace/providerSyncCompletion';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { markAuthReconnectRequired, markMetaSourceSynced, markSourceReconnectRequired } from './connectionGuards';
import { getAudienceProviderStatus } from './connectionsOverview';
import type { MetaAudienceAuthService } from './metaAudienceAuthService';
import { getMetaAudienceGraphVersion, type MetaAudienceProvider } from './metaAudienceConfig';
import {
  clampAudienceSyncEndDate,
  clampInstagramAudienceSyncEndDate,
  isReconnectRequiredError,
  readMetadata,
  toNullableJson,
} from './shared';
import {
  buildAudienceDailyMetricRows,
  getAudienceProviderLabel,
  listDateRangeDays,
  shiftDateString,
  socialAudienceProviderDbToSlug,
  socialAudienceProviderSlugToDb,
  toDateString,
  toUtcDate,
  type AudienceProviderSlug,
  type AudienceSourceMetadata,
  type DailyAudienceRow,
} from '../socialAudienceTypes';

type SocialAudienceConnectionWithAuth = Prisma.SocialAudienceConnectionGetPayload<{
  include: {
    authConnection: true;
  };
}>;

type AudienceMovementCounts = {
  audienceLoss: number;
  newAudience: number;
};

type AudienceMetricCoverageRow = {
  date: Date;
  audienceCountEndOfDay: number | null;
  netNewAudience: number | null;
  rawPayload: Prisma.JsonValue | null;
};

const exactCommunityMovementProviders = new Set<AudienceProviderSlug>(['discord', 'slack']);
const socialAudienceLogSampleSize = 10;

function requireStoredWorkspaceId(workspaceId: string | null | undefined) {
  if (!workspaceId) {
    throw new Error('Workspace scope is required');
  }

  return workspaceId;
}

function buildAudienceMovementKey(date: string, provider: AudienceProviderSlug | string, sourceId: string) {
  return `${date}\u0001${provider}\u0001${sourceId}`;
}

function readJsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readNonNegativeCount(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    const numericValue = typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;

    if (Number.isFinite(numericValue)) {
      return Math.max(0, Math.round(numericValue));
    }
  }

  return null;
}

/**
 * Join and leave events can miss members: a bot may report only some of them, and events of an erased person are gone.
 * The stored change of the member count stays complete, and the core funnel shows it, so the events only split it.
 */
function fitMovementToNetChange(events: AudienceMovementCounts, netChange: number | null): AudienceMovementCounts {
  if (netChange === null) return events;
  const newAudience = Math.max(events.newAudience, netChange + events.audienceLoss);
  return { newAudience, audienceLoss: newAudience - netChange };
}

function readAudienceMovementFromRawPayload(rawPayload: Prisma.JsonValue | null | undefined): AudienceMovementCounts | null {
  const record = readJsonRecord(rawPayload);
  if (!record) {
    return null;
  }

  if (record.movementMetricStatus === 'unavailable') {
    return null;
  }

  const newAudience = readNonNegativeCount(record, ['newAudience', 'subscribersGained']);
  const audienceLoss = readNonNegativeCount(record, ['audienceLoss', 'subscribersLost']);

  return newAudience !== null && audienceLoss !== null
    ? { newAudience, audienceLoss }
    : null;
}

function hasUnavailableMovement(rawPayload: Prisma.JsonValue | null | undefined) {
  return readJsonRecord(rawPayload)?.movementMetricStatus === 'unavailable';
}

function hasCheckedExactMovement(rawPayload: Prisma.JsonValue | null | undefined) {
  const payload = readJsonRecord(rawPayload);
  if (!payload) {
    return false;
  }

  if (payload.movementMetricStatus === 'exact' || payload.movementMetricStatus === 'unavailable') {
    return true;
  }

  if (payload.metricName === 'follower_count' && payload.newAudience === undefined) {
    return false;
  }

  return payload.newAudience !== undefined
    || payload.audienceLoss !== undefined;
}

function hasKnownAudienceMetric(row: Pick<AudienceMetricCoverageRow, 'audienceCountEndOfDay' | 'netNewAudience' | 'rawPayload'>) {
  return row.audienceCountEndOfDay !== null
    || row.netNewAudience !== null
    || readAudienceMovementFromRawPayload(row.rawPayload) !== null;
}

function isPartialAudienceMetricRow(row: Pick<AudienceMetricCoverageRow, 'audienceCountEndOfDay' | 'netNewAudience' | 'rawPayload'>) {
  return !hasKnownAudienceMetric(row) && hasUnavailableMovement(row.rawPayload);
}

function isIncompleteAudienceMetricRow(row: Pick<AudienceMetricCoverageRow, 'audienceCountEndOfDay' | 'netNewAudience' | 'rawPayload'>) {
  return !hasKnownAudienceMetric(row) && !hasUnavailableMovement(row.rawPayload);
}

function hasDailyAudienceMetric(row: Pick<DailyAudienceRow, 'audienceCountEndOfDay' | 'netNewAudience' | 'newAudience' | 'audienceLoss'>) {
  return row.audienceCountEndOfDay !== null
    || row.netNewAudience !== null
    || row.newAudience !== null && row.newAudience !== undefined
    || row.audienceLoss !== null && row.audienceLoss !== undefined;
}

function sampleForLog<T>(items: T[]) {
  return items.slice(0, socialAudienceLogSampleSize);
}

function summarizeRawPayloadMovement(rawPayload: Prisma.JsonValue | Record<string, unknown> | null | undefined) {
  const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? rawPayload as Record<string, unknown>
    : null;

  return {
    movementMetricChecked: payload?.movementMetricChecked ?? null,
    movementMetricStatus: payload?.movementMetricStatus ?? null,
    rawNewAudience: payload?.newAudience ?? null,
    rawAudienceLoss: payload?.audienceLoss ?? null,
    rawPayloadKeys: payload ? Object.keys(payload).sort() : [],
  };
}

function summarizePreparedMetricRow(row: {
  date: string;
  audienceCountEndOfDay: number | null;
  netNewAudience: number | null;
  newAudience: number | null;
  audienceLoss: number | null;
  rawPayload: Record<string, unknown> | null;
}) {
  return {
    date: row.date,
    audienceCountEndOfDay: row.audienceCountEndOfDay,
    netNewAudience: row.netNewAudience,
    newAudience: row.newAudience,
    audienceLoss: row.audienceLoss,
    rawPayloadMovement: summarizeRawPayloadMovement(row.rawPayload),
  };
}

function summarizeDailyAudienceRows(rows: DailyAudienceRow[]) {
  return {
    rowCount: rows.length,
    totals: rows.reduce((totals, row) => ({
      newAudience: totals.newAudience + (row.newAudience || 0),
      audienceLoss: totals.audienceLoss + (row.audienceLoss || 0),
      netNewAudience: totals.netNewAudience + (row.netNewAudience || 0),
      rowsWithExactMovement: totals.rowsWithExactMovement + (row.newAudience !== null && row.newAudience !== undefined || row.audienceLoss !== null && row.audienceLoss !== undefined ? 1 : 0),
      rowsWithNetOnly: totals.rowsWithNetOnly + (row.netNewAudience !== null && row.netNewAudience !== undefined && row.newAudience === undefined && row.audienceLoss === undefined ? 1 : 0),
      rowsWithAnyAudienceMetric: totals.rowsWithAnyAudienceMetric + (hasDailyAudienceMetric(row) ? 1 : 0),
      rowsWithoutAudienceMetrics: totals.rowsWithoutAudienceMetrics + (hasDailyAudienceMetric(row) ? 0 : 1),
    }), {
      newAudience: 0,
      audienceLoss: 0,
      netNewAudience: 0,
      rowsWithExactMovement: 0,
      rowsWithNetOnly: 0,
      rowsWithAnyAudienceMetric: 0,
      rowsWithoutAudienceMetrics: 0,
    }),
    rows: rows.map((row) => ({
      date: row.date,
      provider: row.provider,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      audienceCountEndOfDay: row.audienceCountEndOfDay,
      netNewAudience: row.netNewAudience,
      newAudience: row.newAudience ?? null,
      audienceLoss: row.audienceLoss ?? null,
    })),
  };
}

function isConnectedSourceConnection(connection: { status: string; authConnection?: { status: string } | null }) {
  return connection.status === 'CONNECTED' && connection.authConnection?.status === 'CONNECTED';
}

/** Collects daily audience numbers from Meta and reads the stored ones of every audience provider. */
export class AudienceMetricsService {
  constructor(private readonly auth: MetaAudienceAuthService) {}

  private async ensureUsableSourceConnection(connection: SocialAudienceConnectionWithAuth) {
    let authConnection = connection.authConnection;
    const provider = socialAudienceProviderDbToSlug[connection.provider] as MetaAudienceProvider;
    const authExpiresSoon = authConnection.tokenExpiresAt && authConnection.tokenExpiresAt.getTime() <= Date.now() + (24 * 60 * 60 * 1000);

    if (authExpiresSoon) {
      authConnection = await this.auth.refreshManagedSources(authConnection, provider);
    }

    let currentConnection = await prisma.socialAudienceConnection.findUniqueOrThrow({
      where: { id: connection.id },
      include: { authConnection: true },
    });

    if (!currentConnection.encryptedAccessToken && authConnection.status === 'CONNECTED') {
      await this.auth.refreshManagedSources(authConnection, provider);
      currentConnection = await prisma.socialAudienceConnection.findUniqueOrThrow({
        where: { id: connection.id },
        include: { authConnection: true },
      });
    }

    if (!isConnectedSourceConnection(currentConnection) || !currentConnection.encryptedAccessToken) {
      throw new BadRequestError(`Reconnect ${getAudienceProviderLabel(socialAudienceProviderDbToSlug[currentConnection.provider]).toLowerCase()} to continue syncing`);
    }

    return currentConnection;
  }

  async ensureUsableMetaManagedSourceConnection(connectionId: string, provider: MetaAudienceProvider) {
    const connection = await prisma.socialAudienceConnection.findUniqueOrThrow({
      where: { id: connectionId },
      include: { authConnection: true },
    });
    if (socialAudienceProviderDbToSlug[connection.provider] !== provider) {
      throw new BadRequestError('Selected Meta audience source does not match the requested provider');
    }

    if (isSyntheticConnection(connection) || isSyntheticConnection(connection.authConnection)) {
      throw new BadRequestError('Synthetic audience sources use saved demo data');
    }
    return this.ensureUsableSourceConnection(connection);
  }

  private async syncConnectionForRange(connection: SocialAudienceConnectionWithAuth, dateFrom: string, dateTo: string) {
    if (dateTo < dateFrom || isSyntheticConnection(connection) || isSyntheticConnection(connection.authConnection)) {
      return { syncedDays: 0 };
    }

    let current = connection;
    try {
      current = await this.ensureUsableSourceConnection(connection);
      return await this.collectMetrics(current, dateFrom, dateTo);
    } catch (error) {
      if (isReconnectRequiredError(error)) {
        await Promise.all([
          markSourceReconnectRequired(current),
          markAuthReconnectRequired(current.authConnection),
        ]);
      }

      throw error;
    }
  }

  private async collectMetrics(usableConnection: SocialAudienceConnectionWithAuth, dateFrom: string, dateTo: string) {
    const provider = socialAudienceProviderDbToSlug[usableConnection.provider];
    const snapshots = await new MetaAudienceGraphProvider(getMetaAudienceGraphVersion()).syncMetrics(usableConnection, dateFrom, dateTo);
    const metricRows = buildAudienceDailyMetricRows({ start: dateFrom, end: dateTo }, snapshots);
    const rowsWithData = metricRows.filter((row) => row.audienceCountEndOfDay !== null || row.netNewAudience !== null || row.rawPayload !== null);
    const snapshotSummaries = snapshots.map((snapshot) => ({
      date: snapshot.date,
      audienceCountEndOfDay: snapshot.audienceCountEndOfDay,
      newAudience: snapshot.newAudience ?? null,
      audienceLoss: snapshot.audienceLoss ?? null,
      rawPayloadMovement: summarizeRawPayloadMovement(snapshot.rawPayload),
    }));
    const rowSummaries = rowsWithData.map(summarizePreparedMetricRow);
    logger.info('social_audience_metric_rows_prepared', {
      userId: usableConnection.userId,
      provider,
      sourceId: usableConnection.externalAccountId,
      sourceName: usableConnection.externalAccountName,
      dateFrom,
      dateTo,
      snapshotCount: snapshots.length,
      snapshotsSampleCount: Math.min(snapshotSummaries.length, socialAudienceLogSampleSize),
      snapshotsSample: sampleForLog(snapshotSummaries),
      rowsWithDataCount: rowsWithData.length,
      rowsWithDataSampleCount: Math.min(rowSummaries.length, socialAudienceLogSampleSize),
      rowsWithDataSample: sampleForLog(rowSummaries),
    });

    const workspaceId = requireStoredWorkspaceId(usableConnection.workspaceId);
    // Meta reports the days that it still knows. A source without any measured day has not been read successfully.
    const isComplete = rowsWithData.some(hasDailyAudienceMetric);
    await workspaceTransaction(workspaceId, (transaction) => commitWithLease(transaction, async (tx) => {
      await markMetaSourceSynced(tx, usableConnection);
      if (isComplete) await recordProviderSyncCompletion(tx, workspaceId, provider);
      for (const row of rowsWithData) await tx.socialAudienceDailyMetric.upsert({
        where: {
          workspaceId_provider_externalAccountId_date: {
            workspaceId,
            provider: usableConnection.provider,
            externalAccountId: usableConnection.externalAccountId,
            date: toUtcDate(row.date),
          },
        },
        update: {
          audienceCountEndOfDay: row.audienceCountEndOfDay,
          netNewAudience: row.netNewAudience,
          rawMetrics: toNullableJson(row.rawPayload),
          rawPayload: toNullableJson(row.rawPayload),
          syncedAt: new Date(),
        },
        create: {
          userId: usableConnection.userId,
          workspaceId,
          socialAudienceConnectionId: usableConnection.id,
          provider: usableConnection.provider,
          externalAccountId: usableConnection.externalAccountId,
          date: toUtcDate(row.date),
          audienceCountEndOfDay: row.audienceCountEndOfDay,
          netNewAudience: row.netNewAudience,
          rawMetrics: toNullableJson(row.rawPayload),
          rawPayload: toNullableJson(row.rawPayload),
        },
      });
    }));
    logger.info('social_audience_metric_rows_stored', {
      userId: usableConnection.userId,
      provider,
      sourceId: usableConnection.externalAccountId,
      dateFrom,
      dateTo,
      storedDayCount: rowsWithData.length,
      storedRowsSampleCount: Math.min(rowSummaries.length, socialAudienceLogSampleSize),
      storedRowsSample: sampleForLog(rowSummaries),
    });

    if (isComplete) {
      await reportProviderSyncCompleted({ id: workspaceId, ownerUserId: usableConnection.userId }, provider);
    }

    return { syncedDays: rowsWithData.length };
  }

  private async ensureMetricCoverage(connections: SocialAudienceConnectionWithAuth[], dateFrom: string, dateTo: string) {
    for (const connection of connections) {
      // The demo stores its own days, and its accounts exist at no provider.
      if (isSyntheticConnection(connection) || isSyntheticConnection(connection.authConnection)) continue;

      const provider = socialAudienceProviderDbToSlug[connection.provider];
      const syncEnd = provider === 'instagram'
        ? clampInstagramAudienceSyncEndDate(dateTo)
        : clampAudienceSyncEndDate(dateTo);

      if (syncEnd < dateFrom) {
        continue;
      }

      const existingRows = await prisma.socialAudienceDailyMetric.findMany({
        where: {
          socialAudienceConnectionId: connection.id,
          date: {
            gte: toUtcDate(dateFrom),
            lte: toUtcDate(syncEnd),
          },
        },
        select: {
          date: true,
          audienceCountEndOfDay: true,
          netNewAudience: true,
          rawPayload: true,
        },
      });

      const existingRowsByDate = new Map(existingRows.map((row) => [toDateString(row.date), row as AudienceMetricCoverageRow]));
      const existingDates = new Set(existingRowsByDate.keys());
      const requestedDates = listDateRangeDays({ start: dateFrom, end: syncEnd });
      const hasMissingDays = requestedDates.some((date) => !existingDates.has(date));
      const incompleteMetricDates = requestedDates.filter((date) => {
        const existingRow = existingRowsByDate.get(date);
        return existingRow ? isIncompleteAudienceMetricRow(existingRow) : false;
      });
      const partialMetricDates = requestedDates.filter((date) => {
        const existingRow = existingRowsByDate.get(date);
        return existingRow ? isPartialAudienceMetricRow(existingRow) : false;
      });
      const needsExactMovementRefresh = requestedDates.some((date) => {
        const existingRow = existingRowsByDate.get(date);
        return existingRow && !hasCheckedExactMovement(existingRow.rawPayload);
      });
      const needsIncompleteMetricRefresh = incompleteMetricDates.length > 0;
      const recentThreshold = Date.now() - (6 * 60 * 60 * 1000);
      const overlapsRecentWindow = syncEnd >= shiftDateString(toDateString(new Date()), -7);
      const needsRecentRefresh = overlapsRecentWindow && (!connection.lastSyncedAt || connection.lastSyncedAt.getTime() < recentThreshold);
      logger.info('social_audience_metric_coverage_checked', {
        userId: connection.userId,
        provider,
        sourceId: connection.externalAccountId,
        sourceName: connection.externalAccountName,
        dateFrom,
        dateTo: syncEnd,
        requestedDateCount: requestedDates.length,
        existingDateCount: existingDates.size,
        missingDates: requestedDates.filter((date) => !existingDates.has(date)),
        incompleteMetricDates,
        partialMetricDates,
        hasMissingDays,
        needsIncompleteMetricRefresh,
        needsExactMovementRefresh,
        needsRecentRefresh,
        existingRows: existingRows.map((row) => ({
          date: toDateString(row.date),
          audienceCountEndOfDay: row.audienceCountEndOfDay,
          netNewAudience: row.netNewAudience,
          isIncompleteMetricRow: isIncompleteAudienceMetricRow(row as AudienceMetricCoverageRow),
          isPartialMetricRow: isPartialAudienceMetricRow(row as AudienceMetricCoverageRow),
          rawPayloadMovement: summarizeRawPayloadMovement(row.rawPayload),
        })),
      });

      if (!hasMissingDays && !needsIncompleteMetricRefresh && !needsExactMovementRefresh && !needsRecentRefresh) {
        continue;
      }

      try {
        logger.info('social_audience_metric_coverage_refreshing', {
          userId: connection.userId,
          provider,
          sourceId: connection.externalAccountId,
          dateFrom,
          dateTo: syncEnd,
          hasMissingDays,
          needsIncompleteMetricRefresh,
          needsExactMovementRefresh,
          needsRecentRefresh,
        });
        await this.syncConnectionForRange(connection, dateFrom, syncEnd);
      } catch (error) {
        logger.warn('social_audience_metric_coverage_refresh_failed', {
          userId: connection.userId,
          provider,
          sourceId: connection.externalAccountId,
          dateFrom,
          dateTo: syncEnd,
          error,
        });
      }
    }
  }

  async syncSelectedSources(
    scope: AdPulseTenantScope,
    provider: MetaAudienceProvider,
    days: 30 | 90 = 30,
    connectionIds?: string[],
  ) {
    const { userId, workspaceId } = scope;
    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: socialAudienceProviderSlugToDb[provider],
        isSelected: true,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
        ...(connectionIds && connectionIds.length > 0 ? { id: { in: connectionIds } } : {}),
      },
      include: {
        authConnection: true,
      },
      orderBy: { updatedAt: 'asc' },
    });

    const activeConnections = connections.filter(isConnectedSourceConnection);

    if (activeConnections.length === 0) {
      throw new BadRequestError(`Select at least one ${getAudienceProviderLabel(provider).toLowerCase()} source before syncing`);
    }

    const today = toDateString(new Date());
    const dateTo = today;
    const dateFrom = shiftDateString(today, -days);
    let syncedDays = 0;

    for (const connection of activeConnections) {
      const result = await this.syncConnectionForRange(connection, dateFrom, dateTo);
      syncedDays += result.syncedDays;
    }

    return {
      ...await getAudienceProviderStatus(scope, provider),
      dateFrom,
      dateTo,
      syncedSourceCount: activeConnections.length,
      syncedDays,
    };
  }

  async getSelectedSourceMetadata(
    scope: AdPulseTenantScope,
    options?: {
      providers?: AudienceProviderSlug[];
      connectionIds?: string[];
      includeUnselected?: boolean;
    },
  ): Promise<AudienceSourceMetadata[]> {
    const { userId, workspaceId } = scope;
    const providerDbValues = (options?.providers || []).map((provider) => socialAudienceProviderSlugToDb[provider]);
    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: providerDbValues.length > 0 ? { in: providerDbValues } : undefined,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
        ...(options?.includeUnselected ? {} : { isSelected: true }),
        ...(options?.connectionIds && options.connectionIds.length > 0 ? { id: { in: options.connectionIds } } : {}),
      },
      include: {
        authConnection: {
          select: { status: true },
        },
      },
      orderBy: [
        { provider: 'asc' },
        { externalAccountName: 'asc' },
      ],
    });

    return connections.filter(isConnectedSourceConnection).map((connection) => {
      const provider = socialAudienceProviderDbToSlug[connection.provider];
      return {
        selectionId: connection.id,
        provider,
        providerLabel: getAudienceProviderLabel(provider),
        sourceId: connection.externalAccountId,
        sourceName: connection.externalAccountName,
        isSelected: connection.isSelected,
        status: connection.status,
        lastSyncedAt: connection.lastSyncedAt?.toISOString() || null,
        metadata: Object.keys(readMetadata(connection.metadata)).length > 0 ? readMetadata(connection.metadata) : null,
      } satisfies AudienceSourceMetadata;
    });
  }

  private async getExactCommunityMovementByDate(scope: AdPulseTenantScope, connections: SocialAudienceConnectionWithAuth[], input: { dateFrom: string; dateTo: string }) {
    const { userId, workspaceId } = scope;
    const selectedSources = connections.flatMap((connection) => {
      const provider = socialAudienceProviderDbToSlug[connection.provider];
      return exactCommunityMovementProviders.has(provider)
        ? [{ provider, sourceId: connection.externalAccountId }]
        : [];
    });

    if (selectedSources.length === 0) {
      return new Map<string, AudienceMovementCounts>();
    }

    const selectedSourceKeys = new Set(selectedSources.map((source) => `${source.provider}\u0001${source.sourceId}`));
    const movementByDate = new Map<string, AudienceMovementCounts>();
    const events = await prisma.personEvent.findMany({
      where: {
        projectId: userId,
        workspaceId,
        eventType: { in: ['joined_community', 'left_community'] },
        occurredAt: {
          gte: toUtcDate(input.dateFrom),
          lt: toUtcDate(shiftDateString(input.dateTo, 1)),
        },
        audienceSource: {
          is: {
            provider: { in: Array.from(new Set(selectedSources.map((source) => source.provider))) },
            externalSourceId: { in: Array.from(new Set(selectedSources.map((source) => source.sourceId))) },
          },
        },
      },
      select: {
        eventType: true,
        occurredAt: true,
        audienceSource: {
          select: {
            provider: true,
            externalSourceId: true,
          },
        },
      },
    });

    events.forEach((event) => {
      const provider = event.audienceSource?.provider;
      const sourceId = event.audienceSource?.externalSourceId;
      if (!provider || !sourceId || !selectedSourceKeys.has(`${provider}\u0001${sourceId}`)) {
        return;
      }

      const key = buildAudienceMovementKey(toDateString(event.occurredAt), provider, sourceId);
      const current = movementByDate.get(key) || { audienceLoss: 0, newAudience: 0 };
      if (event.eventType === 'joined_community') {
        current.newAudience += 1;
      } else if (event.eventType === 'left_community') {
        current.audienceLoss += 1;
      }
      movementByDate.set(key, current);
    });

    return movementByDate;
  }

  async getDailyAudienceRows(
    scope: AdPulseTenantScope,
    input: {
      dateFrom: string;
      dateTo: string;
      providers?: AudienceProviderSlug[];
      sourceConnectionIds?: string[];
      allowReadMaintenance?: boolean;
    },
  ): Promise<DailyAudienceRow[]> {
    const { userId, workspaceId } = scope;
    const providerDbValues = (input.providers || []).map((provider) => socialAudienceProviderSlugToDb[provider]);
    const selectedConnections = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        isSelected: true,
        status: 'CONNECTED',
        provider: providerDbValues.length > 0 ? { in: providerDbValues } : undefined,
        authConnection: {
          status: 'CONNECTED',
        },
        ...(input.sourceConnectionIds && input.sourceConnectionIds.length > 0 ? { id: { in: input.sourceConnectionIds } } : {}),
      },
      include: {
        authConnection: true,
      },
      orderBy: { externalAccountName: 'asc' },
    });

    const activeConnections = selectedConnections.filter(isConnectedSourceConnection);

    if (activeConnections.length === 0) {
      return [];
    }

    if (input.allowReadMaintenance !== false) await this.ensureMetricCoverage(
      activeConnections
        .filter((connection) => {
          const provider = socialAudienceProviderDbToSlug[connection.provider];
          return provider === 'instagram' || provider === 'facebook_page';
        }),
      input.dateFrom,
      input.dateTo,
    );

    const metricRows = await prisma.socialAudienceDailyMetric.findMany({
      where: {
        userId,
        workspaceId,
        socialAudienceConnectionId: { in: activeConnections.map((connection) => connection.id) },
        date: {
          gte: toUtcDate(input.dateFrom),
          lte: toUtcDate(input.dateTo),
        },
      },
      include: {
        socialAudienceConnection: {
          select: {
            provider: true,
            externalAccountId: true,
            externalAccountName: true,
          },
        },
      },
      orderBy: [
        { date: 'asc' },
        { socialAudienceConnectionId: 'asc' },
      ],
    });
    const exactCommunityMovementByDate = await this.getExactCommunityMovementByDate(scope, activeConnections, input);

    const rows = metricRows.map((row) => {
      const date = toDateString(row.date);
      const provider = socialAudienceProviderDbToSlug[row.provider];
      const sourceId = row.socialAudienceConnection.externalAccountId;
      const movementUnavailable = hasUnavailableMovement(row.rawPayload);
      const communityMovement = exactCommunityMovementByDate.get(buildAudienceMovementKey(date, provider, sourceId));
      const providerMovement = readAudienceMovementFromRawPayload(row.rawPayload);
      const movement = providerMovement ?? (communityMovement
        ? fitMovementToNetChange(communityMovement, movementUnavailable ? null : row.netNewAudience)
        : null);
      const netNewAudience = movement ? movement.newAudience - movement.audienceLoss : movementUnavailable ? null : row.netNewAudience;

      return {
        date,
        provider,
        sourceId,
        sourceName: row.socialAudienceConnection.externalAccountName,
        audienceCountEndOfDay: row.audienceCountEndOfDay,
        netNewAudience,
        ...(movement ? {
          newAudience: movement.newAudience,
          audienceLoss: movement.audienceLoss,
          movementStatus: providerMovement ? 'exact' as const : 'inferred' as const,
        } : movementUnavailable ? { movementStatus: 'unavailable' as const } : {}),
      };
    });

    logger.info('social_audience_daily_rows_returned', {
      userId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      providers: input.providers || [],
      requestedSourceConnectionIds: input.sourceConnectionIds || [],
      activeConnectionCount: activeConnections.length,
      storedMetricRowCount: metricRows.length,
      summary: summarizeDailyAudienceRows(rows),
    });

    return rows;
  }

  async syncRecentMetricsForAll(days = 7, signal?: AbortSignal, { onlyIds, onIncomplete }: CollectionRunOptions = {}) {
    signal?.throwIfAborted();

    const connections = await prisma.socialAudienceConnection.findMany({
      where: {
        ...(onlyIds ? { id: { in: [...onlyIds] } } : {}),
        isSelected: true,
        status: 'CONNECTED',
        authConnection: {
          status: 'CONNECTED',
        },
        provider: {
          in: [socialAudienceProviderSlugToDb.facebook_page, socialAudienceProviderSlugToDb.instagram],
        },
      },
      include: {
        authConnection: true,
      },
      orderBy: { updatedAt: 'asc' },
    });

    signal?.throwIfAborted();

    const processedConnectionIds: string[] = [];
    const today = toDateString(new Date());
    const dateTo = today;
    const dateFrom = shiftDateString(today, -days);

    for (const connection of connections) {
      signal?.throwIfAborted();

      try {
        if (!await hasActiveWorkspaceSubscription({ id: requireStoredWorkspaceId(connection.workspaceId), ownerUserId: connection.userId }, {
          ...workspaceSubscriptionMaintenanceOptions, purpose: 'import', provider: socialAudienceProviderDbToSlug[connection.provider],
        })) continue;
        await this.syncConnectionForRange(connection, dateFrom, dateTo);
        signal?.throwIfAborted();
        processedConnectionIds.push(connection.id);
      } catch (error) {
        if ((signal?.aborted && error === signal.reason) || error instanceof SchedulerLockLostError) {
          throw error;
        }

        // Only the owner can restore a revoked connection, so a retry would not help.
        if (!isReconnectRequiredError(error)) onIncomplete?.(connection.id, error);
        logger.warn('social_audience_recent_sync_failed', {
          userId: connection.userId,
          provider: socialAudienceProviderDbToSlug[connection.provider],
          sourceId: connection.externalAccountId,
          dateFrom,
          dateTo,
          stage: 'audience',
          outcome: 'failed',
          error,
        });
      }
    }

    return processedConnectionIds;
  }
}
