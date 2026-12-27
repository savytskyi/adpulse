import prisma from '../../../lib/database';
import { attributionService } from '../../../modules/adPulse/mobileAttribution/attributionService';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    attributionProviderAccount: {
      findMany: jest.fn(),
    },
  },
}));

jest.mock('../../../lib/tokenEncryption', () => ({
  ...jest.requireActual('../../../lib/tokenEncryption'),
  tokenEncryptionService: {
    decrypt: jest.fn(),
  },
}));

describe('AttributionService getOverview', () => {
  const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
  const mockedTokenEncryption = tokenEncryptionService as jest.Mocked<typeof tokenEncryptionService>;
  const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };
  const originalBackendUrl = process.env.BACKEND_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BACKEND_URL = 'https://api.example.com/';
    mockedTokenEncryption.decrypt.mockReturnValue('webhook-secret');
    mockedPrisma.attributionProviderAccount.findMany.mockResolvedValue([
      {
        id: 'account-1',
        provider: 'APPSFLYER',
        status: 'CONNECTED',
        encryptedApiToken: 'encrypted-api-token',
        encryptedWebhookSecret: 'encrypted-webhook-secret',
        accountName: 'AppsFlyer Workspace',
        lastSyncedAt: null,
        connectedAt: null,
        apps: [],
      },
    ] as any);
  });

  afterAll(() => {
    if (originalBackendUrl === undefined) {
      delete process.env.BACKEND_URL;
      return;
    }

    process.env.BACKEND_URL = originalBackendUrl;
  });

  it('builds attribution webhook setup data without decrypting or returning the secret', async () => {
    const overview = await attributionService.getOverview(testScope);

    expect(overview.statuses[0]).toEqual(expect.objectContaining({
      provider: 'appsflyer',
      webhookUrl: 'https://api.example.com/api/ad-pulse/attribution/webhooks/appsflyer/account-1',
      webhookHeaderName: 'x-adpulse-webhook-token',
      hasWebhookSecret: true,
    }));
    expect(overview.statuses[0]).not.toHaveProperty('webhookSecret');
    expect(mockedTokenEncryption.decrypt).not.toHaveBeenCalled();
  });

  it('does not generate localhost attribution webhook URLs when BACKEND_URL is missing', async () => {
    delete process.env.BACKEND_URL;

    const overview = await attributionService.getOverview(testScope);

    expect(overview.statuses[0]).toEqual(expect.objectContaining({
      provider: 'appsflyer',
      webhookUrl: null,
      webhookHeaderName: null,
      hasWebhookSecret: true,
    }));
  });
});
