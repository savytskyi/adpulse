import type { Prisma } from '../../../generated/prisma/client';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { scheduleDisconnectPurge } from './deletionLedger';
import { readProviderGrants, revokeProviderGrants, type RevocationResult } from './grantRevocation';
import { findProviderPolicy } from './retentionPolicies';

/**
 * The common part of every disconnect. One transaction removes the local credentials and schedules the deletion that the
 * provider asks for. Only then the provider is told, so a provider that is down can never keep a credential here.
 */
export async function disconnectProviderAccess(
  workspaceId: string,
  provider: string,
  clear: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<RevocationResult[]> {
  const removed = await workspaceTransaction(workspaceId, async (tx) => {
    const before = await readProviderGrants(tx, { workspaceId, provider });
    await clear(tx);
    const after = await readProviderGrants(tx, { workspaceId, provider });
    await scheduleDisconnectPurge(tx, workspaceId, findProviderPolicy(provider));
    // Facebook Pages and Instagram share one sign-in. It ends only with the last of them.
    return before.filter((grant) => !after.some((other) => (
      other.encryptedAccessToken === grant.encryptedAccessToken && other.encryptedRefreshToken === grant.encryptedRefreshToken)));
  });
  return revokeProviderGrants(removed);
}
