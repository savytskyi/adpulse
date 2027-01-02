import { incompleteCoverageStatuses } from './adHistoryCoverage';
import { matchesOAuthState } from '../../../utils/oauthState';
import { randomUUID } from 'crypto';
import { awaitProviderRequest, withProviderSignal } from '../../../lib/providerRequests';
import { isLinkedInAdsEnabled } from '../../../config/deployment';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import {
  applyAccountListing,
  ensurePlatform,
  listProviderAccounts,
  invalidateDailyInsightSnapshots,
  readMetadata,
  syncAccounts,
  applyAccountSelectionToReportScope,
  ensureReportScope,
  toNullableJson,
  withPendingStateMetadata,
} from './adPulseConnectionUtils';
import { seedConnectedPlatformReports } from './adPulseReportSeeding';
import { adDailySyncService } from './adDailySyncService';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import {
  getPlatformDisplayName,
  supportedAdPlatforms,
} from '../adMetrics/platformCatalog';
import { getVisibleAdPulseConnectionStatus, isUsableAdPulseConnectionStatus } from './runtimePolicy';
import { TelegramService } from '../delivery/telegramService';
import { platformSlugToDb } from '../types';
import { type AdPulseTenantScope, type AdPulseWorkspaceScope, getTenantUserId, resolveTenantWorkspaceScope, tenantCreate, tenantWhere } from '../workspace/workspaceTenant';

import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { buildPlatformCredentials } from './platformAuthorization';
import { holdGoogleGrant, holdMetaGrant } from '../lifecycle/grantRevocation';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { markPlatformReconnectRequired } from './platformCredentialRefresh';

const telegramService = new TelegramService();
const INTEGRATION_CALLBACK_PATH = '/app/integrations';

type ReportingServiceSeedDependency = Parameters<typeof seedConnectedPlatformReports>[0];

async function assertMayConnect(scope: AdPulseTenantScope, provider: string) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertActiveWorkspaceSubscription(
    { id: resolvedScope.workspaceId, ownerUserId: resolvedScope.userId }, { purpose: 'connect', provider },
  );
}

function platformConnectionUniqueWhere(scope: AdPulseWorkspaceScope, platform: keyof typeof platformSlugToDb) {
  const dbPlatform = platformSlugToDb[platform];

  return { workspaceId_platform: { workspaceId: scope.workspaceId, platform: dbPlatform } };
}

function getAllowedFrontendOrigin() {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

  try {
    return new URL(frontendUrl).origin;
  } catch {
    return null;
  }
}

function assertAllowedOAuthRedirectUri(platform: string, redirectUri: string) {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    throw new BadRequestError('OAuth redirect URI is not allowed');
  }

  const allowedOrigin = getAllowedFrontendOrigin();
  if (!allowedOrigin || parsed.origin !== allowedOrigin) {
    throw new BadRequestError('OAuth redirect URI is not allowed');
  }

  if (parsed.pathname !== INTEGRATION_CALLBACK_PATH || parsed.hash) {
    throw new BadRequestError('OAuth redirect URI is not allowed');
  }

  const searchKeys = Array.from(parsed.searchParams.keys());
  if (searchKeys.some((key) => key !== 'platform') || parsed.searchParams.get('platform') !== platform) {
    throw new BadRequestError('OAuth redirect URI is not allowed');
  }
}

export async function listIntegrations(scope: AdPulseTenantScope, options: { allowReadMaintenance?: boolean } = {}) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  if (options.allowReadMaintenance !== false) {
    await telegramService.syncPendingConnection(resolvedScope);
  }

  const [connections, channels] = await Promise.all([
    prisma.platformConnection.findMany({
      where: tenantWhere(resolvedScope),
      include: {
        adAccounts: {
          include: {
            dailyCoverage: {
              where: {
                OR: [
                  { campaign: { in: incompleteCoverageStatuses } },
                  { performance: { in: incompleteCoverageStatuses } },
                  { conversion: { in: incompleteCoverageStatuses } },
                ],
              },
              orderBy: { date: 'asc' },
              take: 1,
            },
          },
        },
      },
    }),
    prisma.notificationChannel.findMany({
      where: tenantWhere(resolvedScope),
    }),
  ]);

  const states = connections.length ? await prisma.adPulseDailySyncState.findMany({
    where: { ...tenantWhere(resolvedScope), sourceType: 'ADS', verificationStartDate: { not: null } },
    select: { accountId: true, verificationStartDate: true, lastSyncedDate: true },
  }) : [];
  const historyStates = new Map(states.map((state) => [state.accountId, state]));

  const channelMap = new Map(channels.map((channel) => [channel.type, channel]));

  // A provider that is off is not offered. An earlier connection stays visible, so that its owner can disconnect it.
  const offered = supportedAdPlatforms.filter((platform) => platform !== 'linkedin' || isLinkedInAdsEnabled()
    || connections.some((connection) => connection.platform === 'LINKEDIN' && connection.status !== 'DISCONNECTED'));
  const platformIntegrations = offered.map((platform) => {
    const dbPlatform = platformSlugToDb[platform];
    const connection = connections.find((item) => item.platform === dbPlatform);
    const isUsableConnection = connection ? isUsableAdPulseConnectionStatus(connection.status) : false;
    const visibleAccounts = isUsableConnection
      ? (connection?.adAccounts || []).filter((account) => (account.status ?? 'ACTIVE') === 'ACTIVE')
      : [];

    return {
      platform,
      status: connection ? getVisibleAdPulseConnectionStatus(connection.status) : 'DISCONNECTED',
      accountCount: visibleAccounts.length,
      selectedAccountIds: visibleAccounts.filter((account) => account.isSelected).map((account) => account.id),
      accounts:
        visibleAccounts.map((account) => ({
          id: account.id,
          name: account.name,
          externalAccountId: account.externalAccountId,
          isSelected: account.isSelected,
          historyCoverage: {
            verifiedFrom: historyStates.get(account.id)?.verificationStartDate?.toISOString().slice(0, 10) || null,
            verifiedThrough: historyStates.get(account.id)?.lastSyncedDate?.toISOString().slice(0, 10) || null,
            firstIncompleteDay: account.dailyCoverage?.[0] || null,
          },
          currency: account.currency,
          timezone: account.timezone,
        })),
    };
  });

  return [
    ...platformIntegrations,
    {
      platform: 'telegram',
      status: channelMap.get('TELEGRAM')?.status || 'PENDING',
      accountCount: 0,
      selectedAccountIds: [],
      accounts: [],
      enabled: channelMap.get('TELEGRAM')?.isEnabled || false,
    },
  ];
}

export async function startPlatformConnection(
  reportingService: ReportingServiceSeedDependency,
  scope: AdPulseTenantScope,
  platformValue: string,
  redirectUri: string,
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertMayConnect(resolvedScope, platformValue);
  const userId = getTenantUserId(resolvedScope);
  const platform = ensurePlatform(platformValue);
  assertAllowedOAuthRedirectUri(platform, redirectUri);
  const provider = getAdsProvider(platform);
  const pendingState = randomUUID();
  const authUrl = provider.buildAuthorizationUrl(pendingState, redirectUri);

  if (!authUrl) {
    if (process.env.NODE_ENV === 'production') {
      throw new BadRequestError(`${getPlatformDisplayName(platform)} is not configured for live connections`);
    }

    const key = platformConnectionUniqueWhere(resolvedScope, platform);
    const previous = await prisma.platformConnection.findUnique({ where: key });
    const data = {
      externalUserId: null,
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      status: 'CONNECTED' as const,
      reconnectRequiredAt: null,
      metadata: { source: 'mock' },
      importsSelectedOnly: false,
      importedAccountIds: [],
    };
    const now = new Date();
    const candidate = {
      ...tenantCreate(resolvedScope), id: randomUUID(), platform: platformSlugToDb[platform],
      credentialRevision: 0, accountSyncRevision: 0, createdAt: now, updatedAt: now, lastSyncedAt: null,
      ...previous, ...data,
    };
    const accounts = await listProviderAccounts(candidate);
    const connection = await workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
      const current = await tx.platformConnection.findUnique({ where: key });
      if (current?.id !== previous?.id || current?.credentialRevision !== previous?.credentialRevision
        || current?.accountSyncRevision !== previous?.accountSyncRevision
        || current?.updatedAt.getTime() !== previous?.updatedAt.getTime()) {
        throw new BadRequestError('The connection changed while accounts were loading. Try connecting again.');
      }
      const saved = await tx.platformConnection.upsert({
        where: key,
        update: { ...data, credentialRevision: { increment: 1 }, lastSyncedAt: now },
        create: { ...tenantCreate(resolvedScope), id: candidate.id, platform: candidate.platform, ...data, lastSyncedAt: now },
      });
      await applyAccountListing(tx, saved, accounts);
      await ensureReportScope(resolvedScope, tx);
      await invalidateDailyInsightSnapshots(resolvedScope, tx);
      return saved;
    });
    const shouldSeedConnectedPlatformReports = previous?.status !== 'CONNECTED'
      || readMetadata(previous.metadata)?.source !== 'mock';

    if (shouldSeedConnectedPlatformReports) {
      try {
        await seedConnectedPlatformReports(reportingService, resolvedScope, platform, connection.id);
      } catch (error) {
        logger.warn('platform_connection_report_seed_failed', {
          userId,
          platform,
          connectionId: connection.id,
          error,
        });
      }
    }

    return {
      mode: 'mock',
      integration: {
        platform,
        status: connection.status,
      },
    } as const;
  }

  await workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const where = platformConnectionUniqueWhere(resolvedScope, platform);
    const current = await tx.platformConnection.findUnique({ where });
    const metadata = { ...readMetadata(current?.metadata) };
    delete metadata.pendingConnectionAttempt;
    await tx.platformConnection.upsert({
      where,
      update: { metadata: withPendingStateMetadata(metadata, pendingState) },
      create: {
        ...tenantCreate(resolvedScope),
        platform: platformSlugToDb[platform],
        status: 'DISCONNECTED',
        metadata: withPendingStateMetadata(null, pendingState),
      },
    });
  });

  return {
    mode: 'oauth',
    authUrl,
    state: pendingState,
  } as const;
}

export async function completePlatformConnection(
  reportingService: ReportingServiceSeedDependency,
  scope: AdPulseTenantScope,
  platformValue: string,
  code: string,
  redirectUri: string,
  state?: string,
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertMayConnect(resolvedScope, platformValue);
  const userId = getTenantUserId(resolvedScope);
  const platform = ensurePlatform(platformValue);
  assertAllowedOAuthRedirectUri(platform, redirectUri);
  const provider = getAdsProvider(platform);
  const attempt = randomUUID();
  const where = platformConnectionUniqueWhere(resolvedScope, platform);
  const previous = await workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const current = await tx.platformConnection.findUnique({ where });
    const metadata = { ...readMetadata(current?.metadata) };
    if (!current || !matchesOAuthState(metadata.pendingState, state)) {
      throw new BadRequestError('Invalid provider state');
    }
    delete metadata.pendingState;
    await tx.platformConnection.update({
      where: { id: current.id },
      data: { metadata: toNullableJson({ ...metadata, pendingConnectionAttempt: attempt }) },
    });
    return current;
  });

  const signal = AbortSignal.timeout(60_000);
  const result = await withProviderSignal(signal, () =>
    awaitProviderRequest(signal, () => provider.connect({ code, redirectUri })));
  const credentials = buildPlatformCredentials(result);
  const accounts = await listProviderAccounts({ ...previous, ...credentials, metadata: result.metadata as typeof previous.metadata });

  const connection = await workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const current = await tx.platformConnection.findUnique({ where });
    if (!current || readMetadata(current.metadata)?.pendingConnectionAttempt !== attempt) {
      throw new BadRequestError('The connection changed while authorization was in progress. Start again.');
    }
    if (platform === 'meta') await holdMetaGrant(tx, 'ads', credentials.externalUserId);
    if (platform === 'google') await holdGoogleGrant(tx, 'GOOGLE', credentials.externalUserId);

    const saved = await tx.platformConnection.update({
      where: { id: current.id },
      data: {
        ...credentials,
        metadata: toNullableJson(result.metadata),
        credentialRevision: { increment: 1 },
        lastSyncedAt: new Date(),
        // Whoever works in the workspace signed in with an account of their own, so an earlier limit is over.
        importsSelectedOnly: false,
        importedAccountIds: [],
      },
    });
    await applyAccountListing(tx, saved, accounts);
    await ensureReportScope(resolvedScope, tx);
    await invalidateDailyInsightSnapshots(resolvedScope, tx);
    return saved;
  });

  await startPlatformImport(reportingService, resolvedScope, platform, connection.id, { isFirst: previous.status !== 'CONNECTED' });

  logger.info('platform_connection_completed', {
    userId,
    platform,
    status: connection.status,
  });

  return {
    mode: 'live',
    integration: {
      platform,
      status: connection.status,
    },
  };
}

/** The first sync and the first reports. The connection is stored, so a failure only leaves them to the scheduled jobs. */
export async function startPlatformImport(
  reportingService: ReportingServiceSeedDependency,
  resolvedScope: AdPulseWorkspaceScope,
  platform: ReturnType<typeof ensurePlatform>,
  connectionId: string,
  { isFirst }: { isFirst: boolean },
) {
  const userId = getTenantUserId(resolvedScope);
  try {
    const historySyncResult = await adDailySyncService.syncRecentForConnection(connectionId, AbortSignal.timeout(15_000));
    logger.info('platform_connection_initial_history_sync_completed', {
      userId,
      platform,
      connectionId,
      processedAccountIds: historySyncResult.processedAccountIds,
      rowsUpserted: historySyncResult.rowsUpserted,
      rowsSkipped: historySyncResult.rowsSkipped,
    });
  } catch (error) {
    logger.warn('platform_connection_initial_history_sync_failed', {
      userId,
      platform,
      connectionId,
      error,
    });
  }

  if (isFirst) {
    try {
      await seedConnectedPlatformReports(reportingService, resolvedScope, platform, connectionId);
    } catch (error) {
      logger.warn('platform_connection_report_seed_failed', {
        userId,
        platform,
        connectionId,
        error,
      });
    }
  }
}

export async function selectAccounts(scope: AdPulseTenantScope, platformValue: string, accountIds: string[]) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertMayConnect(resolvedScope, platformValue);
  const platform = ensurePlatform(platformValue);
  const requestedAccountIds = Array.from(new Set(
    (Array.isArray(accountIds) ? accountIds : [])
      .map((accountId) => (typeof accountId === 'string' ? accountId.trim() : ''))
      .filter(Boolean),
  ));
  return workspaceTransaction(resolvedScope.workspaceId, async (tx) => {
    const connection = await tx.platformConnection.findUnique({
      where: platformConnectionUniqueWhere(resolvedScope, platform),
    });

    if (!connection) {
      throw new BadRequestError('Connect the platform before selecting accounts');
    }

    if (!isUsableAdPulseConnectionStatus(connection.status)) {
      throw new BadRequestError(`${getPlatformDisplayName(platform)} must be reconnected with live credentials`);
    }

    if (requestedAccountIds.length > 0) {
      const matchingAccountCount = await tx.adAccount.count({
        where: {
          id: { in: requestedAccountIds },
          platformConnectionId: connection.id,
          status: 'ACTIVE',
        },
      });

      if (matchingAccountCount !== requestedAccountIds.length) {
        throw new BadRequestError('Ad account not found');
      }
    }

    await tx.adAccount.updateMany({
      where: { platformConnectionId: connection.id },
      data: { isSelected: false },
    });

    if (requestedAccountIds.length > 0) {
      await tx.adAccount.updateMany({
        where: {
          id: { in: requestedAccountIds },
          platformConnectionId: connection.id,
          status: 'ACTIVE',
        },
        data: { isSelected: true },
      });
    }

    await applyAccountSelectionToReportScope(resolvedScope, tx, connection.id);
    await invalidateDailyInsightSnapshots(resolvedScope, tx);

    return tx.adAccount.findMany({
      where: { platformConnectionId: connection.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });
  });
}

export async function syncPlatformAccounts(scope: AdPulseTenantScope, platformValue: string) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  await assertMayConnect(resolvedScope, platformValue);
  const userId = getTenantUserId(resolvedScope);
  const platform = ensurePlatform(platformValue);
  const connection = await prisma.platformConnection.findUnique({
    where: platformConnectionUniqueWhere(resolvedScope, platform),
  });

  if (!connection) {
    throw new BadRequestError('Platform is not connected');
  }

  if (!isUsableAdPulseConnectionStatus(connection.status)) {
    throw new BadRequestError(`${getPlatformDisplayName(platform)} must be reconnected with live credentials`);
  }

  try {
    await syncAccounts(connection);
  } catch (error) {
    if (isProviderReconnectError(error)) {
      logger.warn('platform_accounts_sync_reconnect_required', {
        userId,
        platform,
        connectionId: connection.id,
        error,
      });
      await markPlatformReconnectRequired(connection.id, connection.credentialRevision);
    } else {
      logger.warn('platform_accounts_sync_failed', {
        userId,
        platform,
        connectionId: connection.id,
        error,
      });
    }
    throw error;
  }

  return listIntegrations(resolvedScope);
}

export async function disconnectPlatform(scope: AdPulseTenantScope, platformValue: string) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const platform = ensurePlatform(platformValue);
  await disconnectProviderAccess(resolvedScope.workspaceId, platform, async (tx) => {
    const connection = await tx.platformConnection.findUnique({
      where: platformConnectionUniqueWhere(resolvedScope, platform),
    });
    if (!connection) throw new BadRequestError('Platform is not connected');

    await tx.platformConnection.update({
      where: { id: connection.id },
      data: {
        externalUserId: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        credentialRevision: { increment: 1 },
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
        metadata: toNullableJson(null),
      },
    });
    await tx.adAccount.updateMany({
      where: { platformConnectionId: connection.id },
      data: { isSelected: false, status: 'DISABLED' },
    });
    await ensureReportScope(resolvedScope, tx);
    await invalidateDailyInsightSnapshots(resolvedScope, tx);
  });

  return listIntegrations(resolvedScope);
}
