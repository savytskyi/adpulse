jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    paymentIntegration: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

jest.mock('../../../lib/tokenEncryption', () => ({
  tokenEncryptionService: {
    decrypt: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import { paymentConnectionsService } from '../../../modules/adPulse/payments/paymentConnectionsService';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedTokenEncryption = tokenEncryptionService as jest.Mocked<typeof tokenEncryptionService>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('PaymentConnectionsService', () => {
  const originalBackendUrl = process.env.BACKEND_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BACKEND_URL = 'https://api.example.com';
    mockedPrisma.paymentIntegration.findMany.mockResolvedValue([
      {
        id: 'apple-int-1',
        provider: 'APPLE_IAP',
        status: 'CONNECTED',
        accountName: 'Pulse iOS',
        externalAccountId: 'com.adpulse.ios',
        lastSyncedAt: null,
        connectedAt: null,
        encryptedWebhookSecret: 'encrypted-webhook-secret',
        webhookEndpointId: 'endpoint-token-1',
        metadata: { appName: 'Pulse iOS', bundleId: 'com.adpulse.ios', environment: 'production' },
      },
    ] as any);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValue(null as any);
    mockedPrisma.paymentIntegration.updateMany.mockResolvedValue({ count: 0 } as any);
  });

  afterAll(() => {
    if (originalBackendUrl === undefined) {
      delete process.env.BACKEND_URL;
      return;
    }

    process.env.BACKEND_URL = originalBackendUrl;
  });

  it('queries payment integrations by selected workspace for same-owner isolation', async () => {
    await paymentConnectionsService.getOverview({ userId: 'user-1', workspaceId: 'workspace-2' });

    expect(mockedPrisma.paymentIntegration.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-2',
      }),
    }));
  });

  it('returns payment webhook setup data without decrypting or returning the secret', async () => {
    const overview = await paymentConnectionsService.getOverview(scope);
    const appleStatus = overview.statuses.find((status) => status.provider === 'apple_iap');

    expect(appleStatus).toEqual(expect.objectContaining({
      webhookUrl: 'https://api.example.com/api/ad-pulse/payments/apple-iap/webhook/apple-int-1',
      webhookHeaderName: 'x-adpulse-webhook-token',
      hasWebhookSecret: true,
    }));
    expect(appleStatus).not.toHaveProperty('webhookSecret');
    expect(appleStatus?.webhookUrl).not.toContain('encrypted-webhook-secret');
    expect(mockedTokenEncryption.decrypt).not.toHaveBeenCalled();
  });

  it('creates an endpoint token for legacy mobile integrations before returning a native webhook URL', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([
      {
        id: 'google-int-1',
        provider: 'GOOGLE_PLAY',
        status: 'CONNECTED',
        accountName: 'Pulse Android',
        externalAccountId: 'com.adpulse.android',
        lastSyncedAt: null,
        connectedAt: null,
        encryptedWebhookSecret: 'encrypted-google-secret',
        webhookEndpointId: null,
        metadata: { appName: 'Pulse Android', packageName: 'com.adpulse.android' },
      },
    ] as any);
    mockedPrisma.paymentIntegration.findUnique.mockResolvedValueOnce({
      id: 'google-int-1',
      provider: 'GOOGLE_PLAY',
      status: 'CONNECTED',
      accountName: 'Pulse Android',
      externalAccountId: 'com.adpulse.android',
      lastSyncedAt: null,
      connectedAt: null,
      encryptedWebhookSecret: 'encrypted-google-secret',
      webhookEndpointId: 'generated-endpoint-token',
      metadata: { appName: 'Pulse Android', packageName: 'com.adpulse.android' },
    } as any);

    const overview = await paymentConnectionsService.getOverview(scope);
    const googleStatus = overview.statuses.find((status) => status.provider === 'google_play');

    expect(mockedPrisma.paymentIntegration.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'google-int-1',
        workspaceId: scope.workspaceId,
        webhookEndpointId: null,
      },
      data: {
        webhookEndpointId: expect.any(String),
      },
    });
    expect(googleStatus?.webhookUrl).toBe('https://api.example.com/api/ad-pulse/payments/google-play/webhook/google-int-1');
    expect(googleStatus?.webhookHeaderName).toBe('x-adpulse-webhook-token');
    expect(googleStatus?.webhookUrl).not.toContain('encrypted-google-secret');
    expect(googleStatus?.webhookUrl).not.toContain('generated-endpoint-token');
  });

  it('does not create endpoint tokens during read-only workspace reads', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([
      {
        id: 'google-int-1',
        provider: 'GOOGLE_PLAY',
        status: 'CONNECTED',
        accountName: 'Pulse Android',
        externalAccountId: 'com.adpulse.android',
        lastSyncedAt: null,
        connectedAt: null,
        encryptedWebhookSecret: 'encrypted-google-secret',
        webhookEndpointId: null,
        metadata: { appName: 'Pulse Android', packageName: 'com.adpulse.android' },
      },
    ] as any);

    const overview = await paymentConnectionsService.getOverview(scope, { allowReadMaintenance: false });
    const googleStatus = overview.statuses.find((status) => status.provider === 'google_play');

    expect(mockedPrisma.paymentIntegration.updateMany).not.toHaveBeenCalled();
    expect(mockedPrisma.paymentIntegration.findUnique).not.toHaveBeenCalled();
    expect(googleStatus).toEqual(expect.objectContaining({
      hasWebhookSecret: true,
      webhookHeaderName: null,
      webhookUrl: null,
    }));
  });

  it('returns Paddle webhook setup metadata without exposing the stored secret', async () => {
    mockedPrisma.paymentIntegration.findMany.mockResolvedValueOnce([
      {
        id: 'paddle-int-1',
        provider: 'PADDLE',
        status: 'CONNECTED',
        accountName: 'Paddle (sandbox)',
        externalAccountId: 'sandbox',
        lastSyncedAt: null,
        connectedAt: null,
        encryptedWebhookSecret: 'encrypted-paddle-secret',
        webhookEndpointId: null,
        metadata: { environment: 'sandbox' },
      },
    ] as any);

    const overview = await paymentConnectionsService.getOverview(scope);
    const paddleStatus = overview.statuses.find((status) => status.provider === 'paddle');

    expect(paddleStatus).toEqual(expect.objectContaining({
      provider: 'paddle',
      accountName: 'Paddle (sandbox)',
      appIdentifier: 'sandbox',
      appIdentifierLabel: 'Environment',
      environment: 'sandbox',
      webhookUrl: 'https://api.example.com/api/ad-pulse/payments/paddle/webhook/paddle-int-1',
      webhookHeaderName: 'Paddle-Signature',
      hasWebhookSecret: true,
      supportsSync: true,
    }));
    expect(paddleStatus).not.toHaveProperty('webhookSecret');
    expect(paddleStatus?.webhookUrl).not.toContain('encrypted-paddle-secret');
  });
});
