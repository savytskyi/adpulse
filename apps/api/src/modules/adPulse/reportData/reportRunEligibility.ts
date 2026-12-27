import type { ReportDataCompleteness, ReportRunKind } from '../../../generated/prisma/client';
import { CANONICAL_ATTRIBUTION_MODEL } from '../attribution/attributionModels';
import { extractStoredReportSummary, readStoredAttribution } from './storedRuns';

export type SnapshotCandidate = {
  status?: string | null;
  kind?: ReportRunKind | null;
  dataCompleteness?: ReportDataCompleteness | null;
  accountScopeKeys?: string[] | null;
  periodStart: Date;
  periodEnd: Date;
};

const dayOf = (value: Date) => value.toISOString().slice(0, 10);

export const isDailyRun = (run: Pick<SnapshotCandidate, 'periodStart' | 'periodEnd'>) => dayOf(run.periodStart) === dayOf(run.periodEnd);

/** The single rule for "this day has a complete snapshot". `requiredScopeKeys` are the accounts the workspace reports on now. */
export function isCompleteDailySnapshot(run: SnapshotCandidate, requiredScopeKeys?: string[]) {
  if (run.status !== 'SUCCESS' || run.kind !== 'DAILY_SNAPSHOT' || run.dataCompleteness !== 'COMPLETE') return false;
  if (!isDailyRun(run)) return false;
  if (!requiredScopeKeys) return true;
  const covered = new Set(run.accountScopeKeys || []);
  return requiredScopeKeys.length > 0 && requiredScopeKeys.every((key) => covered.has(key));
}

/**
 * Whether a saved run may feed history, insights or change evaluation at all. A status filter or another attribution model
 * changes the figures of a day, and an unavailable run has none.
 */
export function isUsableHistoryRun(run: { dataCompleteness?: ReportDataCompleteness | null; summary?: unknown }) {
  if (run.dataCompleteness === 'UNAVAILABLE') return false;
  const { provenance } = extractStoredReportSummary(run.summary);
  if (provenance?.statusFilter && provenance.statusFilter !== 'all') return false;
  return readStoredAttribution(run.summary).model === CANONICAL_ATTRIBUTION_MODEL
    && (!provenance?.attributionModel || provenance.attributionModel === CANONICAL_ATTRIBUTION_MODEL);
}

/**
 * Removes the runs that a newer complete snapshot of the same day replaces, also when that snapshot has fewer rows or
 * none. Without this, a campaign that the provider has since corrected to zero would come back from an older run.
 */
export function withoutSupersededRuns<T extends SnapshotCandidate & { createdAt: Date }>(runs: T[]): T[] {
  const snapshotsByDay = new Map<string, T[]>();
  runs.filter((run) => isCompleteDailySnapshot(run)).forEach((run) => {
    const day = dayOf(run.periodStart);
    snapshotsByDay.set(day, [...(snapshotsByDay.get(day) || []), run]);
  });
  return runs.filter((run) => {
    if (!isDailyRun(run) || !run.accountScopeKeys?.length) return true;
    return !(snapshotsByDay.get(dayOf(run.periodStart)) || []).some((snapshot) => (
      snapshot !== run && snapshot.createdAt > run.createdAt && run.accountScopeKeys!.every((key) => snapshot.accountScopeKeys?.includes(key))
    ));
  });
}

const snapshotRetryBaseMs = 15 * 60 * 1000;
const snapshotRetryMaxMs = 6 * 60 * 60 * 1000;

/** 15, 30, 60 minutes and so on up to six hours, so an account that stays broken is not read on every poll. */
export function nextSnapshotAttemptAt(attempts: number, lastAttemptAt: Date) {
  return new Date(lastAttemptAt.getTime() + Math.min(snapshotRetryBaseMs * 2 ** Math.max(0, attempts - 1), snapshotRetryMaxMs));
}
