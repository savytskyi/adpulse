import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { logger } from '../lib/logger';
import { PurchaseAttributionBackfillService } from '../modules/adPulse/attribution/purchaseAttributionBackfillService';

// A session lock works before the first migration creates any application tables.
// Use a direct PostgreSQL connection so the same session owns the lock throughout.
export async function runReleaseMaintenance(options: {
  releaseKey: string;
  databaseUrl: string;
  migrate: (signal: AbortSignal) => Promise<void>;
  skipBackfill?: boolean;
  limit?: number;
}) {
  const client = new Client({ connectionString: options.databaseUrl, keepAlive: true, connectionTimeoutMillis: 10_000 });
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: options.databaseUrl }) });
  const lease = new AbortController();
  client.on('error', (error) => lease.abort(error));

  try {
    await client.connect();
    await client.query("SELECT pg_advisory_lock(hashtextextended('adpulse:release-maintenance', 0))");
    lease.signal.throwIfAborted();

    // On a fresh database the release marker cannot be queried until migrations run.
    const exists = await db.$queryRaw<Array<{ exists: boolean }>>`
      SELECT to_regclass(format('%I.%I', current_schema(), 'ReleaseMaintenance')) IS NOT NULL AS "exists"
    `;
    const where = { releaseKey: options.releaseKey };
    const previous = exists[0]?.exists ? await db.releaseMaintenance.findUnique({ where }) : null;
    if (previous?.completedAt) return { alreadyCompleted: true, remainingPurchases: 0 };

    if (!previous) {
      await options.migrate(lease.signal);
      lease.signal.throwIfAborted();
      await db.releaseMaintenance.create({ data: where });
    }
    const backfill = new PurchaseAttributionBackfillService(db);
    if (options.skipBackfill) {
      const remainingPurchases = await backfill.countRemaining();
      logger.warn('release_attribution_credit_backfill_skipped', { releaseKey: options.releaseKey, remainingPurchases });
      if (remainingPurchases > 0) {
        await db.releaseMaintenance.update({ where, data: { remainingPurchases } });
        return { alreadyCompleted: false, remainingPurchases };
      }
    } else {
      try {
        const summary = await backfill.backfillPurchaseAttributionCredits({ limit: options.limit, signal: lease.signal });
        logger.info('release_attribution_credit_backfill_finished', { releaseKey: options.releaseKey, ...summary });
        if (summary.remainingPurchases > 0) throw new Error('Historical attribution credits remain incomplete');
      } catch (error) {
        const remainingPurchases = await backfill.countRemaining().catch(() => null);
        if (!lease.signal.aborted) {
          await db.releaseMaintenance.update({ where, data: { remainingPurchases } }).catch(() => undefined);
        }
        logger.error('release_attribution_credit_backfill_incomplete', { releaseKey: options.releaseKey, remainingPurchases, error });
        throw error;
      }
    }

    lease.signal.throwIfAborted();
    await db.releaseMaintenance.update({ where, data: { completedAt: new Date(), remainingPurchases: 0 } });
    return { alreadyCompleted: false, remainingPurchases: 0 };
  } finally {
    await Promise.all([db.$disconnect(), client.end()]);
  }
}
