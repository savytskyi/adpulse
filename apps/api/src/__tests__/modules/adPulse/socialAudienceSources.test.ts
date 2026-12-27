const mockPrisma = {
  socialAudienceAuthConnection: {
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  socialAudienceConnection: {
    findMany: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn(),
  },
  $transaction: jest.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
};
const mockAssertActiveSubscription = jest.fn();
const mockLoggerWarn = jest.fn();
const mockConnectSelectedAudienceSources = jest.fn();

jest.mock('../../../modules/adPulse/lifecycle/providerDisconnect', () => ({
  // The real transaction, revocation and scheduling run in integration/dataLifecycle.test.ts.
  disconnectProviderAccess: jest.fn(async (_workspaceId: string, _provider: string, clear: (tx: unknown) => Promise<unknown>) => {
    const database = jest.requireMock('../../../lib/database');
    await clear(database.default ?? database);
    return [];
  }),
}));
jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: mockAssertActiveSubscription,
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: mockLoggerWarn,
  },
}));

jest.mock('../../../modules/adPulse/conversations/messagingSubscriptionService', () => ({
  messagingSubscriptionService: {
    connectSelectedAudienceSources: mockConnectSelectedAudienceSources,
  },
}));

import { SocialAudienceService } from '../../../modules/adPulse/socialAudience/socialAudienceService';
import { getAudienceProviderStatus } from '../../../modules/adPulse/socialAudience/connectionsOverview';

const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('social audience sources', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
    };
    process.env.AD_PULSE_META_APP_ID = 'meta-client-id';
    process.env.AD_PULSE_META_APP_SECRET = 'meta-client-secret';
    process.env.AD_PULSE_DISCORD_CLIENT_ID = 'discord-client-id';
    process.env.AD_PULSE_DISCORD_CLIENT_SECRET = 'discord-client-secret';
    process.env.AD_PULSE_DISCORD_BOT_TOKEN = 'discord-bot-token';
    process.env.AD_PULSE_SLACK_CLIENT_ID = 'slack-client-id';
    process.env.AD_PULSE_SLACK_CLIENT_SECRET = 'slack-client-secret';
    process.env.AD_PULSE_SLACK_SIGNING_SECRET = 'slack-signing-secret';
    process.env.AD_PULSE_YOUTUBE_CLIENT_ID = 'youtube-client-id';
    process.env.AD_PULSE_YOUTUBE_CLIENT_SECRET = 'youtube-client-secret';
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(0);
    mockPrisma.$transaction.mockImplementation(async (operations: Array<Promise<unknown>>) => Promise.all(operations));
    mockConnectSelectedAudienceSources.mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = {
      ...originalEnv,
    };
  });

  it('aggregates audience source rows into provider statuses and source response metadata', async () => {
    const olderSync = new Date('2026-04-10T10:00:00.000Z');
    const newerSync = new Date('2026-04-12T10:00:00.000Z');
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { provider: 'meta', status: 'CONNECTED' },
      { provider: 'youtube', status: 'RECONNECT_REQUIRED' },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'fb-page-1',
        provider: 'FACEBOOK_PAGE',
        externalAccountId: 'page-1',
        externalAccountName: 'Main Page',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: olderSync,
        metadata: { category: 'education' },
      },
      {
        id: 'fb-page-2',
        provider: 'FACEBOOK_PAGE',
        externalAccountId: 'page-2',
        externalAccountName: 'Backup Page',
        isSelected: false,
        status: 'RECONNECT_REQUIRED',
        lastSyncedAt: newerSync,
        metadata: {},
      },
      {
        id: 'slack-1',
        provider: 'SLACK',
        externalAccountId: 'C123',
        externalAccountName: '#announcements',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: [],
      },
    ]);

    const result = await new SocialAudienceService().getOverview(testScope);
    const facebookStatus = result.statuses.find((status) => status.provider === 'facebook_page');
    const youtubeStatus = result.statuses.find((status) => status.provider === 'youtube');

    expect(facebookStatus).toEqual(expect.objectContaining({
      label: 'Facebook Pages',
      status: 'RECONNECT_REQUIRED',
      isConfigured: true,
      availableCount: 2,
      selectedCount: 1,
      lastSyncedAt: newerSync.toISOString(),
    }));
    expect(youtubeStatus).toEqual(expect.objectContaining({
      status: 'RECONNECT_REQUIRED',
      availableCount: 0,
      selectedCount: 0,
      isConfigured: true,
    }));
    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        authConnection: {
          status: {
            not: 'DISCONNECTED',
          },
        },
      }),
      include: {
        authConnection: {
          select: { status: true },
        },
      },
    }));
    expect(result.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'fb-page-1',
        provider: 'facebook_page',
        providerLabel: 'Facebook Pages',
        sourceId: 'page-1',
        sourceName: 'Main Page',
        isSelected: true,
        lastSyncedAt: olderSync.toISOString(),
        metadata: { category: 'education' },
      }),
      expect.objectContaining({
        id: 'fb-page-2',
        metadata: null,
      }),
      expect.objectContaining({
        id: 'slack-1',
        provider: 'slack',
        providerLabel: 'Slack',
        metadata: null,
      }),
    ]));
  });

  it('surfaces reconnect-required auth state on otherwise connected source rows', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { provider: 'meta', status: 'RECONNECT_REQUIRED' },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'fb-page-1',
        provider: 'FACEBOOK_PAGE',
        externalAccountId: 'page-1',
        externalAccountName: 'Main Page',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
        authConnection: { status: 'RECONNECT_REQUIRED' },
      },
    ]);

    const result = await new SocialAudienceService().getOverview(testScope);

    expect(result.statuses.find((status) => status.provider === 'facebook_page')).toEqual(expect.objectContaining({
      status: 'RECONNECT_REQUIRED',
    }));
    expect(result.sources).toEqual([
      expect.objectContaining({
        id: 'fb-page-1',
        status: 'RECONNECT_REQUIRED',
      }),
    ]);
  });

  it('reports Slack as connected after OAuth even when no channels are available yet', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { provider: 'slack', status: 'CONNECTED' },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);

    const result = await new SocialAudienceService().getOverview(testScope);
    const slackStatus = result.statuses.find((status) => status.provider === 'slack');

    expect(slackStatus).toEqual(expect.objectContaining({
      status: 'CONNECTED',
      availableCount: 0,
      selectedCount: 0,
      isConfigured: true,
    }));
  });

  it('reports YouTube as connected after OAuth even when no channels are available yet', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { provider: 'youtube', status: 'CONNECTED' },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);

    const result = await new SocialAudienceService().getOverview(testScope);
    const youtubeStatus = result.statuses.find((status) => status.provider === 'youtube');

    expect(youtubeStatus).toEqual(expect.objectContaining({
      status: 'CONNECTED',
      availableCount: 0,
      selectedCount: 0,
      isConfigured: true,
    }));
  });

  it('does not report a Meta audience provider as connected from shared Meta auth alone', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { provider: 'meta', status: 'CONNECTED' },
    ]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'ig-1',
        provider: 'INSTAGRAM',
        externalAccountId: 'ig-1',
        externalAccountName: '@brand',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
        authConnection: { status: 'CONNECTED' },
      },
    ]);

    const result = await new SocialAudienceService().getOverview(testScope);

    expect(result.statuses.find((status) => status.provider === 'instagram')).toEqual(expect.objectContaining({
      status: 'CONNECTED',
    }));
    expect(result.statuses.find((status) => status.provider === 'facebook_page')).toEqual(expect.objectContaining({
      status: 'DISCONNECTED',
      availableCount: 0,
      selectedCount: 0,
    }));
  });

  it('reports a configured provider without a connection as disconnected', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);

    const status = await getAudienceProviderStatus(testScope, 'discord');

    expect(status).toEqual({
      provider: 'discord',
      label: 'Discord',
      status: 'DISCONNECTED',
      isConfigured: true,
      availableCount: 0,
      selectedCount: 0,
      lastSyncedAt: null,
    });
  });

  it('rejects selection of disconnected or tokenless Meta audience sources before changing persisted selection', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'connected-source', isSelected: false, status: 'CONNECTED', encryptedAccessToken: 'encrypted-token', authConnection: { status: 'CONNECTED' } },
      { id: 'disconnected-source', isSelected: false, status: 'DISCONNECTED', encryptedAccessToken: 'encrypted-token', authConnection: { status: 'CONNECTED' } },
      { id: 'tokenless-source', isSelected: false, status: 'CONNECTED', encryptedAccessToken: null, authConnection: { status: 'CONNECTED' } },
      { id: 'stale-auth-source', isSelected: false, status: 'CONNECTED', encryptedAccessToken: 'encrypted-token', authConnection: { status: 'DISCONNECTED' } },
    ]);

    await expect(new SocialAudienceService().selectSources(testScope, 'instagram', [
      'disconnected-source',
      'tokenless-source',
      'stale-auth-source',
    ])).rejects.toThrow('One or more selected audience sources are no longer available');

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).not.toHaveBeenCalled();
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
  });

  it('persists valid Meta source selection and keeps the selection when initial backfill fails', async () => {
    const service = new SocialAudienceService();
    const overview = { statuses: [], sources: [] };
    const backfillError = new Error('Meta Graph timeout');
    const syncSelectedSourcesSpy = jest.spyOn(service, 'syncSelectedSources').mockRejectedValue(backfillError);
    jest.spyOn(service, 'getOverview').mockResolvedValue(overview as any);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'already-selected', isSelected: true, status: 'CONNECTED', encryptedAccessToken: 'encrypted-token-1', tokenExpiresAt: new Date('2026-06-01T00:00:00.000Z'), externalAccountId: 'page-1', externalAccountName: 'Main Page', metadata: { category: 'education' }, authConnection: { status: 'CONNECTED' } },
      { id: 'new-source', isSelected: false, status: 'CONNECTED', encryptedAccessToken: 'encrypted-token-2', tokenExpiresAt: null, externalAccountId: 'page-2', externalAccountName: 'Backup Page', metadata: null, authConnection: { status: 'CONNECTED' } },
      { id: 'unselected-source', isSelected: false, status: 'CONNECTED', encryptedAccessToken: 'encrypted-token-3', tokenExpiresAt: null, externalAccountId: 'page-3', externalAccountName: 'Other Page', metadata: null, authConnection: { status: 'CONNECTED' } },
    ]);

    const result = await service.selectSources(testScope, 'facebook_page', ['already-selected', 'new-source']);

    expect(result).toBe(overview);
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'FACEBOOK_PAGE',
      },
      data: {
        isSelected: false,
      },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'FACEBOOK_PAGE',
        id: { in: ['already-selected', 'new-source'] },
      },
      data: {
        isSelected: true,
        status: 'CONNECTED',
      },
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockConnectSelectedAudienceSources).not.toHaveBeenCalled();
    expect(syncSelectedSourcesSpy).toHaveBeenCalledWith(testScope, 'facebook_page', 30, ['new-source']);
    expect(mockLoggerWarn).toHaveBeenCalledWith('social_audience_initial_backfill_failed', expect.objectContaining({
      userId: 'user-1',
      provider: 'facebook_page',
      connectionIds: ['new-source'],
      error: expect.anything(),
    }));
  });

  it('disconnects Meta audience sources and clears Meta OAuth state after the last Meta source is removed', async () => {
    const service = new SocialAudienceService();
    const overview = { statuses: [], sources: [] };
    jest.spyOn(service, 'getOverview').mockResolvedValue(overview as any);
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(0);

    const result = await service.disconnectProvider(testScope, 'instagram');

    expect(result).toBe(overview);
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'INSTAGRAM',
      },
      data: expect.objectContaining({
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      }),
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'meta',
      },
      data: expect.objectContaining({
        externalUserId: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      }),
    });
  });

  it('keeps Meta OAuth state when disconnecting one Meta provider leaves another connected source', async () => {
    const service = new SocialAudienceService();
    const overview = { statuses: [], sources: [] };
    jest.spyOn(service, 'getOverview').mockResolvedValue(overview as any);
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(1);

    const result = await service.disconnectProvider(testScope, 'facebook_page');

    expect(result).toBe(overview);
    expect(mockPrisma.socialAudienceConnection.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: {
          in: ['FACEBOOK_PAGE', 'INSTAGRAM'],
        },
        status: {
          in: ['CONNECTED', 'RECONNECT_REQUIRED'],
        },
      },
    });
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
  });
});
