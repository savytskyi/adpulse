const mockPrisma = {
  user: {
    findUnique: jest.fn(),
  },
  reportConfig: {
    create: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
    count: jest.fn(async ({ where }) => where.id.in.length),
  },
  notificationChannel: { updateMany: jest.fn() },
  dailyInsightSnapshot: { deleteMany: jest.fn() },
  workspace: {
    findFirst: jest.fn(),
  },
};

const mockLogger = {
  info: jest.fn(),
  warn: jest.fn(),
};

const mockAssertActiveWorkspaceSubscription = jest.fn();
const mockAssertDeliverableChannels = jest.fn();
const mockIsLegacySyntheticReportRun = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/workspaceTransaction', () => ({
  workspaceTransaction: jest.fn(async (_id, task) => task(mockPrisma)),
}));
jest.mock('../../../lib/logger', () => ({
  logger: mockLogger,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveWorkspaceSubscription: mockAssertActiveWorkspaceSubscription,
}));

jest.mock('../../../modules/adPulse/delivery/deliveryChannels', () => ({
  assertDeliverableChannels: mockAssertDeliverableChannels,
}));

jest.mock('../../../modules/adPulse/syntheticData/legacySyntheticData', () => ({
  isLegacySyntheticReportRun: mockIsLegacySyntheticReportRun,
}));

import {
  bootstrapReportHistoryIfNeeded,
  getConfig,
  updateConfig,
} from '../../../modules/adPulse/reportData/reportConfigService';

const validUpdateInput = {
  timezone: 'America/New_York',
  deliveryTime: '09:30',
  deliveryCadence: 'weekly' as const,
  deliveryWeekday: 2,
  reportPeriod: 'last3Days' as const,
  comparisonMode: 'previousPeriod' as const,
  funnelType: 'audienceGrowth' as const,
  primaryKpi: 'costPerFollower' as const,
  includedPlatforms: ['meta', 'reddit'] as const,
  includedAccountIds: ['acct-meta', 'acct-reddit'],
  deliveryChannels: ['email', 'telegram'] as const,
  isEnabled: true,
};

const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('reportConfigService', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    mockAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    mockPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' });
    mockAssertDeliverableChannels.mockResolvedValue(['email', 'telegram']);
    mockIsLegacySyntheticReportRun.mockReturnValue(false);
    mockPrisma.reportConfig.findUnique.mockResolvedValue(null);
    mockPrisma.adAccount.findMany.mockResolvedValue([]);
  });

  describe('getConfig', () => {
    it('creates missing configs from the user email and returns API-safe normalized values', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ email: ' owner@example.com ' });
      mockPrisma.reportConfig.create.mockResolvedValue({
        id: 'config-1',
        timezone: 'Europe/London',
        deliveryTime: '08:00',
        deliveryCadence: 'WEEKLY',
        deliveryWeekday: 1,
        reportPeriod: 'LAST_7_DAYS',
        comparisonMode: 'PREVIOUS_DAY',
        funnelType: 'audienceGrowth',
        primaryKpi: 'engagement',
        includedPlatforms: ['META', 'UNSUPPORTED', 'GOOGLE', 12],
        includedAccountIds: ['acct-1', null, 'acct-2'],
        deliveryChannels: ['EMAIL', 'telegram', 12],
        isEnabled: true,
        dailyBriefEnabled: false,
        urgentAlertsEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        minimumSeverity: 'critical',
        weakSignalAlertsEnabled: true,
      });

      const result = await getConfig(testScope);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        select: { email: true },
      });
      expect(mockPrisma.reportConfig.findUnique).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1' } });
      expect(mockPrisma.reportConfig.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          workspaceId: 'workspace-1',
          deliveryChannels: ['EMAIL'],
          isEnabled: true,
        }),
      }));
      expect(result).toEqual({
        id: 'config-1',
        timezone: 'Europe/London',
        deliveryTime: '08:00',
        deliveryCadence: 'weekly',
        deliveryWeekday: 1,
        reportPeriod: 'last7Days',
        comparisonMode: 'previousDay',
        funnelType: 'audienceGrowth',
        primaryKpi: 'engagement',
        primaryKpiMode: 'manual',
        includedPlatforms: ['meta', 'google'],
        includedAccountIds: ['acct-1', 'acct-2'],
        deliveryChannels: ['email', 'telegram'],
        reportContentMode: 'standard',
        customReportTemplate: expect.stringContaining('AdPulse custom report'),
        isEnabled: true,
        dailyBriefEnabled: false,
        urgentAlertsEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        minimumSeverity: 'critical',
        weakSignalAlertsEnabled: true,
        scopeStatus: expect.objectContaining({ state: 'unavailable', explicit: true, blocksScheduledDelivery: true }),
      });
    });

    it('returns a default response without persisting when creation is disabled', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ email: 'guest@example.com' });

      const result = await getConfig(testScope, { createIfMissing: false });

      expect(mockPrisma.reportConfig.findUnique).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1' } });
      expect(mockPrisma.reportConfig.create).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({
        id: 'default',
        deliveryCadence: 'daily',
        reportPeriod: 'yesterday',
        deliveryChannels: ['email'],
        isEnabled: true,
      }));
    });
  });

  describe('updateConfig', () => {
    it('rejects enabling scheduled delivery without any delivery channel before writing config', async () => {
      await expect(
        updateConfig(testScope, {
          ...validUpdateInput,
          deliveryChannels: [],
          isEnabled: true,
        }),
      ).rejects.toThrow('Select at least one delivery channel before enabling scheduled reports');

      expect(mockAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
      expect(mockAssertDeliverableChannels).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.notificationChannel.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.notificationChannel.updateMany).not.toHaveBeenCalled();
    });

    it('validates deliverable channels, stores DB enum values, and syncs Telegram delivery preference', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });

      await expect(updateConfig(testScope, validUpdateInput)).resolves.toEqual({
        id: 'config-1',
        updated: true,
      });

      expect(mockAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
      expect(mockAssertDeliverableChannels).toHaveBeenCalledWith(
        { userId: 'user-1', workspaceId: 'workspace-1' },
        ['email', 'telegram'],
        'Select at least one delivery channel before enabling scheduled reports',
        mockPrisma,
      );
      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith({
        where: { workspaceId: 'workspace-1' },
        update: {
          timezone: 'America/New_York',
          deliveryTime: '09:30',
          deliveryCadence: 'WEEKLY',
          deliveryWeekday: 2,
          reportPeriod: 'LAST_3_DAYS',
          comparisonMode: 'PREVIOUS_PERIOD',
          funnelType: 'audienceGrowth',
          primaryKpi: 'costPerFollower',
          includedPlatforms: ['META', 'REDDIT'],
          includedAccountIds: ['acct-meta', 'acct-reddit'],
          deliveryChannels: ['EMAIL', 'TELEGRAM'],
          isEnabled: true,
        },
        create: {
          userId: 'user-1',
          workspaceId: 'workspace-1',
          timezone: 'America/New_York',
          deliveryTime: '09:30',
          deliveryCadence: 'WEEKLY',
          deliveryWeekday: 2,
          reportPeriod: 'LAST_3_DAYS',
          comparisonMode: 'PREVIOUS_PERIOD',
          funnelType: 'audienceGrowth',
          primaryKpi: 'costPerFollower',
          includedPlatforms: ['META', 'REDDIT'],
          includedAccountIds: ['acct-meta', 'acct-reddit'],
          deliveryChannels: ['EMAIL', 'TELEGRAM'],
          isEnabled: true,
        },
      });
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'TELEGRAM' }, data: { isEnabled: true } });
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'SLACK' }, data: { isEnabled: false } });
    });

    it('enables Slack delivery alongside email through the workspace report settings', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });
      await updateConfig(testScope, { ...validUpdateInput, deliveryChannels: ['email', 'slack'] });

      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { workspaceId: testScope.workspaceId },
        update: expect.objectContaining({ deliveryChannels: ['EMAIL', 'SLACK'], isEnabled: true }),
      }));
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({
        where: { workspaceId: testScope.workspaceId, type: 'SLACK' },
        data: { isEnabled: true },
      });
    });

    it('turns scheduled delivery off when the user removes the last Slack channel', async () => {
      mockPrisma.reportConfig.findUnique.mockResolvedValue({ deliveryChannels: ['SLACK'], isEnabled: true });
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });
      await updateConfig(testScope, { ...validUpdateInput, deliveryChannels: [], isEnabled: false });

      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { workspaceId: testScope.workspaceId },
        update: expect.objectContaining({ deliveryChannels: [], isEnabled: false }),
      }));
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({
        where: { workspaceId: testScope.workspaceId, type: 'SLACK' },
        data: { isEnabled: false },
      });
    });

    it('does not persist observed-only funnel classifications as saved report config', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });

      await updateConfig(testScope, {
        ...validUpdateInput,
        funnelType: 'mixed' as any,
        primaryKpi: 'audienceGrowth',
      });

      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        update: expect.objectContaining({
          funnelType: 'directResponse',
          primaryKpi: 'purchase',
        }),
      }));
    });

    it('stores optional operator notification settings when they are provided', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });

      await updateConfig(testScope, {
        ...validUpdateInput,
        deliveryChannels: ['email', 'slack'],
        dailyBriefEnabled: false,
        urgentAlertsEnabled: false,
        quietHoursStart: '21:30',
        quietHoursEnd: null,
        minimumSeverity: 'critical',
        weakSignalAlertsEnabled: true,
      });

      expect(mockAssertDeliverableChannels).toHaveBeenCalledWith(
        { userId: 'user-1', workspaceId: 'workspace-1' },
        ['email', 'slack'],
        'Select at least one delivery channel before enabling scheduled reports',
        mockPrisma,
      );
      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        update: expect.objectContaining({
          deliveryChannels: ['EMAIL', 'SLACK'],
          dailyBriefEnabled: false,
          urgentAlertsEnabled: false,
          quietHoursStart: '21:30',
          quietHoursEnd: null,
          minimumSeverity: 'critical',
          weakSignalAlertsEnabled: true,
        }),
      }));
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'TELEGRAM' }, data: { isEnabled: false } });
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'SLACK' }, data: { isEnabled: true } });
    });

    it('rejects invalid active custom report templates before writing config', async () => {
      await expect(updateConfig(testScope, {
        ...validUpdateInput,
        reportContentMode: 'custom',
        customReportTemplate: '{for ad in ads:}\n{ad.name}',
      })).rejects.toThrow('Missing {endfor}');

      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.notificationChannel.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.notificationChannel.updateMany).not.toHaveBeenCalled();
    });

    it('validates provided custom templates even when older clients omit reportContentMode', async () => {
      await expect(updateConfig(testScope, {
        ...validUpdateInput,
        customReportTemplate: '{endfor}',
      })).rejects.toThrow('Unexpected {endfor}');

      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });

    it('validates the stored template when enabling custom mode without resubmitting template text', async () => {
      mockPrisma.reportConfig.findUnique.mockResolvedValue({ customReportTemplate: '{for ad in ads:}\n{ad.name}' });

      await expect(updateConfig(testScope, {
        ...validUpdateInput,
        reportContentMode: 'custom',
      })).rejects.toThrow('Missing {endfor}');

      expect(mockPrisma.reportConfig.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: 'workspace-1' },
        select: { customReportTemplate: true },
      });
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });

    it('allows disabling scheduled delivery without validating empty channel selections', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-1' });

      await updateConfig(testScope, {
        ...validUpdateInput,
        deliveryChannels: [],
        isEnabled: false,
      });

      expect(mockAssertDeliverableChannels).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        update: expect.objectContaining({
          deliveryChannels: [],
          isEnabled: false,
        }),
      }));
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'TELEGRAM' }, data: { isEnabled: false } });
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1', type: 'SLACK' }, data: { isEnabled: false } });
    });

    it('stores config changes in the selected workspace for the same owner', async () => {
      mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'config-workspace-2' });

      await updateConfig({ userId: 'user-1', workspaceId: 'workspace-2' }, validUpdateInput);

      expect(mockPrisma.workspace.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { workspaceId: 'workspace-2' },
        create: expect.objectContaining({
          userId: 'user-1',
          workspaceId: 'workspace-2',
        }),
      }));
      expect(mockPrisma.notificationChannel.updateMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-2', type: 'TELEGRAM' }, data: { isEnabled: true } });
    });
  });

  describe('bootstrapReportHistoryIfNeeded', () => {
    const connected = (id: string, status = 'CONNECTED') => ({
      id, externalAccountId: id, name: id, status: 'ACTIVE', isSelected: true, currency: 'USD',
      platformConnection: { platform: 'GOOGLE', status, metadata: null },
    });
    const run = (day: string, overrides: Record<string, unknown> = {}) => ({
      status: 'SUCCESS', kind: 'DAILY_SNAPSHOT', dataCompleteness: 'COMPLETE', accountScopeKeys: ['google:one'],
      periodStart: new Date(`${day}T00:00:00.000Z`), periodEnd: new Date(`${day}T23:59:59.999Z`),
      createdAt: new Date('2026-04-27T03:00:00.000Z'), ...overrides,
    });
    const days = ['2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-25', '2026-04-26'];

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-04-27T15:00:00.000Z'));
      mockPrisma.reportConfig.findUnique.mockResolvedValue({ timezone: 'UTC', includedPlatforms: [], includedAccountIds: ['one'] });
      mockPrisma.adAccount.findMany.mockResolvedValue([connected('one'), connected('two')]);
      mockPrisma.reportRun.findMany.mockResolvedValue([]);
    });

    it('skips when every recent day has a complete snapshot of the scope', async () => {
      mockPrisma.reportRun.findMany.mockResolvedValue(days.map((day) => run(day)));
      const generateReport = jest.fn();

      await expect(bootstrapReportHistoryIfNeeded(testScope, generateReport)).resolves.toBe(false);
      expect(generateReport).not.toHaveBeenCalled();
    });

    it('collects the days that lack a complete snapshot, continues past failures and never writes the scope', async () => {
      mockPrisma.reportRun.findMany.mockResolvedValue([
        run('2026-04-20'),
        run('2026-04-21', { dataCompleteness: 'PARTIAL' }),
        run('2026-04-22', { accountScopeKeys: ['google:two'] }),
      ]);
      const generateReport = jest.fn(async (_scope: unknown, _deliver: boolean, input: { startDate: string }) => {
        if (input.startDate === '2026-04-22') throw new Error('provider timeout');
      });

      await expect(bootstrapReportHistoryIfNeeded(testScope, generateReport)).resolves.toBe(true);

      expect(generateReport.mock.calls.map(([, , input]) => input.startDate)).toEqual(days.slice(1));
      expect(generateReport).toHaveBeenLastCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, false, {
        startDate: '2026-04-26', endDate: '2026-04-26', disableComparison: true, purpose: 'daily_snapshot',
      });
      expect(mockLogger.warn).toHaveBeenCalledWith('report_history_bootstrap_failed_for_date', {
        userId: 'user-1', date: '2026-04-22', error: expect.any(Error),
      });
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });

    it('collects nothing when the saved accounts are unavailable, although another account is connected', async () => {
      mockPrisma.adAccount.findMany.mockResolvedValue([connected('one', 'RECONNECT_REQUIRED'), connected('two')]);
      const generateReport = jest.fn();

      await expect(bootstrapReportHistoryIfNeeded(testScope, generateReport)).resolves.toBe(false);
      expect(generateReport).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });
  });
});
