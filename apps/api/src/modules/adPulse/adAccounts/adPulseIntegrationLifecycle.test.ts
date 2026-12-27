const syncPendingConnectionMock = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    notificationChannel: {
      findMany: jest.fn(),
    },
    platformConnection: {
      findMany: jest.fn(),
    },
    workspace: {
      findFirst: jest.fn(),
    },
  },
}));

jest.mock('../delivery/telegramService', () => ({
  TelegramService: jest.fn().mockImplementation(() => ({
    syncPendingConnection: syncPendingConnectionMock,
  })),
}));

import prisma from '../../../lib/database';
import { listIntegrations } from './adPulseIntegrationLifecycle';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const ownerScope = { userId: 'owner-1', workspaceId: 'workspace-1' };

describe('listIntegrations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'owner-1' } as any);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([] as any);
  });

  it('does not complete pending Telegram connections during read-only workspace reads', async () => {
    await listIntegrations(ownerScope, { allowReadMaintenance: false });

    expect(syncPendingConnectionMock).not.toHaveBeenCalled();
    expect(mockedPrisma.platformConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'owner-1', workspaceId: 'workspace-1' },
    }));
  });

  it('keeps owner reads able to perform pending connection maintenance', async () => {
    await listIntegrations(ownerScope);

    expect(syncPendingConnectionMock).toHaveBeenCalledWith(ownerScope);
  });

  it('isolates integrations and channels to the selected workspace for the same owner', async () => {
    await listIntegrations({ userId: 'owner-1', workspaceId: 'workspace-2' }, { allowReadMaintenance: false });

    expect(mockedPrisma.workspace.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.platformConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'owner-1', workspaceId: 'workspace-2' },
    }));
    expect(mockedPrisma.notificationChannel.findMany).toHaveBeenCalledWith({
      where: { userId: 'owner-1', workspaceId: 'workspace-2' },
    });
  });
});
