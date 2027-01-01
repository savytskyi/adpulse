#!/usr/bin/env node
import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import prisma from '../lib/database';
import { logger } from '../lib/logger';
import { runWithSchedulerLock, schedulerLockKeys } from '../lib/schedulerLock';
import { readRecomputationStatus, recomputeAttribution } from '../modules/adPulse/attribution/attributionRecomputation';

const usage = 'Usage: recomputeAttribution --workspaceId=<id> --from=YYYY-MM-DD --to=YYYY-MM-DD [--apply]';

/** `--to` is inclusive. Without `--apply` the script only counts. */
export function parseRecomputationArgs(argv: string[]) {
  const args = new Map(argv.map((arg) => {
    const [name, ...value] = arg.replace(/^--/, '').split('=');
    return [name, value.join('=')] as const;
  }));
  const unknown = [...args.keys()].filter((name) => !['workspaceId', 'from', 'to', 'apply'].includes(name || ''));
  const readDate = (name: string) => {
    const value = args.get(name) || '';
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(usage);
    return date;
  };
  const workspaceId = args.get('workspaceId')?.trim();
  if (unknown.length > 0 || !workspaceId || args.get('apply')) throw new Error(usage);

  const fromDate = readDate('from');
  const toDate = new Date(readDate('to').getTime() + 24 * 60 * 60 * 1000);
  if (fromDate >= toDate) throw new Error(usage);
  return { scope: { workspaceId, fromDate, toDate }, apply: args.has('apply') };
}

// The logger drops these counts, and the operator needs them to decide whether to apply.
function report(result: object) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

async function main() {
  const { scope, apply } = parseRecomputationArgs(process.argv.slice(2));
  if (!apply) {
    report({ applied: false, ...await readRecomputationStatus(scope) });
    return;
  }
  // The hourly attribution worker holds the same lock, so the two never write at once.
  const run = await runWithSchedulerLock(schedulerLockKeys.attribution, (signal) => recomputeAttribution(scope, signal));
  if (!run.executed) throw new Error('The attribution worker is running. Try again when it has finished.');
  report({ applied: true, ...run.result });
}

if (require.main === module) {
  exitOnDeploymentProblem();
  void main()
    .catch((error) => {
      logger.error('attribution_recomputation_failed', { error });
      // The logger redacts error messages, and the operator needs this one.
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
