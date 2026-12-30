jest.mock('../../../lib/database', () => ({
  user: { findUnique: jest.fn() },
  notificationChannel: { findMany: jest.fn() },
  reportConfig: { findUnique: jest.fn() },
  operatorAlertState: { findUnique: jest.fn(), upsert: jest.fn() },
  workspace: { findFirst: jest.fn() },
}));

jest.mock('../../../lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import * as extensions from '../../../serverExtension';
import type { DailyInsight } from '../insights/types';
import { isWithinQuietHours, OperatorAlertService, type OperatorAlertConfig, type OperatorAlertSnapshotContext } from './operatorAlertService';

const mockedPrisma = prisma as any;
const mockedLogger = logger as jest.Mocked<typeof logger>;

function buildConfig(overrides: Partial<OperatorAlertConfig> = {}): OperatorAlertConfig {
  return {
    userId: 'user-1',
    workspaceId: 'workspace-1',
    timezone: 'UTC',
    deliveryChannels: ['TELEGRAM'],
    urgentAlertsEnabled: true,
    quietHoursStart: null,
    quietHoursEnd: null,
    minimumSeverity: 'high',
    weakSignalAlertsEnabled: false,
    ...overrides,
  };
}

function buildInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'waste-1',
    type: 'wasted_spend',
    severity: 'high',
    score: 94,
    confidence: 0.9,
    evidenceStrength: 'strong',
    decisionReadiness: 'actionable',
    actionability: 'act',
    priority: { confidenceLevel: 'high' } as any,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth',
    whatHappened: 'Spend continued without conversions.',
    why: 'Traffic did not convert.',
    action: 'Pause this campaign.',
    metrics: {
      spend: { current: 180, baseline: 120, deltaPercentage: 50, comparison: 'previous_window' },
      clicks: { current: 120, baseline: 90, deltaPercentage: 33, comparison: 'previous_window' },
      conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' },
      revenue: { current: 0, baseline: 400, deltaPercentage: -100, comparison: 'previous_window' },
    },
    context: {
      primaryGoal: 'purchases',
      funnelType: 'ecommerce',
      attributionQuality: 'strong',
      lifecycleStage: 'stable',
      spendTier: 'medium',
      evidenceQuality: 'strong',
      recommendationStrengthCap: 'urgent_action',
      conversionQualityTier: 'purchase',
      conversionStrength: 'hard',
      deliveryStatus: 'enabled',
    },
    ...overrides,
  };
}

function buildSnapshotContext(overrides: Partial<OperatorAlertSnapshotContext> = {}): OperatorAlertSnapshotContext {
  return {
    range: { start: '2026-04-10', end: '2026-04-10' },
    reportRunId: 'run-1',
    snapshot: {
      insights: [buildInsight()],
      anomalies: [],
      paymentsReport: null,
      reportSummary: null,
      comparisonSummary: null,
    },
    ...overrides,
  };
}

function buildService() {
  const telegramService = { sendNotification: jest.fn().mockResolvedValue({ delivered: true }) };
  const emailService = { sendAdPulseOperatorEmail: jest.fn().mockResolvedValue(true) };
  const slackNotificationService = { sendMessage: jest.fn().mockResolvedValue({ delivered: true }) };
  const service = new OperatorAlertService(
    mockedPrisma as any,
    telegramService as any,
    emailService as any,
    slackNotificationService as any,
  );

  return { emailService, service, slackNotificationService, telegramService };
}

describe('OperatorAlertService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://app.example.com';
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { type: 'TELEGRAM', status: 'CONNECTED', address: '123' },
    ] as any);
    mockedPrisma.user.findUnique.mockResolvedValue({ email: 'ops@example.com' } as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(buildConfig() as any);
    mockedPrisma.operatorAlertState.findUnique.mockResolvedValue(null as any);
    mockedPrisma.operatorAlertState.upsert.mockResolvedValue({} as any);
    mockedPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user-1' } as any);
  });

  afterEach(() => {
    delete process.env.FRONTEND_URL;
    delete process.env.AD_PULSE_OPERATOR_ALERT_COOLDOWN_HOURS;
  });

  it('detects quiet hours including overnight windows', () => {
    expect(isWithinQuietHours({
      now: new Date('2026-04-10T23:30:00.000Z'),
      timezone: 'UTC',
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    })).toBe(true);
    expect(isWithinQuietHours({
      now: new Date('2026-04-10T12:30:00.000Z'),
      timezone: 'UTC',
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    })).toBe(false);
  });

  it('does not evaluate or deliver alerts during quiet hours', async () => {
    const { service, telegramService } = buildService();

    const result = await service.runForUser(buildConfig({
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    }), buildSnapshotContext(), new Date('2026-04-10T23:00:00.000Z'));

    expect(result).toEqual({ alerts: [], deliveredChannels: [] });
    expect(mockedPrisma.notificationChannel.findMany).not.toHaveBeenCalled();
    expect(telegramService.sendNotification).not.toHaveBeenCalled();
  });

  it('sends grouped alerts once from the provided snapshot, then suppresses the same fingerprint', async () => {
    const { service, telegramService } = buildService();

    const firstResult = await service.runForUser(buildConfig(), buildSnapshotContext(), new Date('2026-04-10T12:00:00.000Z'));
    const savedFingerprint = (mockedPrisma.operatorAlertState.upsert.mock.calls[0][0] as any).create.lastFingerprint;

    expect(firstResult.alerts).toHaveLength(1);
    expect(firstResult.deliveredChannels).toEqual(['telegram']);
    expect(telegramService.sendNotification).toHaveBeenCalledWith(
      { userId: 'user-1', workspaceId: 'workspace-1' },
      expect.stringContaining('Link to Insights/Reports: https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-10&runId=run-1'),
    );
    expect(telegramService.sendNotification).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, expect.stringContaining('What happened:'));
    expect(mockedPrisma.operatorAlertState.upsert).toHaveBeenCalledTimes(1);

    mockedPrisma.operatorAlertState.findUnique.mockResolvedValue({
      lastFingerprint: savedFingerprint,
      cooldownUntil: new Date('2026-04-11T12:00:00.000Z'),
    } as any);

    const secondResult = await service.runForUser(buildConfig(), buildSnapshotContext(), new Date('2026-04-10T13:00:00.000Z'));

    expect(secondResult).toEqual({ alerts: [], deliveredChannels: [] });
    expect(telegramService.sendNotification).toHaveBeenCalledTimes(1);
  });

  describe('with an extension that has its own alerts', () => {
    const now = new Date('2026-04-10T23:00:00.000Z');
    const install = (takeOperatorAlerts: extensions.ServerExtension['takeOperatorAlerts']) => (
      jest.spyOn(extensions, 'serverExtension').mockReturnValue({ ...extensions.communityExtension, takeOperatorAlerts }));
    afterEach(() => jest.restoreAllMocks());

    it('hands over every finding, also in quiet hours, and sends nothing itself', async () => {
      const take = jest.fn().mockResolvedValue(true);
      install(take);
      const { service, telegramService } = buildService();
      await service.runForUser(buildConfig({ quietHoursStart: '22:00', quietHoursEnd: '07:00' }), buildSnapshotContext(), now);
      await service.runForUser(buildConfig(), buildSnapshotContext({ snapshot: { insights: [] } }), now);
      expect(take.mock.calls).toEqual([
        [{ workspace: { id: 'workspace-1', ownerUserId: 'user-1' }, range: { start: '2026-04-10', end: '2026-04-10' }, reportRunId: 'run-1', candidates: [expect.objectContaining({ ruleKey: 'wasted_spend' })] }],
        [expect.objectContaining({ candidates: [] })],
      ]);
      expect(telegramService.sendNotification).not.toHaveBeenCalled();
      expect(mockedPrisma.operatorAlertState.upsert).not.toHaveBeenCalled();
    });

    it('sends as before when the extension leaves the workspace alone or fails', async () => {
      const take = jest.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('down'));
      install(take);
      const { service, telegramService } = buildService();
      await service.runForUser(buildConfig(), buildSnapshotContext(), now);
      await service.runForUser(buildConfig(), buildSnapshotContext(), now);
      expect(telegramService.sendNotification).toHaveBeenCalledTimes(2);
    });

    it('does not ask when urgent alerts are off', async () => {
      const take = jest.fn();
      install(take);
      await buildService().service.runForUser(buildConfig({ urgentAlertsEnabled: false }), buildSnapshotContext(), now);
      expect(take).not.toHaveBeenCalled();
    });
  });

  it('uses per-alert cooldowns unless a global cooldown is configured', async () => {
    const { service } = buildService();

    await service.runForUser(buildConfig(), buildSnapshotContext(), new Date('2026-04-10T12:00:00.000Z'));
    const firstUpsert = mockedPrisma.operatorAlertState.upsert.mock.calls[0][0] as any;
    expect(firstUpsert.create.cooldownUntil).toEqual(new Date('2026-04-12T12:00:00.000Z'));

    process.env.AD_PULSE_OPERATOR_ALERT_COOLDOWN_HOURS = '6';
    mockedPrisma.operatorAlertState.findUnique.mockResolvedValue(null as any);
    mockedPrisma.operatorAlertState.upsert.mockClear();

    await service.runForUser(buildConfig(), buildSnapshotContext({ reportRunId: 'run-2' }), new Date('2026-04-10T12:00:00.000Z'));
    const secondUpsert = mockedPrisma.operatorAlertState.upsert.mock.calls[0][0] as any;
    expect(secondUpsert.create.cooldownUntil).toEqual(new Date('2026-04-10T18:00:00.000Z'));
  });

  it('continues delivering urgent alerts through other channels when one channel fails', async () => {
    const { emailService, service, slackNotificationService, telegramService } = buildService();
    const telegramError = new Error('telegram unavailable');
    telegramService.sendNotification.mockRejectedValue(telegramError);
    mockedPrisma.notificationChannel.findMany.mockResolvedValue([
      { type: 'TELEGRAM', status: 'CONNECTED', address: '123' },
      { type: 'SLACK', status: 'CONNECTED', address: 'C123' },
    ] as any);

    const result = await service.runForUser(buildConfig({
      deliveryChannels: ['TELEGRAM', 'SLACK', 'EMAIL'],
    }), buildSnapshotContext(), new Date('2026-04-10T12:00:00.000Z'));

    expect(result.deliveredChannels).toEqual(['slack', 'email']);
    expect(slackNotificationService.sendMessage).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, expect.stringContaining('AdPulse urgent alert'));
    expect(emailService.sendAdPulseOperatorEmail).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      to: 'ops@example.com',
    }));
    expect(mockedPrisma.operatorAlertState.upsert).toHaveBeenCalledTimes(1);
    expect(mockedLogger.error).toHaveBeenCalledWith('operator_alert_delivery_channel_failed', {
      userId: 'user-1',
      channel: 'telegram',
      error: telegramError,
    });
  });

  it('loads alert config and evaluates a generated snapshot without querying report or provider data', async () => {
    const { service, telegramService } = buildService();

    const result = await service.runForGeneratedSnapshot({
      scope: { userId: 'user-1', workspaceId: 'workspace-1' },
      ...buildSnapshotContext(),
    }, new Date('2026-04-10T12:00:00.000Z'));

    expect(result.alerts).toHaveLength(1);
    expect(mockedPrisma.reportConfig.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: 'workspace-1' },
    }));
    expect(telegramService.sendNotification).toHaveBeenCalledTimes(1);
  });

  it('does not deliver when the generated snapshot only contains weak signals', async () => {
    const { service, telegramService } = buildService();

    const result = await service.runForUser(buildConfig({ weakSignalAlertsEnabled: true }), buildSnapshotContext({
      snapshot: {
        insights: [buildInsight({
          confidence: 0.45,
          evidenceStrength: 'weak',
          decisionReadiness: 'too_early',
          actionability: 'watch',
          isProvisional: true,
        })],
      },
    }), new Date('2026-04-10T12:00:00.000Z'));

    expect(result).toEqual({ alerts: [], deliveredChannels: [] });
    expect(telegramService.sendNotification).not.toHaveBeenCalled();
  });
});
