import { PrismaPg } from '@prisma/adapter-pg';
import prisma from '../../lib/database';
import { PrismaClient } from '../../generated/prisma/client';
import { runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys } from '../../lib/schedulerLock';

describe('scheduler leases across PostgreSQL clients', () => {
  it('holds a lease of the length the caller asks for, renews it, and frees it at the end', async () => {
    const where = { name: 'ad-pulse:short-lease' };
    const { executed } = await runWithSchedulerLock('short-lease', async () => {
      const lease = await prisma.adPulseSchedulerLock.findUniqueOrThrow({ where });
      expect(lease.expiresAt.getTime() - lease.acquiredAt.getTime()).toBe(2000);
      await new Promise((resolve) => { setTimeout(resolve, 2500); });
      expect((await prisma.adPulseSchedulerLock.findUniqueOrThrow({ where })).expiresAt.getTime()).toBeGreaterThan(Date.now());
    }, prisma, 2000);
    expect(executed).toBe(true);
    expect(await prisma.adPulseSchedulerLock.findUnique({ where })).toBeNull();
  });

  it('excludes a second worker, hands off an expired lease, and cancels the stale worker', async () => {
    const peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
    const previousHeartbeat = process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS;
    process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS = '1000';
    const lockKey = schedulerLockKeys.reports;
    const where = { name: `ad-pulse:${lockKey}` };
    const firstStarted = Promise.withResolvers<AbortSignal>();
    const finishFirst = Promise.withResolvers<void>();
    const peerStarted = Promise.withResolvers<void>();
    const finishPeer = Promise.withResolvers<void>();

    const first = runWithSchedulerLock(lockKey, async (signal) => {
      firstStarted.resolve(signal);
      await finishFirst.promise;
      signal.throwIfAborted();
    });
    const firstOutcome = first.catch((error: unknown) => error);
    let takeover: Promise<unknown> | undefined;
    try {
      const firstSignal = await Promise.race([firstStarted.promise, firstOutcome.then(() => {
        throw new Error('First worker failed to acquire the lease');
      })]);
      const firstLease = await prisma.adPulseSchedulerLock.findUniqueOrThrow({ where });
      const blocked = jest.fn();
      await expect(runWithSchedulerLock(lockKey, blocked, peer)).resolves.toEqual({ executed: false, result: null });
      expect(blocked).not.toHaveBeenCalled();

      await peer.adPulseSchedulerLock.update({ where, data: { expiresAt: new Date(0) } });
      takeover = runWithSchedulerLock(lockKey, async () => {
        peerStarted.resolve();
        await finishPeer.promise;
        return 'peer result';
      }, peer);
      await Promise.race([peerStarted.promise, takeover.then(() => {
        throw new Error('Second worker failed to take over the expired lease');
      })]);

      const peerLease = await peer.adPulseSchedulerLock.findUniqueOrThrow({ where });
      expect(peerLease.ownerId).not.toBe(firstLease.ownerId);
      expect(await firstOutcome).toBeInstanceOf(SchedulerLockLostError);
      expect(firstSignal.aborted).toBe(true);
      expect(await peer.adPulseSchedulerLock.findUniqueOrThrow({ where })).toMatchObject({ ownerId: peerLease.ownerId });

      finishPeer.resolve();
      await expect(takeover).resolves.toEqual({ executed: true, result: 'peer result' });
      expect(await peer.adPulseSchedulerLock.findUnique({ where })).toBeNull();
    } finally {
      finishFirst.resolve();
      finishPeer.resolve();
      await Promise.allSettled([first, takeover]);
      await peer.$disconnect();
      if (previousHeartbeat === undefined) delete process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS;
      else process.env.AD_PULSE_SCHEDULER_LOCK_HEARTBEAT_MS = previousHeartbeat;
    }
  });
});
