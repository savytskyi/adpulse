import type { AdPulseCollectionState } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import type { OperationalErrorCode } from '../../../lib/operationalError';
import { commitWithLease } from '../../../lib/schedulerLock';
import { normalizeDailyHistoryDate } from './dailyHistoryService';

export const collectionStages = ['ads', 'audience', 'payments'] as const;
export type CollectionStage = typeof collectionStages[number];

/** What a job collected. A target without access, or one that needs its owner to act, is not pending. */
export type CollectionRunOptions = {
  /** Collect only these targets. */
  onlyIds?: readonly string[];
  onIncomplete?: (targetId: string, error?: unknown) => void;
};

const FIRST_RETRY_MS = 15 * 60_000;
const MAX_RETRY_MS = 4 * 60 * 60_000;

/** 15 minutes, doubled each time up to 4 hours. */
export function collectionRetryDelayMs(attempts: number) {
  return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1));
}

/** A RUNNING row is due too: the caller holds the lease, so whoever wrote it has stopped without finishing. */
export function isCollectionDue(state: Pick<AdPulseCollectionState, 'status' | 'attempts' | 'nextAttemptAt'> | undefined, now: Date, maxAttempts: number) {
  if (!state) return true;
  if (state.status === 'COMPLETE' || state.attempts >= maxAttempts) return false;
  return state.status === 'RUNNING' || (state.nextAttemptAt !== null && state.nextAttemptAt <= now);
}

export type CollectionOutcome = {
  status: 'COMPLETE' | 'INCOMPLETE';
  completeCount: number;
  pendingTargetIds: string[];
  lastErrorCode: OperationalErrorCode | null;
  nextAttemptAt: Date | null;
  finishedAt: Date;
};

/** Daily collection progress in PostgreSQL, shared by every replica and kept across restarts. */
export class CollectionStateStore {
  constructor(private readonly db: typeof prisma = prisma) {}

  async load(scheduledFor: string) {
    const rows = await this.db.adPulseCollectionState.findMany({ where: { scheduledFor: normalizeDailyHistoryDate(scheduledFor) } });
    return new Map(rows.map((row) => [row.stage, row]));
  }

  /** Counts the attempt before any work, so a crash uses it up instead of repeating for ever. */
  async begin(stage: CollectionStage, scheduledFor: string, startedAt: Date) {
    const key = { stage, scheduledFor: normalizeDailyHistoryDate(scheduledFor) };
    return commitWithLease(this.db, (tx) => tx.adPulseCollectionState.upsert({
      where: { stage_scheduledFor: key },
      create: { ...key, status: 'RUNNING', attempts: 1, startedAt },
      update: { status: 'RUNNING', attempts: { increment: 1 }, startedAt, nextAttemptAt: null },
    }));
  }

  async finish(stage: CollectionStage, scheduledFor: string, outcome: CollectionOutcome) {
    await commitWithLease(this.db, (tx) => tx.adPulseCollectionState.update({
      where: { stage_scheduledFor: { stage, scheduledFor: normalizeDailyHistoryDate(scheduledFor) } },
      data: { ...outcome, completedAt: outcome.status === 'COMPLETE' ? outcome.finishedAt : null },
    }));
  }

  /** When each stage was last complete. */
  async lastCompletedAt() {
    const rows = await this.db.adPulseCollectionState.groupBy({ by: ['stage'], _max: { completedAt: true } });
    return new Map(rows.map((row) => [row.stage, row._max.completedAt]));
  }
}
