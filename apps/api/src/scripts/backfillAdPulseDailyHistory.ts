#!/usr/bin/env node
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { logger } from '../lib/logger';

import prisma from '../lib/database';
import { ReportRunHistoryBackfillService } from '../modules/adPulse/reportData/reportRunHistoryBackfillService';

function parseArgs(argv: string[]) {
  const args = new Map<string, string | boolean>();

  argv.forEach((arg) => {
    if (!arg.startsWith('--')) {
      return;
    }

    const [key, rawValue] = arg.slice(2).split('=');
    args.set(key, rawValue === undefined ? true : rawValue);
  });

  return {
    userId: typeof args.get('userId') === 'string' ? String(args.get('userId')) : undefined,
    workspaceId: typeof args.get('workspaceId') === 'string' ? String(args.get('workspaceId')) : undefined,
    runId: typeof args.get('runId') === 'string' ? String(args.get('runId')) : undefined,
    limit: typeof args.get('limit') === 'string' ? Number(args.get('limit')) : undefined,
  };
}

async function main() {
  const service = new ReportRunHistoryBackfillService();
  const options = parseArgs(process.argv.slice(2));
  const result = await service.backfill({
    userId: options.userId,
    workspaceId: options.workspaceId,
    runId: options.runId,
    limit: Number.isFinite(options.limit) ? options.limit : undefined,
  });

  logger.info('backfill_ad_pulse_daily_history_completed', result);
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void main()
    .catch((error) => {
      logger.error('backfill_ad_pulse_daily_history_failed_to_backfill_ad_pulse_daily_history', { error: error });
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
