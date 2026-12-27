import { InsightsService } from '../../../modules/adPulse/insights/service';
import { ReportingService } from '../../../modules/adPulse/reporting/reportingService';
import { runWithSchedulerLock, schedulerLockKeys } from '../../../lib/schedulerLock';

const [userId, workspaceId, scheduledAt] = process.argv.slice(2);
InsightsService.prototype.getDailyInsights = () =>
  // Generation commits the run before reading insights for the brief.
  new Promise<never>((_resolve, reject) => {
    process.once('disconnect', () => reject(new Error('Test runner disconnected')));
    process.send?.('run-created');
  });

void runWithSchedulerLock(schedulerLockKeys.reports, (signal) => new ReportingService().generateReport(
  { userId, workspaceId }, true, { scheduledAt: new Date(scheduledAt) }, signal,
)).then(() => {
  throw new Error('Worker exited before its report was interrupted');
}).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
