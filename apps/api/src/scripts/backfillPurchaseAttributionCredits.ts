#!/usr/bin/env node
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { logger } from '../lib/logger';

import prisma from '../lib/database';
import { PurchaseAttributionBackfillService } from '../modules/adPulse/attribution/purchaseAttributionBackfillService';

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
    purchaseId: typeof args.get('purchaseId') === 'string' ? String(args.get('purchaseId')) : undefined,
    workspaceId: typeof args.get('workspaceId') === 'string' ? String(args.get('workspaceId')) : undefined,
    limit: typeof args.get('limit') === 'string' ? Number(args.get('limit')) : undefined,
    force: args.get('force') === true,
    status: args.get('status') === true,
  };
}

async function main() {
  const service = new PurchaseAttributionBackfillService();
  const options = parseArgs(process.argv.slice(2));
  if (options.status) {
    logger.info('purchase_attribution_credit_backfill_status', { remainingPurchases: await service.countRemaining(options) });
    return;
  }
  const result = await service.backfillPurchaseAttributionCredits({
    purchaseId: options.purchaseId,
    workspaceId: options.workspaceId,
    limit: options.limit,
    force: options.force,
  });

  logger.info('backfill_purchase_attribution_credits_completed', result);
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void main()
    .catch((error) => {
      logger.error('backfill_purchase_attribution_credits_failed_to_backfill_purchase_attribution_credits', { error: error });
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
