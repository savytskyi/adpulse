import type { DateRange, ReportDataWarning, ReportingCompleteness, ReportingFinality } from '../types';
import { zonedDateString } from './reportCalendar';
import { dayDiff } from './reportRanges';

const hourMs = 60 * 60 * 1000;

/**
 * A complete snapshot can still change: providers restate recent days, and sales, refunds, attribution and exchange
 * rates arrive late. It is read again on a few fixed days, and in between only if its inputs in the database changed.
 */
export const snapshotRefreshPolicy = {
  /** Days after the reported day on which the ad platforms are asked again. After the last one the day is settled. */
  readAges: [2, 3, 5, 7, 14, 28],
  /** Changed payments, refunds, attribution results or exchange rates are noticed for this many past days. */
  inputDays: 90,
  /** Days for which the scheduler still fills in a missing or incomplete snapshot. */
  missingDays: 7,
  provisionalRateRetryMs: 6 * hourMs,
  failedRefreshRetryMs: 6 * hourMs,
  /** Limits the provider requests of one scheduler pass per workspace. The rest follows in the next passes. */
  datesPerPass: 3,
} as const;

export const settledAgeDays = Math.max(...snapshotRefreshPolicy.readAges);

/** 1 for a day that ended today, as seen from the reporting timezone. */
export function snapshotAgeDays(date: string, at: Date, timezone: string) {
  return dayDiff({ start: date, end: zonedDateString(at, timezone) }) - 1;
}

/** Whether a period read at `at` can still change. Completeness says only that everything could be read at that time. */
export function resolveFinality(range: DateRange, at: Date, timezone: string, completeness: ReportingCompleteness, warnings: ReportDataWarning[]): ReportingFinality {
  return completeness === 'complete'
    && !warnings.some(({ code }) => code === 'provisional_fx_rate')
    && snapshotAgeDays(range.end, at, timezone) >= settledAgeDays ? 'settled' : 'open';
}

export type RefreshableSnapshot = {
  periodStart: Date;
  createdAt: Date;
  accountScopeKeys: string[];
  inputRevision: string | null;
  sourceCheckedAt: Date | null;
  refreshFailedAt: Date | null;
  usesProvisionalRates: boolean | null;
};

export const lastReadAt = (run: Pick<RefreshableSnapshot, 'sourceCheckedAt' | 'createdAt'>) => run.sourceCheckedAt ?? run.createdAt;

/** Settled: read after the last fixed day, with final exchange rates. Only a changed input can reopen it. */
export function isSettledSnapshot(run: Pick<RefreshableSnapshot, 'periodStart' | 'createdAt' | 'sourceCheckedAt' | 'usesProvisionalRates'>, timezone: string) {
  return !run.usesProvisionalRates
    && snapshotAgeDays(run.periodStart.toISOString().slice(0, 10), lastReadAt(run), timezone) >= settledAgeDays;
}
