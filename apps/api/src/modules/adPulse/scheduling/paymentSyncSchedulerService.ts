import { withProviderSignal, withProviderWorkspace } from '../../../lib/providerRequests';
import { mapWithConcurrency } from '../../../lib/boundedConcurrency';
import { logger } from '../../../lib/logger';
import prisma from '../../../lib/database';
import type { PaymentIntegrationProvider } from '../../../generated/prisma/client';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, schedulerLockKeys, type SchedulerExecutionCoordinator } from '../../../lib/schedulerLock';
import { paddlePaymentService } from '../payments/paddlePaymentService';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import { shopifyPaymentService } from '../payments/shopifyPaymentService';
import { stripePaymentService } from '../payments/stripePaymentService';
import { wayForPayPaymentService } from '../payments/wayForPayPaymentService';
import { WAYFORPAY_RECENT_SYNC_DAYS } from '../payments/wayForPayPaymentUtils';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import type { PaymentTenantScope } from '../payments/paymentWorkspaceScope';

type PaymentSyncProvider = {
  label: string;
  provider: PaymentIntegrationProvider;
  syncRecent: (scope: PaymentTenantScope, days: number) => Promise<unknown>;
};

const defaultPaymentSyncProviders: PaymentSyncProvider[] = [
  { label: 'stripe', provider: 'STRIPE', syncRecent: (scope, days) => stripePaymentService.syncRecent(scope, days) },
  { label: 'shopify', provider: 'SHOPIFY', syncRecent: (scope, days) => shopifyPaymentService.syncRecent(scope, days) },
  { label: 'paddle', provider: 'PADDLE', syncRecent: (scope, days) => paddlePaymentService.syncRecent(scope, days) },
  { label: 'wayforpay', provider: 'WAYFORPAY', syncRecent: (scope, days) => wayForPayPaymentService.syncRecent(scope, days) },
];

export class PaymentSyncSchedulerService {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPollPromise: Promise<void> | null = null;

  constructor(
    private readonly paymentSyncProviders: PaymentSyncProvider[] = defaultPaymentSyncProviders,
    private readonly executionCoordinator: SchedulerExecutionCoordinator = runWithSchedulerLock,
  ) {}

  start() {
    if (process.env.AD_PULSE_PAYMENT_SYNC_ENABLED === 'false' || this.intervalId) {
      return;
    }

    const intervalMs = resolvePositiveSchedulerSetting(
      process.env.AD_PULSE_PAYMENT_SYNC_INTERVAL_MS ?? process.env.AD_PULSE_SCHEDULER_INTERVAL_MS,
      15 * 60 * 1000,
    );

    this.intervalId = setInterval(() => {
      void this.pollPendingSyncs();
    }, intervalMs);
    void this.pollPendingSyncs();
  }

  async stop() {
    if (!this.intervalId) {
      await this.currentPollPromise;
      return;
    }

    clearInterval(this.intervalId);
    this.intervalId = null;
    await this.currentPollPromise;
  }

  private async pollPendingSyncs() {
    if (this.currentPollPromise) {
      await this.currentPollPromise;
      return;
    }

    this.currentPollPromise = (async () => {
      try {
        const execution = await this.executionCoordinator(
          schedulerLockKeys.paymentSync,
          (signal) => this.runPendingSyncs(signal),
        );

        if (!execution.executed) {
          logger.info('payment_sync_scheduler_skipped_lock_not_acquired');
        }
      } catch (error) {
        logger.error('payment_sync_scheduler_poll_failed', { error });
      } finally {
        this.currentPollPromise = null;
      }
    })();

    await this.currentPollPromise;
  }

  async runPendingSyncs(signal?: AbortSignal) {
    const days = resolvePositiveSchedulerSetting(process.env.AD_PULSE_PAYMENT_RECENT_SYNC_DAYS, WAYFORPAY_RECENT_SYNC_DAYS);
    const concurrency = resolvePositiveSchedulerSetting(process.env.AD_PULSE_PAYMENT_SYNC_CONCURRENCY, 4);
    const startedAt = Date.now();
    const syncedIntegrationIds: string[] = [];
    let failedCount = 0;

    for (const syncProvider of this.paymentSyncProviders) {
      signal?.throwIfAborted();

      const integrations = await prisma.paymentIntegration.findMany({
        where: {
          provider: syncProvider.provider,
          status: 'CONNECTED',
        },
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          metadata: true,
        },
      });
      signal?.throwIfAborted();

      // Integrations of one provider run side by side. The writes of one workspace still wait for its row lock.
      const synced = await mapWithConcurrency(integrations.filter((integration) => !isSyntheticConnection(integration)), concurrency, async (integration) => {
        try {
          const scope = {
            userId: integration.userId,
            workspaceId: integration.workspaceId,
          };
          const hasAccess = await hasActiveWorkspaceSubscription(
            { id: integration.workspaceId, ownerUserId: integration.userId },
            { ...workspaceSubscriptionMaintenanceOptions, purpose: 'import', provider: syncProvider.label },
          );
          signal?.throwIfAborted();

          if (!hasAccess) {
            logger.info('payment_sync_scheduler_skipped_inactive_subscription', {
              paymentIntegrationId: integration.id,
              provider: syncProvider.label,
              userId: integration.userId,
              workspaceId: integration.workspaceId,
            });
            return null;
          }

          await withProviderSignal(signal, () => withProviderWorkspace(scope.workspaceId, () => syncProvider.syncRecent(scope, days)));
          signal?.throwIfAborted();
          return integration.id;
        } catch (error) {
          if (signal?.aborted) {
            throw error;
          }
          failedCount += 1;

          logger.error('payment_sync_scheduler_provider_sync_failed', {
            paymentIntegrationId: integration.id,
            provider: syncProvider.label,
            userId: integration.userId,
            workspaceId: integration.workspaceId,
            stage: 'payment_sync',
            outcome: 'failed',
            error,
          });
          return null;
        }
      }, signal);
      syncedIntegrationIds.push(...synced.filter((id) => id !== null));
    }

    logger.info('payment_sync_scheduler_completed', {
      syncedIntegrationIds,
      stage: 'payment_sync',
      outcome: failedCount ? 'incomplete' : 'complete',
      completeCount: syncedIntegrationIds.length,
      failedCount,
      durationMs: Date.now() - startedAt,
    });

    return syncedIntegrationIds;
  }
}

export const paymentSyncSchedulerService = new PaymentSyncSchedulerService();
