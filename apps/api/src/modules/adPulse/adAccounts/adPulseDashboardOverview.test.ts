import prisma from '../../../lib/database';
import { getDashboardOverview } from './adPulseDashboardOverview';
import { communityExtension, serverExtension } from '../../../serverExtension';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    notificationChannel: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    platformConnection: {
      findMany: jest.fn(),
    },
  },
}));

jest.mock('../../../serverExtension', () => {
  const actual = jest.requireActual<typeof import('../../../serverExtension')>('../../../serverExtension');
  return { ...actual, serverExtension: jest.fn() };
});

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('getDashboardOverview', () => {
  const reportingService = {
    getLatestRun: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(serverExtension).mockReturnValue(communityExtension);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.notificationChannel.findUnique.mockResolvedValue(null as any);
    mockedPrisma.notificationChannel.findFirst.mockResolvedValue(null as any);
    reportingService.getLatestRun.mockResolvedValue(null);
  });

  const scope = { userId: 'owner-1', workspaceId: 'workspace-1' };
  const workspace = { id: 'workspace-1', ownerUserId: 'owner-1' };

  it('gives a community workspace access without asking anyone to subscribe', async () => {
    const overview = await getDashboardOverview(reportingService, scope, workspace);

    expect(overview.subscription).toEqual({ isActive: true, status: 'SELF_HOSTED', planName: 'Self-hosted', renewsAt: null });
    expect(overview.onboarding.map(({ id }) => id)).toEqual(expect.arrayContaining(['meta', 'telegram']));
    expect(overview.onboarding.map(({ id }) => id)).not.toContain('subscribe');
    expect(reportingService.getLatestRun).toHaveBeenCalledWith(scope);
    expect(mockedPrisma.platformConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { ...scope, platform: expect.any(Object) },
    }));
    expect(mockedPrisma.notificationChannel.findUnique).toHaveBeenCalledWith({
      where: { workspaceId_type: { workspaceId: 'workspace-1', type: 'TELEGRAM' } },
    });
  });

  it.each([[undefined, true], [false, false]])('asks the policy of the edition, and a guest (canWrite %s) changes nothing', async (canWrite, refreshPastDue) => {
    const access = { isActive: false, status: 'PAST_DUE', planName: 'Starter', renewsAt: null };
    const describeAccess = jest.fn().mockResolvedValue(access);
    jest.mocked(serverExtension).mockReturnValue({
      entitlements: { ...communityExtension.entitlements, describeAccess, onboardingStep: { id: 'subscribe', label: 'Subscribe' } },
    });

    const overview = await getDashboardOverview(reportingService, scope, { ...workspace, canWrite });

    expect(describeAccess).toHaveBeenCalledWith(workspace, { refreshPastDue });
    expect(overview.subscription).toEqual(access);
    expect(overview.onboarding[0]).toEqual({ id: 'subscribe', label: 'Subscribe', completed: false });
  });
});
