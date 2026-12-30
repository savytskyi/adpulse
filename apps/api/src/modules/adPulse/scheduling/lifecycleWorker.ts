import type { AdPulseDeletionRecord } from '../../../generated/prisma/client';
import { isRetentionEnforced } from '../../../config/deployment';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { classifyOperationalError } from '../../../lib/operationalError';
import { resolvePositiveSchedulerSetting, runWithSchedulerLock, schedulerLockKeys } from '../../../lib/schedulerLock';
import { processExpiredProviderData, purgeProviderData, purgeWorkspace } from '../lifecycle/dataPurge';
import { findDueDeletions, unfinishedAccountDeletion } from '../lifecycle/deletionLedger';
import { findProviderPolicy } from '../lifecycle/retentionPolicies';
import { closeRecordedSubject } from '../workspaceDeletion/workspaceDeletion';

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
const EXPIRY_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Returns null while something else has to finish first. */
async function execute(record: AdPulseDeletionRecord, signal: AbortSignal): Promise<{ deleted: number; canceled?: boolean } | null> {
  if (record.kind === 'PROVIDER') {
    const policy = findProviderPolicy(record.provider);
    if (!policy) throw new Error('Unknown provider in the deletion ledger');
    const { outcome, deleted } = await purgeProviderData(record.subjectId, policy, signal);
    return { deleted, canceled: outcome === 'reconnected' };
  }
  if (record.kind === 'WORKSPACE') {
    // A restored backup can hold the workspace in its old, open state.
    await closeRecordedSubject('WORKSPACE', record.subjectId, 'restored_backup');
    return { deleted: await purgeWorkspace(record.subjectId, signal) };
  }
  const open = await prisma.user.count({ where: { id: record.subjectId, OR: [{ isDeleted: false }, ...unfinishedAccountDeletion] } });
  if (open) await closeRecordedSubject('ACCOUNT', record.subjectId, 'restored_backup');
  return await prisma.workspace.count({ where: { ownerUserId: record.subjectId } }) ? null : { deleted: 0 };
}

export class LifecycleWorker {
  private intervalId: NodeJS.Timeout | null = null;
  private currentPoll: Promise<void> | null = null;
  private lastExpiryCheck = 0;

  start() {
    if (process.env.ADPULSE_LIFECYCLE_ENABLED === 'false' || this.intervalId) return;
    this.intervalId = setInterval(() => { void this.poll(); },
      resolvePositiveSchedulerSetting(process.env.ADPULSE_LIFECYCLE_INTERVAL_MS, DEFAULT_INTERVAL_MS));
    void this.poll();
  }

  async stop() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = null;
    await this.currentPoll;
  }

  /** Also called right after a deletion, so that the data does not wait for the next interval. */
  async poll() {
    this.currentPoll ??= runWithSchedulerLock(schedulerLockKeys.dataLifecycle, (signal) => this.runDue(signal))
      .then(() => undefined, (error) => { logger.error('data_lifecycle_poll_failed', { error }); })
      .finally(() => { this.currentPoll = null; });
    await this.currentPoll;
  }

  async runDue(signal: AbortSignal, now = new Date()) {
    let completed = 0;
    let failed = 0;
    // Accounts come last, because they wait for their workspaces.
    const due = (await findDueDeletions(now)).sort((left, right) => Number(left.kind === 'ACCOUNT') - Number(right.kind === 'ACCOUNT'));
    for (const record of due) {
      signal.throwIfAborted();
      const where = { id: record.id, completedAt: null };
      try {
        const result = await execute(record, signal);
        if (!result) continue;
        await prisma.adPulseDeletionRecord.updateMany({
          where,
          data: {
            ...(result.canceled ? { canceledAt: new Date() } : { completedAt: new Date() }),
            deletedRows: { increment: result.deleted }, attempts: { increment: 1 }, lastErrorCode: null,
          },
        });
        completed += 1;
      } catch (error) {
        if (signal.aborted) throw error;
        failed += 1;
        logger.error('data_lifecycle_deletion_failed', { error });
        await prisma.adPulseDeletionRecord.updateMany({
          where, data: { attempts: { increment: 1 }, lastErrorCode: classifyOperationalError(error) },
        });
      }
    }
    const overdueCount = await prisma.adPulseDeletionRecord.count({ where: { completedAt: null, canceledAt: null, dueAt: { lt: now } } });
    if (overdueCount) logger.warn('data_lifecycle_deletion_overdue', { overdueCount });
    if (completed || failed) logger.info('data_lifecycle_deletions_processed', { processedCount: completed, failedCount: failed });

    if (now.getTime() - this.lastExpiryCheck >= EXPIRY_INTERVAL_MS) {
      const enforce = isRetentionEnforced();
      for (const { provider, rows } of await processExpiredProviderData(enforce ? 'delete' : 'count', now, signal)) {
        // Without enforcement this line is the only effect. It tells the operator what waits for a decision.
        logger.warn(enforce ? 'provider_data_expired_deleted' : 'provider_data_expired_pending', { provider, rowCount: rows, dryRun: !enforce });
      }
      this.lastExpiryCheck = now.getTime();
    }
    return { completed, failed };
  }
}

export const lifecycleWorker = new LifecycleWorker();
