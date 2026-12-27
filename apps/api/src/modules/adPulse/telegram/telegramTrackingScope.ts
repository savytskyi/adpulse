import prisma from '../../../lib/database';

export function requireStoredWorkspaceId(workspaceId: string | null | undefined) {
  if (!workspaceId) {
    throw new Error('Workspace scope is required');
  }

  return workspaceId;
}

export async function getUserTimeZone(userId: string, workspaceId: string) {
  const config = await prisma.reportConfig.findFirst({
    where: {
      userId,
      workspaceId,
    },
    select: { timezone: true },
  });
  return config?.timezone || 'UTC';
}
