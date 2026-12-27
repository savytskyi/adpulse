import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { commitWithLease, getSchedulerLeaseOwnerId, schedulerLockKeys } from '../../../lib/schedulerLock';
import { ConflictError } from '../../../middleware/errorHandler';
import { toUtcDate } from '../reportContract/reportRanges';
import { completeDailySnapshotWhere } from '../reportData/reportRunKinds';
import { tenantWhere, type AdPulseWorkspaceScope } from '../workspace/workspaceTenant';
import { workspaceTransaction } from '../workspace/workspaceTransaction';

export async function recoverInterruptedReportRuns(now: Date) {
  const ownerId = getSchedulerLeaseOwnerId(schedulerLockKeys.reports);
  if (!ownerId) return;

  const recovered = await commitWithLease(prisma, (tx) => tx.reportRun.updateMany({
    where: {
      status: 'RUNNING',
      OR: [
        { schedulerLeaseOwnerId: { not: ownerId } },
        // Scheduled delivery was already exclusive to the reporting lease before ownership was recorded.
        { schedulerLeaseOwnerId: null, kind: 'SCHEDULED_DELIVERY' },
      ],
    },
    data: { status: 'INTERRUPTED', completedAt: now },
  }));
  if (recovered.count) logger.warn('scheduled_report_runs_interrupted', { interruptedRunCount: recovered.count });
}

function findCurrentSnapshot(db: Prisma.TransactionClient, scope: AdPulseWorkspaceScope, date: string) {
  return db.reportRun.findFirst({
    where: { ...tenantWhere(scope), ...completeDailySnapshotWhere, periodStart: toUtcDate(date) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true, createdAt: true, message: true, accountScopeKeys: true,
      figuresRevision: true, inputRevision: true, sourceCheckedAt: true, refreshFailedAt: true,
      usesProvisionalRates: true,
    },
  });
}

export async function readSnapshotBase(scope: AdPulseWorkspaceScope, date: string) {
  return { scope, date, run: await findCurrentSnapshot(prisma, scope, date) };
}

export type SnapshotBase = Awaited<ReturnType<typeof readSnapshotBase>>;

export function commitReportWrite<T>(
  signal: AbortSignal | undefined,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  snapshot?: SnapshotBase,
): Promise<T> {
  if (!snapshot) return commitWithLease(prisma, (tx) => {
    signal?.throwIfAborted();
    return write(tx);
  });

  // Serialize publication and refreshes for this workspace, including when there was no current run at read time.
  return workspaceTransaction(snapshot.scope.workspaceId, (tx) => commitWithLease(tx, async (db) => {
    signal?.throwIfAborted();
    const expected = snapshot.run;
    const current = await findCurrentSnapshot(db, snapshot.scope, snapshot.date);
    // Detail-row backfills can update the same run without changing its published figures or refresh state.
    if (expected?.id !== current?.id
      || expected?.usesProvisionalRates !== current?.usesProvisionalRates
      || expected?.figuresRevision !== current?.figuresRevision || expected?.inputRevision !== current?.inputRevision
      || expected?.sourceCheckedAt?.getTime() !== current?.sourceCheckedAt?.getTime()
      || expected?.refreshFailedAt?.getTime() !== current?.refreshFailedAt?.getTime()) {
      throw new ConflictError('The current daily snapshot changed during this read', 'REPORT_SNAPSHOT_CHANGED');
    }
    signal?.throwIfAborted();
    return write(db);
  }));
}
