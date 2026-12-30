import { withProviderSignal } from './providerRequests';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import prisma from './database';
import type { Prisma } from '../generated/prisma/client';
import { logger } from './logger';

const DEFAULT_SCHEDULER_LOCK_LEASE_MS = 30 * 60 * 1000;
const DEFAULT_SCHEDULER_LOCK_HEARTBEAT_MS = 60 * 1000;

export const schedulerLockKeys = {
  reports: 1,
  socialAudienceSync: 2,
  telegramTrackingSnapshots: 3,
  paymentSync: 4,
  attribution: 5,
  historySync: 7,
  organicSocialSync: 8,
  dataLifecycle: 9,
} as const;

type SchedulerLockClient = {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
};

export type SchedulerExecutionResult<T> = {
  executed: boolean;
  result: T | null;
};

export type SchedulerExecutionCoordinator = <T>(
  lockKey: number,
  task: (signal: AbortSignal) => Promise<T>,
) => Promise<SchedulerExecutionResult<T>>;

export class SchedulerLockLostError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'SchedulerLockLostError';
  }
}

type SchedulerLease = { lockName: string; ownerId: string; signal: AbortSignal };
const leaseScope = new AsyncLocalStorage<SchedulerLease>();

export function getSchedulerLeaseOwnerId(lockKey: number | string) {
  const lease = leaseScope.getStore();
  return lease?.lockName === buildSchedulerLockName(lockKey) ? lease.ownerId : undefined;
}

/** A client that can open a transaction, or a transaction that is already open. */
type LeaseWriteClient = Prisma.TransactionClient | typeof prisma;

async function requireCurrentLease(tx: Prisma.TransactionClient, lease: SchedulerLease) {
  lease.signal.throwIfAborted();
  // The shared row lock makes a takeover wait until this transaction ends, so ownership holds at commit.
  const held = await tx.$queryRaw<Array<{ name: string }>>`
    SELECT "name" FROM "AdPulseSchedulerLock"
    WHERE "name" = ${lease.lockName} AND "ownerId" = ${lease.ownerId} AND "expiresAt" > ${new Date()}
    FOR SHARE
  `;
  if (held.length !== 1) throw new SchedulerLockLostError(`Scheduler lock is no longer held for ${lease.lockName}`);
  lease.signal.throwIfAborted();
}

/**
 * Commits a scheduled job's result only while the job still owns its lease. The abort signal alone cannot
 * promise this: a paused process resumes before its timers run. Outside a lease the write runs as it is.
 */
export async function commitWithLease<T>(client: LeaseWriteClient, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const lease = leaseScope.getStore();
  if (!lease) return write(client);
  if (!('$transaction' in client)) {
    await requireCurrentLease(client, lease);
    return write(client);
  }
  lease.signal.throwIfAborted();
  return client.$transaction(async (tx) => {
    await requireCurrentLease(tx, lease);
    return write(tx);
  }, { timeout: 30_000 });
}

export function resolvePositiveSchedulerSetting(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveSchedulerLockTimeoutMs() {
  return resolvePositiveSchedulerSetting(
    process.env.AD_PULSE_SCHEDULER_LOCK_LEASE_MS ?? process.env.AD_PULSE_SCHEDULER_LOCK_TIMEOUT_MS,
    DEFAULT_SCHEDULER_LOCK_LEASE_MS,
  );
}

function resolveSchedulerLockHeartbeatMs(leaseMs: number) {
  const configured = resolvePositiveSchedulerSetting(
    process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS,
    DEFAULT_SCHEDULER_LOCK_HEARTBEAT_MS,
  );

  return Math.max(1000, Math.min(configured, Math.floor(leaseMs / 2)));
}

function buildSchedulerLockName(lockKey: number | string) {
  return `ad-pulse:${lockKey}`;
}

function buildSchedulerLockOwnerId() {
  return `${hostname()}:${process.pid}:${randomUUID()}`;
}

async function acquireSchedulerLock(lockClient: SchedulerLockClient, lockName: string, ownerId: string, leaseMs: number) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + leaseMs);
  const [row] = await lockClient.$queryRaw<Array<{ acquired: number | bigint }>>`
    WITH upsert AS (
      INSERT INTO "AdPulseSchedulerLock" ("name", "ownerId", "expiresAt", "acquiredAt", "updatedAt")
      VALUES (${lockName}, ${ownerId}, ${expiresAt}, ${now}, ${now})
      ON CONFLICT ("name") DO UPDATE
      SET
        "ownerId" = EXCLUDED."ownerId",
        "expiresAt" = EXCLUDED."expiresAt",
        "acquiredAt" = EXCLUDED."acquiredAt",
        "updatedAt" = EXCLUDED."updatedAt"
      WHERE "AdPulseSchedulerLock"."expiresAt" <= ${now}
      RETURNING 1
    )
    SELECT COUNT(*)::int AS "acquired" FROM upsert
  `;

  return Number(row?.acquired ?? 0) === 1 ? expiresAt.getTime() : null;
}

async function extendSchedulerLock(lockClient: SchedulerLockClient, lockName: string, ownerId: string, leaseMs: number) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + leaseMs);
  const updatedRows = await lockClient.$executeRaw`
    UPDATE "AdPulseSchedulerLock"
    SET "expiresAt" = ${expiresAt}, "updatedAt" = ${now}
    WHERE "name" = ${lockName} AND "ownerId" = ${ownerId} AND "expiresAt" > ${now}
  `;

  return updatedRows === 1 ? expiresAt.getTime() : null;
}

async function releaseSchedulerLock(lockClient: SchedulerLockClient, lockName: string, ownerId: string) {
  await lockClient.$executeRaw`
    DELETE FROM "AdPulseSchedulerLock"
    WHERE "name" = ${lockName} AND "ownerId" = ${ownerId}
  `;
}

function toSchedulerLockLostError(lockName: string, error: unknown) {
  if (error instanceof SchedulerLockLostError) {
    return error;
  }

  return new SchedulerLockLostError(`Scheduler lock heartbeat failed for ${lockName}`, error);
}

function startSchedulerLockHeartbeat(
  lockClient: SchedulerLockClient,
  lockName: string,
  ownerId: string,
  leaseMs: number,
  initialExpiresAt: number,
  abortController: AbortController,
) {
  let isStopped = false;
  let isRenewing = false;
  let expiresAt = initialExpiresAt;
  let expiryTimer: ReturnType<typeof setTimeout>;
  let rejectHeartbeat!: (error: SchedulerLockLostError) => void;
  const heartbeatFailure = new Promise<never>((_resolve, reject) => {
    rejectHeartbeat = reject;
  });

  const failHeartbeat = (error: unknown) => {
    if (isStopped) {
      return;
    }

    isStopped = true;
    const lockError = toSchedulerLockLostError(lockName, error);
    abortController.abort(lockError);
    logger.warn('scheduler_lock_heartbeat_failed', {
      lockName,
      ownerId,
      error: lockError,
      cause: error,
    });
    clearInterval(intervalId);
    clearTimeout(expiryTimer);
    rejectHeartbeat(lockError);
  };

  const expiredError = () => new SchedulerLockLostError(`Scheduler lock lease expired for ${lockName}`);
  const armExpiryTimer = () => {
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => failHeartbeat(expiredError()), Math.max(0, expiresAt - Date.now()));
    expiryTimer.unref?.();
  };
  const intervalId = setInterval(() => {
    if (isStopped || isRenewing) return;
    if (Date.now() >= expiresAt) {
      failHeartbeat(expiredError());
      return;
    }

    isRenewing = true;
    void extendSchedulerLock(lockClient, lockName, ownerId, leaseMs).then((extendedUntil) => {
      if (isStopped) return;
      if (!extendedUntil) {
        failHeartbeat(new SchedulerLockLostError(`Scheduler lock lease was lost for ${lockName}`));
      } else if (Date.now() >= expiresAt) {
        failHeartbeat(expiredError());
      } else {
        expiresAt = extendedUntil;
        armExpiryTimer();
      }
    }).catch(failHeartbeat).finally(() => { isRenewing = false; });
  }, resolveSchedulerLockHeartbeatMs(leaseMs));

  intervalId.unref?.();
  armExpiryTimer();

  return {
    failure: heartbeatFailure,
    stop: () => {
      isStopped = true;
      clearInterval(intervalId);
      clearTimeout(expiryTimer);
    },
  };
}

export async function runWithSchedulerLock<T>(
  lockKey: number | string,
  task: (signal: AbortSignal) => Promise<T>,
  lockClient: SchedulerLockClient = prisma,
  /** How long a crashed process keeps others out. A running one renews its lease, however short it is. */
  leaseMs = resolveSchedulerLockTimeoutMs(),
): Promise<SchedulerExecutionResult<T>> {
  const lockName = buildSchedulerLockName(lockKey);
  const ownerId = buildSchedulerLockOwnerId();
  const expiresAt = await acquireSchedulerLock(lockClient, lockName, ownerId, leaseMs);

  if (expiresAt === null) {
    return {
      executed: false,
      result: null,
    };
  }

  const abortController = new AbortController();
  const heartbeat = startSchedulerLockHeartbeat(lockClient, lockName, ownerId, leaseMs, expiresAt, abortController);
  let shouldReleaseLock = true;

  try {
    if (Date.now() >= expiresAt) throw new SchedulerLockLostError(`Scheduler lock lease expired for ${lockName}`);
    return {
      executed: true,
      result: await Promise.race([
        leaseScope.run({ lockName, ownerId, signal: abortController.signal }, () =>
          withProviderSignal(abortController.signal, () => task(abortController.signal))),
        heartbeat.failure,
      ]),
    };
  } catch (error) {
    if (abortController.signal.aborted && error === abortController.signal.reason) {
      shouldReleaseLock = false;
    }

    throw error;
  } finally {
    heartbeat.stop();

    if (shouldReleaseLock) {
      try {
        await releaseSchedulerLock(lockClient, lockName, ownerId);
      } catch (error) {
        logger.warn('scheduler_lock_release_failed', {
          lockName,
          ownerId,
          error,
        });
      }
    }
  }
}
