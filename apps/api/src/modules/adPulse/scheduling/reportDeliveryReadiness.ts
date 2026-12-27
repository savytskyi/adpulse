import prisma from '../../../lib/database';
import { loadReportScope } from '../reportData/dailySnapshots';
import { toReportScopeStatus, type ReportScopeStatus } from '../reportData/reportScope';

/** ready: send. idle: the workspace has nothing to report on yet. blocked: the saved scope cannot be read in full. */
export async function getScheduledReportReadiness(workspace: { id: string; ownerUserId: string }): Promise<
  { state: 'ready' | 'idle' } | { state: 'blocked'; scope: ReportScopeStatus }
> {
  const { scope } = await loadReportScope(prisma, { workspaceId: workspace.id, userId: workspace.ownerUserId });
  const status = toReportScopeStatus(scope);
  if (!status.blocksScheduledDelivery) return { state: 'ready' };
  return status.explicit || status.unavailableAccounts.length > 0 ? { state: 'blocked', scope: status } : { state: 'idle' };
}
