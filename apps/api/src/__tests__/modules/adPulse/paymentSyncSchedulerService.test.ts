jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    paymentIntegration: {
      findMany: jest.fn(),
    },
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn(),
  workspaceSubscriptionMaintenanceOptions: {
    refreshPastDue: true,
  },
}));

jest.mock('../../../modules/adPulse/payments/stripePaymentService', () => ({
  stripePaymentService: { syncRecent: jest.fn() },
}));

jest.mock('../../../modules/adPulse/payments/shopifyPaymentService', () => ({
  shopifyPaymentService: { syncRecent: jest.fn() },
}));

jest.mock('../../../modules/adPulse/payments/paddlePaymentService', () => ({
  paddlePaymentService: { syncRecent: jest.fn() },
}));

jest.mock('../../../modules/adPulse/payments/wayForPayPaymentService', () => ({
  wayForPayPaymentService: { syncRecent: jest.fn() },
}));

import { logger } from '../../../lib/logger';
import prisma from '../../../lib/database';
import { getProviderSignal } from '../../../lib/providerRequests';
import { wayForPayPaymentService } from '../../../modules/adPulse/payments/wayForPayPaymentService';
import { PaymentSyncSchedulerService } from '../../../modules/adPulse/scheduling/paymentSyncSchedulerService';
import { hasActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedLogger = logger as jest.Mocked<typeof logger>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedHasActiveWorkspaceSubscription = hasActiveWorkspaceSubscription as jest.MockedFunction<typeof hasActiveWorkspaceSubscription>;

describe('PaymentSyncSchedulerService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.clearAllTimers();
    delete process.env.AD_PULSE_PAYMENT_SYNC_ENABLED;
    delete process.env.AD_PULSE_PAYMENT_SYNC_INTERVAL_MS;
    delete process.env.AD_PULSE_SCHEDULER_INTERVAL_MS;
    delete process.env.AD_PULSE_PAYMENT_RECENT_SYNC_DAYS;
    mockedPrisma.paymentIntegration.findMany.mockResolvedValue([] as any);
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('syncs recent payments and logs the completed run', async () => {
    process.env.AD_PULSE_PAYMENT_RECENT_SYNC_DAYS = '10';
    const stripeSync = jest.fn().mockResolvedValue(undefined);
    const paddleSync = jest.fn().mockResolvedValue(undefined);
    mockedPrisma.paymentIntegration.findMany
      .mockResolvedValueOnce([
        { id: 'stripe-integration-1', userId: 'user-1', workspaceId: 'workspace-1' },
        { id: 'stripe-demo', userId: 'user-demo', workspaceId: 'workspace-demo', metadata: { source: 'local_mock_data' } },
      ] as any)
      .mockResolvedValueOnce([{ id: 'paddle-integration-1', userId: 'user-2', workspaceId: 'workspace-2' }] as any);
    const service = new PaymentSyncSchedulerService([
      { label: 'stripe', provider: 'STRIPE', syncRecent: stripeSync },
      { label: 'paddle', provider: 'PADDLE', syncRecent: paddleSync },
    ]);

    const result = await service.runPendingSyncs();

    expect(result).toEqual(['stripe-integration-1', 'paddle-integration-1']);
    expect(mockedPrisma.paymentIntegration.findMany).toHaveBeenCalledWith({
      where: { provider: 'STRIPE', status: 'CONNECTED' },
      select: { id: true, userId: true, workspaceId: true, metadata: true },
    });
    expect(mockedPrisma.paymentIntegration.findMany).toHaveBeenCalledWith({
      where: { provider: 'PADDLE', status: 'CONNECTED' },
      select: { id: true, userId: true, workspaceId: true, metadata: true },
    });
    expect(stripeSync).toHaveBeenCalledTimes(1);
    expect(stripeSync).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, 10);
    expect(paddleSync).toHaveBeenCalledWith({ userId: 'user-2', workspaceId: 'workspace-2' }, 10);
    expect(mockedLogger.info).toHaveBeenCalledWith('payment_sync_scheduler_completed', expect.objectContaining({
      stage: 'payment_sync',
      outcome: 'complete',
      completeCount: 2,
      failedCount: 0,
    }));
  });

  it('skips inactive subscriptions and continues after provider sync failures', async () => {
    const stripeSync = jest.fn().mockRejectedValue(new Error('stripe down'));
    const shopifySync = jest.fn().mockResolvedValue(undefined);
    mockedPrisma.paymentIntegration.findMany
      .mockResolvedValueOnce([{ id: 'stripe-integration-1', userId: 'user-1', workspaceId: 'workspace-1' }] as any)
      .mockResolvedValueOnce([{ id: 'shopify-integration-1', userId: 'user-2', workspaceId: 'workspace-2' }] as any)
      .mockResolvedValueOnce([{ id: 'paddle-integration-1', userId: 'user-3', workspaceId: 'workspace-3' }] as any);
    mockedHasActiveWorkspaceSubscription
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const service = new PaymentSyncSchedulerService([
      { label: 'stripe', provider: 'STRIPE', syncRecent: stripeSync },
      { label: 'shopify', provider: 'SHOPIFY', syncRecent: shopifySync },
      { label: 'paddle', provider: 'PADDLE', syncRecent: jest.fn() },
    ]);

    const result = await service.runPendingSyncs();

    expect(result).toEqual(['shopify-integration-1']);
    expect(mockedLogger.error).toHaveBeenCalledWith('payment_sync_scheduler_provider_sync_failed', expect.objectContaining({
      paymentIntegrationId: 'stripe-integration-1',
      provider: 'stripe',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      error: expect.any(Error),
    }));
    expect(mockedLogger.info).toHaveBeenCalledWith('payment_sync_scheduler_skipped_inactive_subscription', {
      paymentIntegrationId: 'paddle-integration-1',
      provider: 'paddle',
      userId: 'user-3',
      workspaceId: 'workspace-3',
    });
  });

  it('does not start polling when disabled', async () => {
    process.env.AD_PULSE_PAYMENT_SYNC_ENABLED = 'false';
    const executionCoordinator = jest.fn();
    const service = new PaymentSyncSchedulerService([{ label: 'stripe', provider: 'STRIPE', syncRecent: jest.fn() }], executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(executionCoordinator).not.toHaveBeenCalled();
  });

  it('uses the production WayForPay route and skips ineligible workspaces', async () => {
    mockedPrisma.paymentIntegration.findMany.mockImplementation(async (args) => args?.where?.provider === 'WAYFORPAY' ? [
      { id: 'eligible', userId: 'owner-1', workspaceId: 'workspace-1' },
      { id: 'ineligible', userId: 'owner-2', workspaceId: 'workspace-2' },
    ] as any : []);
    mockedHasActiveWorkspaceSubscription.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const sync = jest.mocked(wayForPayPaymentService.syncRecent);

    await expect(new PaymentSyncSchedulerService().runPendingSyncs()).resolves.toEqual(['eligible']);
    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledWith(
      { id: 'workspace-2', ownerUserId: 'owner-2' }, { refreshPastDue: true, purpose: 'import', provider: 'wayforpay' },
    );
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith({ userId: 'owner-1', workspaceId: 'workspace-1' }, expect.any(Number));
  });

  it('aborts the provider request and stops subsequent work after lease loss', async () => {
    const controller = new AbortController();
    const reason = new Error('scheduler lease lost');
    const wayForPay = jest.fn(async () => {
      expect(getProviderSignal()).toBe(controller.signal);
      controller.abort(reason);
    });
    const stripe = jest.fn();
    const service = new PaymentSyncSchedulerService([
      { label: 'wayforpay', provider: 'WAYFORPAY', syncRecent: wayForPay },
      { label: 'stripe', provider: 'STRIPE', syncRecent: stripe },
    ]);
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([
      { id: 'first', userId: 'owner', workspaceId: 'workspace-1' },
    ] as any);

    await expect(service.runPendingSyncs(controller.signal)).rejects.toBe(reason);
    expect(wayForPay).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.paymentIntegration.findMany).toHaveBeenCalledTimes(1);
    expect(stripe).not.toHaveBeenCalled();
    expect(mockedLogger.info).not.toHaveBeenCalledWith('payment_sync_scheduler_completed', expect.anything());
  });

  it('runs once immediately when started', async () => {
    process.env.AD_PULSE_PAYMENT_SYNC_INTERVAL_MS = '1000';
    const syncRecent = jest.fn().mockResolvedValue(undefined);
    mockedPrisma.paymentIntegration.findMany.mockResolvedValue([{ id: 'integration-1', userId: 'user-1', workspaceId: 'workspace-1' }] as any);
    const executionCoordinator = jest.fn().mockImplementation(async (_lockKey, task) => ({
      executed: true,
      result: await task(),
    }));
    const service = new PaymentSyncSchedulerService([{ label: 'stripe', provider: 'STRIPE', syncRecent }], executionCoordinator);

    service.start();
    await Promise.resolve();
    await service.stop();

    expect(executionCoordinator).toHaveBeenCalledTimes(1);
    expect(syncRecent).toHaveBeenCalledTimes(1);
  });

  it('skips a run when another instance already holds the scheduler lock', async () => {
    process.env.AD_PULSE_PAYMENT_SYNC_INTERVAL_MS = '1000';
    const syncRecent = jest.fn();
    const executionCoordinator = jest.fn().mockResolvedValue({
      executed: false,
      result: null,
    });
    const service = new PaymentSyncSchedulerService([{ label: 'stripe', provider: 'STRIPE', syncRecent }], executionCoordinator);

    service.start();
    await jest.advanceTimersByTimeAsync(1000);

    expect(syncRecent).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('payment_sync_scheduler_skipped_lock_not_acquired');
  });
});
