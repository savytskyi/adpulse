import { randomUUID } from 'node:crypto';
import prisma from './database';
import { logger } from './logger';

/**
 * Provider permits and pauses that all API replicas share, in PostgreSQL. The queue in providerThrottle.ts
 * stays in front of it, so one process never has more claims open than its own limit.
 */
type Claim = { bucket: string; workspaceId: string; bucketLimit: number; workspaceLimit: number; ttlMs: number; pauseKeys: string[] };
export type SharedPermit = { release: () => Promise<void> } | { pausedMs: number };

const minPollMs = 40;
const maxPollMs = 400;
const claimQueues = new Map<string, Promise<unknown>>();

/** One process needs no shared limits, and unit tests have no database. */
export function areProviderLimitsShared(env: NodeJS.ProcessEnv = process.env) {
  if (env.ADPULSE_PROVIDER_SHARED_LIMITS) return env.ADPULSE_PROVIDER_SHARED_LIMITS === 'true';
  return env.NODE_ENV === 'production';
}

async function tryClaim(claim: Claim) {
  const id = randomUUID();
  const { bucket, workspaceId, bucketLimit, workspaceLimit, ttlMs, pauseKeys } = claim;
  // The lock makes counting and inserting one step for all replicas. The second statement starts after the lock
  // is held, so it sees every permit committed before. All times come from the database clock.
  const [, , [row]] = await prisma.$transaction([
    prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`adpulse.provider:${bucket}`}, 0))`,
    prisma.$executeRaw`DELETE FROM "AdPulseProviderPermit" WHERE "bucket" = ${bucket} AND "expiresAt" <= timezone('UTC', clock_timestamp())`,
    prisma.$queryRaw<Array<{ granted: boolean; pausedMs: number }>>`
      WITH pause AS (
        SELECT COALESCE(MAX(EXTRACT(EPOCH FROM "until" - timezone('UTC', clock_timestamp())) * 1000), 0)::float8 AS ms
        FROM "AdPulseProviderCooldown" WHERE "key" = ANY(${pauseKeys})
      ), running AS (
        SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE "workspaceId" = ${workspaceId}) AS own
        FROM "AdPulseProviderPermit" WHERE "bucket" = ${bucket}
      ), claimed AS (
        INSERT INTO "AdPulseProviderPermit" ("id", "bucket", "workspaceId", "expiresAt")
        SELECT ${id}, ${bucket}, ${workspaceId}, timezone('UTC', clock_timestamp()) + ${ttlMs}::float8 * INTERVAL '1 millisecond'
        FROM pause, running
        WHERE pause.ms <= 0 AND running.total < ${bucketLimit} AND running.own < ${workspaceLimit}
        RETURNING 1
      )
      SELECT EXISTS (SELECT 1 FROM claimed) AS granted, GREATEST(pause.ms, 0) AS "pausedMs" FROM pause`,
  ]);
  return { id, granted: row!.granted, pausedMs: row!.pausedMs };
}

/** Claims of one process for one bucket run one after another, so they never fill the connection pool. */
function inTurn<T>(bucket: string, task: () => Promise<T>): Promise<T> {
  const run = (claimQueues.get(bucket) ?? Promise.resolve()).then(task, task);
  const settled = run.then(() => undefined, () => undefined).then(() => {
    if (claimQueues.get(bucket) === settled) claimQueues.delete(bucket);
  });
  claimQueues.set(bucket, settled);
  return run;
}

function pause(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); if (signal.aborted) reject(signal.reason); else resolve(); };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/**
 * Waits for a free place among all replicas, or reports a pause that the provider asked for. A process that
 * dies leaves its permits behind, and they end by themselves.
 */
export async function claimSharedPermit(claim: Claim, signal: AbortSignal): Promise<SharedPermit> {
  for (let attempt = 0; ; attempt += 1) {
    signal.throwIfAborted();
    let result: Awaited<ReturnType<typeof tryClaim>>;
    try {
      result = await inTurn(claim.bucket, () => tryClaim(claim));
    } catch (error) {
      // The limits of this process still hold. A provider call is not lost because of the coordination.
      logger.warn('provider_shared_limit_unavailable', { error });
      return { release: async () => undefined };
    }
    if (result.granted) {
      const release = async () => {
        try {
          await prisma.$executeRaw`DELETE FROM "AdPulseProviderPermit" WHERE "id" = ${result.id}`;
        } catch (error) {
          logger.warn('provider_permit_release_failed', { error });
        }
      };
      if (signal.aborted) {
        await release();
        signal.throwIfAborted();
      }
      return { release };
    }
    if (result.pausedMs > 0) return { pausedMs: result.pausedMs };
    // The random part keeps replicas from asking at the same moment.
    await pause(Math.min(maxPollMs, minPollMs * 2 ** Math.min(attempt, 4)) * (0.5 + Math.random()), signal);
  }
}

export async function shareProviderPause(key: string, milliseconds: number) {
  try {
    await prisma.$executeRaw`DELETE FROM "AdPulseProviderCooldown" WHERE "until" <= timezone('UTC', clock_timestamp())`;
    await prisma.$executeRaw`
      INSERT INTO "AdPulseProviderCooldown" ("key", "until")
      VALUES (${key}, timezone('UTC', clock_timestamp()) + ${milliseconds}::float8 * INTERVAL '1 millisecond')
      ON CONFLICT ("key") DO UPDATE SET "until" = GREATEST("AdPulseProviderCooldown"."until", EXCLUDED."until")`;
  } catch (error) {
    logger.warn('provider_pause_share_failed', { error });
  }
}
