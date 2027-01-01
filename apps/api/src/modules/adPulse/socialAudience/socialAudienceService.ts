import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError } from '../../../middleware/errorHandler';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { AudienceMetricsService } from './audienceMetricsService';
import { getAudienceOverview, getAudienceProviderStatus, listAudienceProviderSources } from './connectionsOverview';
import { META_AUTH_PROVIDER, type MetaAudienceProvider } from './metaAudienceConfig';
import { MetaAudienceAuthService } from './metaAudienceAuthService';
import { socialAudienceProviderSlugToDb } from '../socialAudienceTypes';
import type { ConfirmChoice } from '../adAccounts/platformAuthorization';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type MetricsArguments<Method extends 'syncSelectedSources' | 'getSelectedSourceMetadata' | 'getDailyAudienceRows' | 'syncRecentMetricsForAll'> =
  Parameters<AudienceMetricsService[Method]>;

/**
 * The entry point for Instagram and Facebook Page audiences. Sign-in and tokens belong to `MetaAudienceAuthService`,
 * stored metrics to `AudienceMetricsService`. This class owns which sources a workspace uses and combines the two.
 */
export class SocialAudienceService {
  constructor(
    private readonly auth = new MetaAudienceAuthService(),
    private readonly metrics = new AudienceMetricsService(auth),
  ) {}

  getOverview(scope: AdPulseTenantScope) {
    return getAudienceOverview(scope);
  }

  getProviderStatus(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    return getAudienceProviderStatus(scope, provider);
  }

  listProviderSources(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    return listAudienceProviderSources(scope, provider);
  }

  buildCallbackRedirectUrl(...args: Parameters<MetaAudienceAuthService['buildCallbackRedirectUrl']>) {
    return this.auth.buildCallbackRedirectUrl(...args);
  }

  startConnection(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    return this.auth.startConnection(scope, provider);
  }

  async completeConnection(scope: AdPulseTenantScope, provider: MetaAudienceProvider, code: string, state: string) {
    await this.auth.completeConnection(scope, provider, code, state);
    await this.startImport(scope, provider);
    return this.getOverview(scope);
  }

  /** See `MetaAudienceAuthService.connectAuthorized`. */
  async connectAuthorized(scope: AdPulseTenantScope, ...choice: [authorization: string, accountIds: string[], confirm: ConfirmChoice]) {
    await this.startImport(scope, await this.auth.connectAuthorized(scope, ...choice));
  }

  private async startImport(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    // The sign-in is already stored, so a failed first sync must not undo it. The scheduler tries again.
    try {
      const result = await this.syncSelectedSources(scope, provider, 30);
      logger.info('social_audience_connection_initial_sync_completed', {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        provider,
        syncedSourceCount: result.syncedSourceCount,
        syncedDays: result.syncedDays,
        dateFrom: result.dateFrom,
        dateTo: result.dateTo,
      });
    } catch (error) {
      logger.warn('social_audience_connection_initial_sync_failed', {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        provider,
        error,
      });
    }
  }

  syncSelectedSources(...args: MetricsArguments<'syncSelectedSources'>) {
    return this.metrics.syncSelectedSources(...args);
  }

  getSelectedSourceMetadata(...args: MetricsArguments<'getSelectedSourceMetadata'>) {
    return this.metrics.getSelectedSourceMetadata(...args);
  }

  getDailyAudienceRows(...args: MetricsArguments<'getDailyAudienceRows'>) {
    return this.metrics.getDailyAudienceRows(...args);
  }

  syncRecentMetricsForAll(...args: MetricsArguments<'syncRecentMetricsForAll'>) {
    return this.metrics.syncRecentMetricsForAll(...args);
  }

  ensureUsableMetaManagedSourceConnection(connectionId: string, provider: MetaAudienceProvider) {
    return this.metrics.ensureUsableMetaManagedSourceConnection(connectionId, provider);
  }

  async selectSources(scope: AdPulseTenantScope, provider: MetaAudienceProvider, connectionIds: string[]) {
    const { userId, workspaceId } = scope;
    const existingRows = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: socialAudienceProviderSlugToDb[provider],
      },
      select: {
        id: true,
        isSelected: true,
        status: true,
        encryptedAccessToken: true,
        tokenExpiresAt: true,
        externalAccountId: true,
        externalAccountName: true,
        metadata: true,
        authConnection: {
          select: { status: true },
        },
      },
    });
    const selectableIdSet = new Set(existingRows
      .filter((row) => row.status === 'CONNECTED' && row.authConnection.status === 'CONNECTED' && Boolean(row.encryptedAccessToken))
      .map((row) => row.id));
    const invalidIds = connectionIds.filter((connectionId) => !selectableIdSet.has(connectionId));
    if (invalidIds.length > 0) {
      throw new BadRequestError('One or more selected audience sources are no longer available');
    }

    const nextSelectionSet = new Set(connectionIds);
    const newlySelectedIds = existingRows
      .filter((row) => !row.isSelected && nextSelectionSet.has(row.id))
      .map((row) => row.id);

    await prisma.$transaction([
      prisma.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: socialAudienceProviderSlugToDb[provider],
        },
        data: {
          isSelected: false,
        },
      }),
      ...(connectionIds.length > 0
        ? [prisma.socialAudienceConnection.updateMany({
            where: {
              userId,
              workspaceId,
              provider: socialAudienceProviderSlugToDb[provider],
              id: { in: connectionIds },
            },
            data: {
              isSelected: true,
              status: 'CONNECTED',
            },
          })]
        : []),
    ]);

    if (newlySelectedIds.length > 0) {
      try {
        await this.syncSelectedSources(scope, provider, 30, newlySelectedIds);
      } catch (error) {
        logger.warn('social_audience_initial_backfill_failed', {
          userId,
          provider,
          connectionIds: newlySelectedIds,
          error,
        });
      }
    }

    return this.getOverview(scope);
  }

  async disconnectProvider(scope: AdPulseTenantScope, provider: MetaAudienceProvider) {
    const { userId, workspaceId } = scope;
    await disconnectProviderAccess(workspaceId, 'meta_pages', async (tx) => {
      await tx.socialAudienceConnection.updateMany({
        where: {
          userId,
          workspaceId,
          provider: socialAudienceProviderSlugToDb[provider],
        },
        data: {
          isSelected: false,
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          status: 'DISCONNECTED',
          lastSyncedAt: null,
          reconnectRequiredAt: null,
        },
      });

      const remainingConnectedRows = await tx.socialAudienceConnection.count({
        where: {
          userId,
          workspaceId,
          provider: {
            in: [socialAudienceProviderSlugToDb.facebook_page, socialAudienceProviderSlugToDb.instagram],
          },
          status: {
            in: ['CONNECTED', 'RECONNECT_REQUIRED'],
          },
        },
      });

      if (remainingConnectedRows === 0) {
        await tx.socialAudienceAuthConnection.updateMany({
          where: {
            userId,
            workspaceId,
            provider: META_AUTH_PROVIDER,
          },
          data: {
            externalUserId: null,
            encryptedAccessToken: null,
            encryptedRefreshToken: null,
            tokenExpiresAt: null,
            status: 'DISCONNECTED',
            lastSyncedAt: null,
            reconnectRequiredAt: null,
            metadata: Prisma.JsonNull,
          },
        });
      }
    });

    return this.getOverview(scope);
  }
}

export const socialAudienceService = new SocialAudienceService();
