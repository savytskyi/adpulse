#!/usr/bin/env node
import '../config/loadEnv';
import { readFileSync } from 'node:fs';
import prisma from '../lib/database';
import { logger } from '../lib/logger';
import { ConflictError } from '../middleware/errorHandler';
import { serverExtension } from '../serverExtension';
import { eraseDisconnectedCredentials, listCredentialLeftovers } from '../modules/adPulse/workspaceDeletion/credentialErasure';
import { processExpiredProviderData } from '../modules/adPulse/lifecycle/dataPurge';
import {
  exportDeletionLedger, listOpenDeletions, planLedgerReplay, setDeletionHold, unfinishedAccountDeletion, type LedgerEntry,
} from '../modules/adPulse/lifecycle/deletionLedger';
import { assertDeletable, closeRecordedSubject, replayDeletion } from '../modules/adPulse/workspaceDeletion/workspaceDeletion';

const usage = `Usage: dataLifecycle <command>
  inventory                    Show credentials and data that should no longer be here. Changes nothing.
  cleanup [--apply]            Delete what "inventory" shows. Without --apply it only shows it.
  expire [--apply]             Delete data that is older than its provider allows. Without --apply it only counts.
  hold <id> <reason>           Keep the data of one open provider deletion, for example for a tax duty.
  release <id>                 End a hold.
  export-ledger                Print every deletion as JSON. Store the file outside the database.
  replay-ledger <file> [--apply]  After a restore: delete again what was deleted since the backup.`;

export type LifecycleCommand = { command: string; values: string[]; apply: boolean };

const valueCounts: Record<string, number> = {
  inventory: 0, cleanup: 0, expire: 0, hold: 2, release: 1, 'export-ledger': 0, 'replay-ledger': 1,
};
const canApply = new Set(['cleanup', 'expire', 'replay-ledger']);

export function parseLifecycleArgs(argv: string[]): LifecycleCommand {
  const [command = '', ...rest] = argv;
  const apply = rest.includes('--apply');
  const values = rest.filter((value) => value !== '--apply');
  if (valueCounts[command] !== values.length || (apply && !canApply.has(command)) || values.some((value) => !value.trim() || value.startsWith('--'))) {
    throw new Error(usage);
  }
  return { command, values, apply };
}

/**
 * Accounts that an earlier release deleted in name only: their workspaces and credentials are still here. Only before a
 * real deletion the edition looks up what still runs elsewhere, because it may store the answer.
 */
async function findHistoricalAccounts(apply: boolean) {
  const accounts = await prisma.user.findMany({
    where: { isDeleted: true, OR: unfinishedAccountDeletion },
    select: { id: true, _count: { select: { ownedWorkspaces: true } } },
  });
  // Deleting the row of a running subscription would hide a charge that goes on. It has to be canceled in Stripe first.
  const ready: typeof accounts = [];
  for (const account of accounts) {
    try {
      if (apply) await assertDeletable({ userId: account.id });
      else await serverExtension().entitlements.assertDeletable(prisma, { userId: account.id });
      ready.push(account);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  return {
    ids: ready.map(({ id }) => id),
    workspaces: ready.reduce((sum, { _count }) => sum + _count.ownedWorkspaces, 0),
    stillCharged: accounts.length - ready.length,
  };
}

async function readInventory() {
  const [historical, credentials, open, dataRequests] = await Promise.all([
    findHistoricalAccounts(false), listCredentialLeftovers(), listOpenDeletions(),
    prisma.paymentWebhookEvent.findMany({ where: { status: 'ACTION_REQUIRED' }, select: { workspaceId: true, createdAt: true, payload: true } }),
  ]);
  const now = new Date();
  return {
    deletedAccounts: historical.ids.length,
    workspacesOfDeletedAccounts: historical.workspaces,
    deletedAccountsWithRunningSubscription: historical.stillCharged,
    credentials,
    expired: await processExpiredProviderData('count', now),
    openDeletions: open.map(({ id, kind, provider, executeAfter, dueAt, holdReason, attempts, lastErrorCode }) => (
      { id, kind, provider, executeAfter, dueAt, overdue: Boolean(dueAt && dueAt < now), holdReason, attempts, lastErrorCode })),
    shopifyCustomerDataRequests: dataRequests,
  };
}

async function cleanup(apply: boolean) {
  const [historical, credentials] = await Promise.all([findHistoricalAccounts(apply), listCredentialLeftovers()]);
  if (apply) {
    for (const subjectId of historical.ids) await closeRecordedSubject('ACCOUNT', subjectId, 'historical_cleanup');
  }
  return {
    applied: apply,
    // Access and credentials end here. The running application deletes the rows within its next interval.
    scheduledAccounts: historical.ids.length,
    workspaces: historical.workspaces,
    skippedWithRunningSubscription: historical.stillCharged,
    credentials,
    clearedDisconnectedRows: apply ? await eraseDisconnectedCredentials() : 0,
  };
}

async function replay(file: string, apply: boolean) {
  const planned = await planLedgerReplay(JSON.parse(readFileSync(file, 'utf8')) as LedgerEntry[]);
  if (apply) {
    for (const entry of planned) await replayDeletion(entry);
  }
  return { applied: apply, planned: planned.map(({ kind, subjectId, provider }) => ({ kind, subjectId, provider })) };
}

export async function runLifecycleCommand({ command, values, apply }: LifecycleCommand): Promise<unknown> {
  switch (command) {
    case 'inventory': return readInventory();
    case 'cleanup': return cleanup(apply);
    case 'expire': return { applied: apply, expired: await processExpiredProviderData(apply ? 'delete' : 'count') };
    case 'hold': await setDeletionHold(values[0]!, values[1]!); return { held: values[0] };
    case 'release': await setDeletionHold(values[0]!, null); return { released: values[0] };
    case 'export-ledger': return exportDeletionLedger();
    case 'replay-ledger': return replay(values[0]!, apply);
    default: throw new Error(usage);
  }
}

if (require.main === module) {
  void Promise.resolve()
    // Hosted mode without its extension stops here, before any command reads or changes data.
    .then(() => serverExtension())
    .then(() => runLifecycleCommand(parseLifecycleArgs(process.argv.slice(2))))
    .then((result) => { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); })
    .catch((error) => {
      logger.error('data_lifecycle_command_failed', { error });
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
