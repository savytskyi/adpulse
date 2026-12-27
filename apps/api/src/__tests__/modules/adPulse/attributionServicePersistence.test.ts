const mockTx = {
  attributionApp: {
    findFirst: jest.fn(),
    create: jest.fn(),
  },
  attributionTouchpoint: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  attributionEvent: {
    upsert: jest.fn(),
  },
  attributionCohort: {
    upsert: jest.fn(),
  },
  attributionLink: {
    upsert: jest.fn(),
  },
};

const mockPrisma = {
  $transaction: jest.fn(),
  attributionProviderAccount: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
};

const mockParseConnectionInput = jest.fn();
const mockProviderSync = jest.fn();
const mockParseWebhookPayload = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/mobileAttribution/providers', () => {
  const actual = jest.requireActual('../../../modules/adPulse/mobileAttribution/providers');

  return {
    ...actual,
    getAttributionProvider: jest.fn(() => ({
      provider: 'appsflyer',
      parseConnectionInput: mockParseConnectionInput,
      sync: mockProviderSync,
      parseWebhookPayload: mockParseWebhookPayload,
    })),
  };
});

import { AttributionService } from '../../../modules/adPulse/mobileAttribution/attributionService';
import { AttributionProviderReconnectRequiredError } from '../../../modules/adPulse/mobileAttribution/providers';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';

const tokenEncryptionService = new TokenEncryptionService();
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildDbApp(overrides: Record<string, unknown> = {}) {
  return {
    id: 'app-existing',
    userId: 'user-1',
    workspaceId: 'workspace-1',
    attributionProviderAccountId: 'account-1',
    provider: 'APPSFLYER',
    externalAppId: 'existing-app',
    name: 'Existing App',
    appPlatform: 'IOS',
    bundleId: null,
    appStoreId: null,
    timezone: null,
    currency: 'USD',
    isSelected: true,
    metadata: null,
    ...overrides,
  };
}

function buildProviderAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: 'account-1',
    userId: 'user-1',
    workspaceId: 'workspace-1',
    provider: 'APPSFLYER',
    status: 'CONNECTED',
    externalAccountId: 'af-account-1',
    accountName: 'AppsFlyer Workspace',
    encryptedApiToken: tokenEncryptionService.encrypt('api-token'),
    encryptedWebhookSecret: tokenEncryptionService.encrypt('webhook-secret'),
    metadata: { region: 'eu' },
    apps: [buildDbApp()],
    ...overrides,
  };
}

describe('AttributionService persistence and webhooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key';

    mockPrisma.$transaction.mockImplementation(async (operation: unknown) => {
      if (Array.isArray(operation)) {
        return Promise.all(operation);
      }

      return (operation as (tx: typeof mockTx) => Promise<unknown>)(mockTx);
    });
    mockPrisma.attributionProviderAccount.findFirst.mockResolvedValue(buildProviderAccount());
    mockPrisma.attributionProviderAccount.findUnique.mockResolvedValue(buildProviderAccount());
    mockPrisma.attributionProviderAccount.update.mockResolvedValue({ id: 'account-1' });
    mockTx.attributionApp.findFirst.mockResolvedValue(null);
    mockTx.attributionApp.create.mockResolvedValue(buildDbApp({
      id: 'app-created',
      externalAppId: 'new-app',
      name: 'new-app',
      appPlatform: 'IOS',
    }));
    mockTx.attributionTouchpoint.findFirst.mockResolvedValue(null);
    mockTx.attributionTouchpoint.create.mockResolvedValue({ id: 'touchpoint-1' });
    mockTx.attributionTouchpoint.update.mockResolvedValue({ id: 'touchpoint-1' });
    mockTx.attributionEvent.upsert.mockResolvedValue({ id: 'event-1' });
    mockTx.attributionCohort.upsert.mockResolvedValue({ id: 'cohort-1' });
    mockTx.attributionLink.upsert.mockResolvedValue({ id: 'link-1' });
    mockProviderSync.mockResolvedValue({ events: [], cohorts: [], links: [] });
    mockParseWebhookPayload.mockResolvedValue({ events: [], cohorts: [], links: [] });
  });

  it('rejects attribution webhooks before parsing payloads when the shared secret does not match', async () => {
    await expect(new AttributionService().handleWebhook('appsflyer', 'account-1', 'wrong-secret', { event: 'install' }))
      .rejects.toThrow('Invalid attribution webhook token');

    expect(mockParseWebhookPayload).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.attributionProviderAccount.update).not.toHaveBeenCalled();
  });

  it('persists webhook events, cohorts, and links with normalized fields and auto-created apps', async () => {
    const payload = { body: 'raw-provider-payload' };
    const occurredAt = new Date('2026-04-10T14:35:00.000Z');
    const cohortDate = new Date('2026-04-10T00:00:00.000Z');
    mockParseWebhookPayload.mockResolvedValue({
      events: [
        {
          provider: 'appsflyer',
          ingestionSource: 'push_api',
          dedupeKey: 'event-dedupe-1',
          appExternalId: 'new-app',
          eventType: 'purchase',
          eventName: ' trial_started ',
          occurredAt,
          userProviderId: ' provider-user-1 ',
          customerUserId: ' customer-1 ',
          mediaSource: ' meta ',
          campaignName: ' Launch Campaign ',
          campaignId: ' camp-1 ',
          adsetName: ' Prospecting ',
          adsetId: ' adset-1 ',
          countryCode: 'us',
          appPlatform: 'ios',
          attributionType: 'non_organic',
          revenue: 9.99,
          currency: 'usd',
          deepLinkUrl: 'https://example.test/deep-link',
          externalLinkId: 'link-1',
          externalEventId: 'provider-event-1',
          rawPayload: { raw: 'event' },
        },
      ],
      cohorts: [
        {
          provider: 'appsflyer',
          dedupeKey: 'cohort-dedupe-1',
          appExternalId: 'new-app',
          cohortDate,
          retentionDay: 7,
          mediaSource: ' meta ',
          campaignName: ' Launch Campaign ',
          campaignId: ' camp-1 ',
          countryCode: 'ua',
          appPlatform: 'android',
          installs: 10,
          purchasers: 2,
          revenue: 19.5,
          currency: 'usd',
          retentionRate: 0.2,
          ltv: 1.95,
          rawPayload: { raw: 'cohort' },
        },
      ],
      links: [
        {
          provider: 'appsflyer',
          appExternalId: 'existing-app',
          externalLinkId: 'link-1',
          url: 'https://example.test/link',
          linkType: 'deep_link',
          name: 'Launch link',
          mediaSource: 'meta',
          campaignName: 'Launch Campaign',
          campaignId: 'camp-1',
          rawPayload: { raw: 'link' },
        },
      ],
    });

    const result = await new AttributionService().handleWebhook('appsflyer', 'account-1', 'webhook-secret', payload);

    expect(mockParseWebhookPayload).toHaveBeenCalledWith(expect.objectContaining({
      account: expect.objectContaining({
        apiToken: 'api-token',
        webhookSecret: 'webhook-secret',
      }),
      apps: [expect.objectContaining({ externalAppId: 'existing-app' })],
    }), payload);
    expect(mockTx.attributionApp.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        attributionProviderAccountId: 'account-1',
        provider: 'APPSFLYER',
        externalAppId: 'new-app',
        name: 'new-app',
        appPlatform: 'IOS',
        isSelected: true,
      }),
    });
    expect(mockTx.attributionTouchpoint.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'workspace-1',
        attributionAppId: 'app-created',
        mediaSource: 'meta',
        campaignId: 'camp-1',
        adsetId: 'adset-1',
        countryCode: 'US',
        attributionType: 'NON_ORGANIC',
        metadata: { ingestionSource: 'push_api' },
      }),
    });
    expect(mockTx.attributionEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_dedupeKey: {
          workspaceId: 'workspace-1',
          dedupeKey: 'event-dedupe-1',
        },
      },
      create: expect.objectContaining({
        workspaceId: 'workspace-1',
        attributionAppId: 'app-created',
        attributionTouchpointId: 'touchpoint-1',
        provider: 'APPSFLYER',
        eventType: 'PURCHASE',
        eventName: 'trial_started',
        eventDate: new Date('2026-04-10T00:00:00.000Z'),
        userProviderId: 'provider-user-1',
        customerUserId: 'customer-1',
        mediaSource: 'meta',
        campaignName: 'Launch Campaign',
        campaignId: 'camp-1',
        countryCode: 'US',
        appPlatform: 'IOS',
        attributionType: 'NON_ORGANIC',
        revenue: 9.99,
        currency: 'USD',
        rawPayload: { raw: 'event' },
      }),
    }));
    expect(mockTx.attributionCohort.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_dedupeKey: {
          workspaceId: 'workspace-1',
          dedupeKey: 'cohort-dedupe-1',
        },
      },
      create: expect.objectContaining({
        workspaceId: 'workspace-1',
        attributionAppId: 'app-created',
        provider: 'APPSFLYER',
        cohortDate,
        retentionDay: 7,
        countryCode: 'UA',
        appPlatform: 'ANDROID',
        installs: 10,
        purchasers: 2,
        revenue: 19.5,
        currency: 'USD',
        retentionRate: 0.2,
        ltv: 1.95,
        rawPayload: { raw: 'cohort' },
      }),
    }));
    expect(mockTx.attributionLink.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        attributionProviderAccountId_externalLinkId: {
          attributionProviderAccountId: 'account-1',
          externalLinkId: 'link-1',
        },
      },
      create: expect.objectContaining({
        workspaceId: 'workspace-1',
        attributionAppId: 'app-existing',
        provider: 'APPSFLYER',
        url: 'https://example.test/link',
        linkType: 'deep_link',
        metadata: { raw: 'link' },
      }),
    }));
    expect(mockPrisma.attributionProviderAccount.update).toHaveBeenCalledWith({
      where: { id: 'account-1' },
      data: expect.objectContaining({
        status: 'CONNECTED',
        reconnectRequiredAt: null,
        lastSyncedAt: expect.any(Date),
      }),
    });
    expect(result).toEqual({
      accepted: true,
      provider: 'appsflyer',
      eventCount: 1,
      cohortCount: 1,
      linkCount: 1,
    });
  });

  it('marks provider accounts reconnect-required when pull sync authentication is rejected', async () => {
    const reconnectError = new AttributionProviderReconnectRequiredError('AppsFlyer token was rejected');
    mockPrisma.attributionProviderAccount.findUnique.mockResolvedValue(buildProviderAccount({
      apps: [
        buildDbApp({ id: 'selected-app', externalAppId: 'selected-app', isSelected: true }),
        buildDbApp({ id: 'unselected-app', externalAppId: 'unselected-app', isSelected: false }),
      ],
    }));
    mockProviderSync.mockRejectedValue(reconnectError);

    await expect(new AttributionService().syncProvider(testScope, 'appsflyer', {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      pullCohorts: false,
      pullLinks: true,
    })).rejects.toBe(reconnectError);

    expect(mockProviderSync).toHaveBeenCalledWith(expect.objectContaining({
      account: expect.objectContaining({ apiToken: 'api-token' }),
      apps: [expect.objectContaining({ externalAppId: 'selected-app' })],
    }), {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      pullEvents: true,
      pullCohorts: false,
      pullLinks: true,
    });
    expect(mockPrisma.attributionProviderAccount.update).toHaveBeenCalledWith({
      where: { id: 'account-1' },
      data: {
        status: 'RECONNECT_REQUIRED',
        reconnectRequiredAt: expect.any(Date),
      },
    });
  });
});
