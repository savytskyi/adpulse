import { Prisma, type AdPlatform, type AdPulseDailyCoverageStatus } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { retryDatabaseConflicts } from '../../../lib/databaseConflict';
import { logger } from '../../../lib/logger';
import { canonicalReportingTimezone, shiftDateString, zonedDateString } from '../reportContract/reportCalendar';
import { recordProviderSyncCompletion } from '../workspace/providerSyncCompletion';
import {
  DailyHistoryService,
  normalizeDailyHistoryDate,
  toDailyHistoryDateString,
  type DailyAdConversionMetricInput,
  type DailyAdMetricInput,
} from '../history/dailyHistoryService';

const catchUpDays = 7;

export const incompleteCoverageStatuses = ['PARTIAL', 'FAILED'] satisfies AdPulseDailyCoverageStatus[];

type CoverageScope = {
  userId: string;
  workspaceId: string;
  source: string;
  connectionId: string;
  accountId: string;
  platform: AdPlatform;
  externalAccountId: string;
};

type DayResult<T> =
  | { status: 'COMPLETE' | 'EMPTY'; rows: T[] }
  | { status: 'PARTIAL' | 'FAILED' | 'UNSUPPORTED' };

export function completeDay<T>(rows: T[]): DayResult<T> {
  if (!Array.isArray(rows)) throw new Error('Provider did not return a daily row collection');
  return { status: rows.length ? 'COMPLETE' : 'EMPTY', rows };
}

export function planAdHistoryDays(input: {
  start: string;
  through: string | null;
  end: string;
  rollingDays: number;
  retries: string[];
}) {
  const rollingStart = shiftDateString(input.end, 1 - input.rollingDays);
  const overlapStart = input.start > rollingStart ? input.start : rollingStart;
  const firstUnverified = input.through ? shiftDateString(input.through, 1) : input.start;
  const dates = new Set<string>();
  for (let date = firstUnverified, count = 0; date <= input.end && count < catchUpDays; date = shiftDateString(date, 1), count++) {
    dates.add(date);
  }
  input.retries.forEach((date) => dates.add(date));
  for (let date = overlapStart; date <= input.end; date = shiftDateString(date, 1)) {
    dates.add(date);
  }
  return [...dates].sort();
}

function stateKey(scope: CoverageScope) {
  return {
    workspaceId: scope.workspaceId,
    sourceType: 'ADS' as const,
    source: scope.source,
    connectionId: scope.connectionId,
    accountId: scope.accountId,
  };
}

function metricScope(scope: CoverageScope) {
  return {
    workspaceId: scope.workspaceId,
    platform: scope.platform,
    adAccountId: scope.externalAccountId,
  };
}

const lastTurn = new WeakMap<object, Promise<unknown>>();

/**
 * PostgreSQL reports a conflict between serializable transactions of unrelated accounts when they scan the same part
 * of a table. A process therefore runs these short transactions one after another, while its provider requests stay
 * concurrent. The retry is for conflicts with other replicas, and takes a new turn each time.
 */
function runInTurn<T>(db: typeof prisma, transaction: () => Promise<T>, signal?: AbortSignal) {
  return retryDatabaseConflicts(() => {
    const turn = (lastTurn.get(db) ?? Promise.resolve()).then(() => {
      signal?.throwIfAborted();
      return transaction();
    });
    lastTurn.set(db, turn.catch(() => undefined));
    return turn;
  }, signal);
}

export class AdHistoryCoverage {
  constructor(private readonly db: typeof prisma = prisma) {}

  async daysToSync(scope: CoverageScope, options: {
    initialDays: number;
    rollingDays: number;
    includeToday: boolean;
    timezone: string | null;
    now?: Date;
  }, signal?: AbortSignal) {
    const today = zonedDateString(options.now || new Date(), canonicalReportingTimezone(options.timezone) || 'UTC');
    const end = options.includeToday ? today : shiftDateString(today, -1);
    const key = stateKey(scope);
    const where = { workspaceId_sourceType_source_connectionId_accountId: key };
    const state = await runInTurn(this.db, () => this.db.$transaction(async (tx) => {
      const existing = await tx.adPulseDailySyncState.findUnique({ where });
      if (existing?.verificationStartDate) return existing;

      // Legacy checkpoints may have skipped days. Establish a new baseline using the
      // oldest retained slice or checkpoint, even if it predates the initial window.
      const oldest = await tx.adPulseDailyAdMetric.aggregate({ where: metricScope(scope), _min: { date: true } });
      const oldestConversion = await tx.adPulseDailyConversionMetric.aggregate({ where: metricScope(scope), _min: { date: true } });
      const candidates = [
        shiftDateString(end, 1 - options.initialDays),
        ...[existing?.lastSyncedDate, oldest._min.date, oldestConversion._min.date]
          .flatMap((date) => date ? [toDailyHistoryDateString(date)] : []),
      ].sort();
      const verificationStartDate = normalizeDailyHistoryDate(candidates[0]!);
      signal?.throwIfAborted();
      return tx.adPulseDailySyncState.upsert({
        where,
        create: { ...key, userId: scope.userId, verificationStartDate },
        update: { verificationStartDate, lastSyncedDate: null, lastSuccessfulSyncAt: null },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), signal);
    const overlapStart = shiftDateString(end, 1 - options.rollingDays);
    const retries = await this.db.adPulseDailyAdCoverage.findMany({
      where: {
        accountId: scope.accountId,
        date: { lt: normalizeDailyHistoryDate(overlapStart) },
        OR: [
          { campaign: { in: incompleteCoverageStatuses } },
          { performance: { in: incompleteCoverageStatuses } },
          { conversion: { in: incompleteCoverageStatuses } },
        ],
      },
      orderBy: { date: 'asc' },
      take: catchUpDays,
      select: { date: true },
    });

    const verifiedThrough = state.lastSyncedDate ? toDailyHistoryDateString(state.lastSyncedDate) : null;
    const start = toDailyHistoryDateString(state.verificationStartDate!);
    const lagStart = verifiedThrough ? shiftDateString(verifiedThrough, 1) : start;
    logger.info('ad_history_coverage_planned', {
      lagDays: Math.max(0, (normalizeDailyHistoryDate(end).getTime() - normalizeDailyHistoryDate(lagStart).getTime()) / 86_400_000 + 1),
    });
    return planAdHistoryDays({
      start,
      through: verifiedThrough,
      end,
      rollingDays: options.rollingDays,
      retries: retries.map(({ date }) => toDailyHistoryDateString(date)),
    });
  }

  /** The last day of the unbroken verified run, or null before the first one. */
  async verifiedThrough(scope: CoverageScope) {
    const state = await this.db.adPulseDailySyncState.findUnique({
      where: { workspaceId_sourceType_source_connectionId_accountId: stateKey(scope) },
    });
    return state?.lastSyncedDate ? toDailyHistoryDateString(state.lastSyncedDate) : null;
  }

  private async isPeriodComplete(tx: Prisma.TransactionClient, scope: CoverageScope, through: Date) {
    const verified = await tx.adPulseDailySyncState.count({ where: { ...stateKey(scope), lastSyncedDate: { gte: through } } });
    if (!verified) return false;
    const incomplete = await tx.adPulseDailyAdCoverage.count({
      where: {
        accountId: scope.accountId,
        OR: [
          { campaign: { in: incompleteCoverageStatuses } },
          { performance: { in: incompleteCoverageStatuses } },
          { conversion: { in: incompleteCoverageStatuses } },
        ],
      },
    });
    return incomplete === 0;
  }

  async persistDay(...args: Parameters<AdHistoryCoverage['persistDayOnce']>) {
    // A retry repeats every check.
    return runInTurn(this.db, () => this.persistDayOnce(...args), args[3]);
  }

  private async persistDayOnce(scope: CoverageScope, day: string, result: {
    campaign: DayResult<DailyAdMetricInput>;
    performance: DayResult<DailyAdMetricInput>;
    conversion: DayResult<DailyAdConversionMetricInput>;
    attemptedAt: Date;
    credentialRevision?: number;
    /** The last day of the period. Its transaction also decides whether the whole period is complete now. */
    completesThrough?: string;
  }, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const date = normalizeDailyHistoryDate(day);
    const where = { ...metricScope(scope), date };
    const coverageKey = { accountId: scope.accountId, date };
    const key = stateKey(scope);
    const complete = ![result.campaign, result.performance, result.conversion]
      .some(({ status }) => status === 'PARTIAL' || status === 'FAILED');

    return this.db.$transaction(async (tx) => {
      if (result.credentialRevision !== undefined) {
        const current = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "PlatformConnection"
          WHERE id = ${scope.connectionId} AND "credentialRevision" = ${result.credentialRevision}
            AND status <> 'DISCONNECTED'
          FOR SHARE
        `;
        if (!current.length) return { upserted: 0, complete: false };
      }

      const previousAttempt = await tx.adPulseDailyAdCoverage.findUnique({
        where: { accountId_date: coverageKey },
        select: { attemptedAt: true },
      });
      if (previousAttempt && previousAttempt.attemptedAt > result.attemptedAt) return { upserted: 0, complete };

      const history = new DailyHistoryService(tx);
      let upserted = 0;
      if ('rows' in result.campaign) {
        signal?.throwIfAborted();
        await tx.adPulseDailyAdMetric.deleteMany({ where: { ...where, entityType: { in: ['ACCOUNT', 'CAMPAIGN'] } } });
        const write = await history.upsertDailyAdMetrics(result.campaign.rows, { signal });
        if (write.upserted !== result.campaign.rows.length) throw new Error('Could not persist every campaign row');
        upserted += write.upserted;
      }
      if ('rows' in result.performance) {
        signal?.throwIfAborted();
        await tx.adPulseDailyAdMetric.deleteMany({ where: { ...where, entityType: { notIn: ['ACCOUNT', 'CAMPAIGN'] } } });
        const write = await history.upsertDailyAdMetrics(result.performance.rows, { signal });
        if (write.upserted !== result.performance.rows.length) throw new Error('Could not persist every performance row');
        upserted += write.upserted;
      }
      if ('rows' in result.conversion) {
        signal?.throwIfAborted();
        await tx.adPulseDailyConversionMetric.deleteMany({ where });
        const write = await history.upsertDailyConversionMetrics(result.conversion.rows, { signal });
        if (write.upserted !== result.conversion.rows.length) throw new Error('Could not persist every conversion row');
        upserted += write.upserted;
      }

      signal?.throwIfAborted();
      const coverage = {
        attemptedAt: result.attemptedAt,
        campaign: result.campaign.status,
        performance: result.performance.status,
        conversion: result.conversion.status,
      };
      await tx.adPulseDailyAdCoverage.upsert({
        where: { accountId_date: coverageKey },
        create: { ...coverageKey, ...coverage },
        update: coverage,
      });

      if (complete) {
        // Compare with the immediately preceding day so a successful day beyond a
        // gap cannot move the checkpoint. Refreshes also cannot move it backwards.
        await tx.adPulseDailySyncState.updateMany({
          where: {
            ...key,
            OR: [
              { lastSyncedDate: normalizeDailyHistoryDate(shiftDateString(day, -1)) },
              { lastSyncedDate: null, verificationStartDate: date },
            ],
          },
          data: { lastSyncedDate: date, lastSuccessfulSyncAt: new Date(), lastError: null, lastErrorAt: null },
        });
        if (day === result.completesThrough && await this.isPeriodComplete(tx, scope, date)) {
          await recordProviderSyncCompletion(tx, scope.workspaceId, scope.source);
        }
      }
      signal?.throwIfAborted();
      return { upserted, complete };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
  }
}
