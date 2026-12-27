import type { Prisma } from '../../../generated/prisma/client';
import type prisma from '../../../lib/database';
import { isLegacySyntheticReportRun } from '../syntheticData/legacySyntheticData';
import type { DateRange } from '../types';
import { type AdPulseWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';
import { toUtcDate } from '../reportContract/reportRanges';
import { isDailyRun, isUsableHistoryRun, withoutSupersededRuns } from './reportRunEligibility';

const runSelect = {
  id: true, status: true, kind: true, dataCompleteness: true, accountScopeKeys: true, periodStart: true, periodEnd: true,
  createdAt: true, sourceCheckedAt: true, usesProvisionalRates: true, summary: true,
} satisfies Prisma.ReportRunSelect;

// Ratios, deltas and flags are left out. History recalculates every ratio from the totals.
const rowSelect = {
  platform: true, accountId: true, accountName: true, campaignId: true, campaignName: true, status: true, objective: true,
  optimizationGoal: true, bidStrategy: true, dailyBudgetMinor: true, lifetimeBudgetMinor: true, startDate: true, endDate: true,
  spend: true, impressions: true, clicks: true, conversions: true, instagramFollows: true, instagramProfileVisits: true, revenue: true,
} satisfies Prisma.ReportCampaignRowSelect;

const runRowsSelect = {
  id: true,
  campaignRows: { select: rowSelect },
  metricRows: { select: { ...rowSelect, entityLevel: true, entityId: true, entityName: true, entityType: true, adSetId: true, adSetName: true } },
} satisfies Prisma.ReportRunSelect;

type HistoryRunHeader = Prisma.ReportRunGetPayload<{ select: typeof runSelect }>;
type HistoryRunRows = Omit<Prisma.ReportRunGetPayload<{ select: typeof runRowsSelect }>, 'id'>;
export type HistoryRun = HistoryRunHeader & HistoryRunRows;

/** Decoding rows blocks the event loop, so one query returns about this many. Other requests run between two queries. */
const rowsPerQuery = 1500;
const firstQueryRuns = 2;
const maxQueryRuns = 50;

/**
 * Reads the saved daily runs that may feed Insights and change evaluation. Create one for each request: rows that were
 * read once are reused, also for another range, and are never read again unless `forget` is called.
 */
export class ReportHistoryReader {
  private readonly rowsByRunId = new Map<string, HistoryRunRows>();

  constructor(private readonly client: Pick<typeof prisma, 'reportRun'>, private readonly scope: AdPulseWorkspaceScope) {}

  /** Runs that a newer complete snapshot replaces are dropped before their rows are read. */
  async listDailyRuns(range: DateRange): Promise<HistoryRun[]> {
    const headers = await this.client.reportRun.findMany({
      where: {
        ...tenantWhere(this.scope),
        status: 'SUCCESS',
        periodStart: { gte: toUtcDate(range.start) },
        periodEnd: { lte: toUtcDate(range.end, true) },
      },
      select: runSelect,
      orderBy: [{ periodStart: 'asc' }, { createdAt: 'desc' }],
    });
    const runs = withoutSupersededRuns(headers).filter((run) => isDailyRun(run) && isUsableHistoryRun(run));
    await this.readRows(runs.map(({ id }) => id));
    return runs.flatMap((run) => {
      const rows = this.rowsByRunId.get(run.id);
      // A run that was deleted after the first query has no rows any more.
      return rows && !isLegacySyntheticReportRun(rows) ? [{ ...run, ...rows }] : [];
    });
  }

  /** Call this after the rows of these runs were changed. */
  forget(runIds: string[]) {
    runIds.forEach((id) => this.rowsByRunId.delete(id));
  }

  private async readRows(runIds: string[]) {
    const missing = runIds.filter((id) => !this.rowsByRunId.has(id));
    let size = firstQueryRuns;
    for (let start = 0; start < missing.length;) {
      const ids = missing.slice(start, start + size);
      const runs = await this.client.reportRun.findMany({ where: { ...tenantWhere(this.scope), id: { in: ids } }, select: runRowsSelect });
      let rowCount = 0;
      for (const { id, campaignRows, metricRows } of runs) {
        this.rowsByRunId.set(id, { campaignRows, metricRows });
        rowCount += campaignRows.length + metricRows.length;
      }
      start += ids.length;
      size = Math.min(maxQueryRuns, Math.max(1, Math.floor(rowsPerQuery * ids.length / Math.max(1, rowCount))));
    }
  }
}
