const mockPrisma = {
  workspace: {
    findFirst: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
  reportConfig: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import { ReportRunsService } from '../../../modules/adPulse/reporting/reportRunsService';

describe('ReportRunsService workspace scope', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.reportRun.findMany.mockResolvedValue([]);
  });

  it('lists runs only for the selected workspace when one owner has multiple workspaces', async () => {
    const service = new ReportRunsService(jest.fn());

    await service.listRuns({ userId: 'owner-1', workspaceId: 'workspace-2' });

    expect(mockPrisma.workspace.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.reportRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'owner-1', workspaceId: 'workspace-2', status: { not: 'INTERRUPTED' } },
    }));
  });
});
