import type prisma from '../../../lib/database';
import type { AdPulseWorkspaceScope } from '../workspace/workspaceTenant';
import { tenantWhere } from '../workspace/workspaceTenant';
import { zonedDateString } from '../reportContract/reportCalendar';
import { toUtcDate } from '../reportContract/reportRanges';
import { isCompleteDailySnapshot, nextSnapshotAttemptAt, type SnapshotCandidate } from './reportRunEligibility';
import { buildScopeAccountKeys, reportScopeAccountSelect, resolveReportScope } from './reportScope';

type SnapshotClient = Pick<typeof prisma, 'reportConfig' | 'adAccount' | 'reportRun'>;
type ScopeClient = Pick<SnapshotClient, 'reportConfig' | 'adAccount'>;

export async function loadReportScope(client: ScopeClient, scope: AdPulseWorkspaceScope) {
  const [config, accounts] = await Promise.all([
    client.reportConfig.findUnique({
      where: { workspaceId: scope.workspaceId },
      select: { timezone: true, includedPlatforms: true, includedAccountIds: true },
    }),
    client.adAccount.findMany({ where: tenantWhere(scope), select: reportScopeAccountSelect, orderBy: { createdAt: 'asc' } }),
  ]);
  return { config, scope: resolveReportScope(config, accounts) };
}

/**
 * Dates that still need a complete daily snapshot for the accounts the workspace reports on now.
 * A date with an earlier incomplete attempt is due again only after its backoff.
 */
export async function findDueSnapshotDates(client: SnapshotClient, scope: AdPulseWorkspaceScope, dates: string[], now = new Date()) {
  if (dates.length === 0) return [];
  const { config, scope: reportScope } = await loadReportScope(client, scope);
  const today = zonedDateString(now, config?.timezone || 'UTC');
  if (reportScope.accounts.length === 0) return [];
  const requiredKeys = buildScopeAccountKeys(reportScope.accounts);
  const runs = await client.reportRun.findMany({
    where: { ...tenantWhere(scope), kind: 'DAILY_SNAPSHOT', periodStart: { in: dates.map((date) => toUtcDate(date)) } },
    select: { status: true, kind: true, dataCompleteness: true, accountScopeKeys: true, periodStart: true, periodEnd: true, createdAt: true },
  });
  // A day that has not ended has no complete result.
  return selectDueSnapshotDates(runs, requiredKeys, dates.filter((date) => date < today), now);
}

export function selectDueSnapshotDates(
  runs: Array<SnapshotCandidate & { createdAt: Date }>,
  requiredKeys: string[],
  dates: string[],
  now: Date,
) {
  return dates.filter((date) => {
    const attempts = runs.filter((run) => run.periodStart.toISOString().slice(0, 10) === date);
    if (attempts.some((run) => isCompleteDailySnapshot(run, requiredKeys))) return false;
    // A complete run for other accounts means the scope changed. That is not a failed attempt.
    const failed = attempts.filter((run) => !isCompleteDailySnapshot(run));
    if (failed.length === 0) return true;
    const last = failed.reduce((latest, run) => (run.createdAt > latest.createdAt ? run : latest));
    return nextSnapshotAttemptAt(failed.length, last.createdAt) <= now;
  });
}
