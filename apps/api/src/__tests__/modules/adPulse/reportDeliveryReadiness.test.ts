jest.mock('../../../lib/database', () => ({
  adAccount: { findMany: jest.fn() },
  reportConfig: { findUnique: jest.fn() },
}));

import prisma from '../../../lib/database';
import { getScheduledReportReadiness } from '../../../modules/adPulse/scheduling/reportDeliveryReadiness';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const workspace = { id: 'workspace-1', ownerUserId: 'user-1' };

function account(id: string, connectionStatus = 'CONNECTED') {
  return {
    id, externalAccountId: `act_${id}`, name: `Account ${id}`, status: 'ACTIVE', isSelected: true,
    platformConnection: { platform: 'META', status: connectionStatus, metadata: null },
  };
}

function mockScope(includedAccountIds: string[], accounts: unknown[]) {
  mockedPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC', includedPlatforms: [], includedAccountIds } as any);
  mockedPrisma.adAccount.findMany.mockResolvedValue(accounts as any);
}

describe('getScheduledReportReadiness', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is ready when every configured account can be read', async () => {
    mockScope(['1'], [account('1'), account('2', 'RECONNECT_REQUIRED')]);
    await expect(getScheduledReportReadiness(workspace)).resolves.toEqual({ state: 'ready' });
  });

  it('is idle when the workspace has no ad accounts', async () => {
    mockScope([], []);
    await expect(getScheduledReportReadiness(workspace)).resolves.toEqual({ state: 'idle' });
  });

  it.each([
    ['one of two configured accounts needs a reconnect', ['1', '2'], [account('1'), account('2', 'RECONNECT_REQUIRED')], 'reconnect_required'],
    ['the only configured account was removed while another is connected', ['gone'], [account('1')], 'removed'],
    ['every account needs a reconnect', [], [account('1', 'RECONNECT_REQUIRED')], 'reconnect_required'],
  ])('is blocked when %s', async (_name, ids, accounts, reason) => {
    mockScope(ids as string[], accounts as unknown[]);
    await expect(getScheduledReportReadiness(workspace)).resolves.toMatchObject({
      state: 'blocked',
      scope: { blocksScheduledDelivery: true, unavailableAccounts: [{ reason }] },
    });
  });

  it('sends a partial report when the scope is all accounts and one needs a reconnect', async () => {
    mockScope([], [account('1'), account('2', 'RECONNECT_REQUIRED')]);
    await expect(getScheduledReportReadiness(workspace)).resolves.toEqual({ state: 'ready' });
  });
});
