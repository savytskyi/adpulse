import { Prisma } from '../generated/prisma/client';

export async function lockOpenWorkspace(tx: Prisma.TransactionClient, workspaceId: string, exclusive = false) {
  const rowLock = exclusive ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR KEY SHARE`;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} AND "deletionRequestedAt" IS NULL ${rowLock}`;
  return rows.length > 0;
}

