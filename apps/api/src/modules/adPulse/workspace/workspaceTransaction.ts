import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';

// Every writer of account selection or derived workspace report settings takes this lock first.
export function workspaceTransaction<T>(workspaceId: string, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR NO KEY UPDATE`;
    return operation(tx);
  }, { timeout: 30_000 });
}
