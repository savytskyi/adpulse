import type { Prisma } from '../../../generated/prisma/client';

/**
 * Notes that a provider answered completely for the whole period that was asked for, also when it had no data. It belongs
 * in the transaction that stores the last data of the sync, so one never exists without the other. Only the first time
 * counts. Demo and test-mode data is never noted.
 */
export async function recordProviderSyncCompletion(tx: Prisma.TransactionClient, workspaceId: string, provider: string): Promise<void> {
  await tx.providerSyncCompletion.createMany({ data: [{ workspaceId, provider, completedAt: new Date() }], skipDuplicates: true });
}
