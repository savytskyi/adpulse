import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { randomUUID } from 'node:crypto';
import type { PaymentIntegrationProvider } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { ConflictError } from '../../../middleware/errorHandler';
import { paymentIntegrationWhere, type PaymentTenantScope } from './paymentWorkspaceScope';
import type { PaymentIntegration, Prisma } from '../../../generated/prisma/client';

export type PaymentConnection = Pick<PaymentIntegration, 'id' | 'workspaceId' | 'generation' | 'externalAccountId'>;

export function currentPaymentConnection(connection: PaymentConnection): Prisma.PaymentIntegrationWhereInput {
  return {
    id: connection.id,
    workspaceId: connection.workspaceId,
    generation: connection.generation,
    externalAccountId: connection.externalAccountId,
    status: { not: 'DISCONNECTED' },
  };
}

/** A disconnect or replacement and a domain write serialize on the same row. */
export async function lockPaymentConnection(tx: Prisma.TransactionClient, connection: PaymentConnection) {
  if (!await lockOpenWorkspace(tx, connection.workspaceId)) return false;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "PaymentIntegration"
    WHERE "id" = ${connection.id} AND "workspaceId" = ${connection.workspaceId}
      AND "generation" = ${connection.generation} AND "status" <> 'DISCONNECTED'
      AND "externalAccountId" IS NOT DISTINCT FROM ${connection.externalAccountId}
    FOR UPDATE`;
  return rows.length > 0;
}

/** Older failures cannot replace the state written by a later successful observation. */
export function paymentConnectionBefore(connection: PaymentConnection, startedAt: Date): Prisma.PaymentIntegrationWhereInput {
  return { ...currentPaymentConnection(connection), OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: startedAt } }] };
}

export async function beginPaymentConnection(scope: PaymentTenantScope, provider: PaymentIntegrationProvider) {
  const pendingAuthorization = randomUUID();
  return prisma.$transaction(async (tx) => {
    if (!await lockOpenWorkspace(tx, scope.workspaceId)) throw new ConflictError('Workspace is closed');
    return tx.paymentIntegration.upsert({
      where: paymentIntegrationWhere(scope, provider),
      update: { pendingAuthorization },
      create: { ...scope, provider, pendingAuthorization },
    });
  });
}

export function pendingPaymentConnection(connection: PaymentConnection & { pendingAuthorization: string | null }) {
  return { id: connection.id, workspaceId: connection.workspaceId, generation: connection.generation, pendingAuthorization: connection.pendingAuthorization };
}

export async function promotePaymentConnection(
  attempt: PaymentIntegration,
  data: Prisma.PaymentIntegrationUpdateManyMutationInput,
) {
  const promoted = await prisma.paymentIntegration.updateMany({
    where: pendingPaymentConnection(attempt),
    data: { ...data, status: 'CONNECTED', generation: { increment: 1 }, pendingAuthorization: null, lastSyncedAt: null, reconnectRequiredAt: null },
  });
  if (!promoted.count) throw new ConflictError('Payment connection attempt was superseded');
}

export async function abandonPaymentConnection(attempt: PaymentIntegration) {
  await prisma.paymentIntegration.updateMany({ where: pendingPaymentConnection(attempt), data: { pendingAuthorization: null } });
}
