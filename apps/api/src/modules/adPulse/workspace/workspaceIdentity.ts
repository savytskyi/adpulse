import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';

export type WorkspaceReportEmailIdentity = {
  configUserId: string;
  email: string | null;
};

export async function resolveWorkspaceReportEmailIdentity(configUserId: string, client: Prisma.TransactionClient = prisma): Promise<WorkspaceReportEmailIdentity | null> {
  const user = await client.user.findUnique({
    where: { id: configUserId },
    select: { id: true, email: true },
  });
  return user ? { configUserId, email: user.email } : null;
}
