const mockPrisma: any = {
  $queryRaw: jest.fn(),
  socialAudienceAuthConnection: {
    count: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  socialAudienceConnection: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  socialAudienceDailyMetric: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  $transaction: jest.fn((input: unknown) => (typeof input === 'function' ? input(mockPrisma) : Promise.all(input as unknown[]))),
};
const mockAssertActiveSubscription = jest.fn();
const mockIngestPublicEvent = jest.fn();
const mockRecordCommunityEvent = jest.fn();
const mockRecordEvent = jest.fn();
const mockGetOverview = jest.fn();
const mockGetProviderStatus = jest.fn();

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
  hasActiveWorkspaceSubscription: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../../modules/adPulse/audience/audienceIngestionService', () => ({
  audienceIngestionService: {
    ingestPublicEvent: mockIngestPublicEvent,
  },
}));

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordCommunityEvent: mockRecordCommunityEvent,
    recordEvent: mockRecordEvent,
  },
}));

jest.mock('../../../modules/adPulse/socialAudience/connectionsOverview', () => ({
  getAudienceOverview: mockGetOverview,
  getAudienceProviderStatus: mockGetProviderStatus,
}));

jest.mock('axios');

import axios from 'axios';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { SlackAudienceService } from '../../../modules/adPulse/socialAudience/slackService';
import { createSlackRequestSignature } from '../../../modules/adPulse/socialAudience/slackUtils';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildSlackRequest(body: Record<string, unknown>, signingSecret = 'slack-signing-secret') {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createSlackRequestSignature(signingSecret, timestamp, rawBody);

  return {
    body,
    rawBody,
    get: (name: string) => {
      if (name === 'x-slack-request-timestamp') {
        return timestamp;
      }
      if (name === 'x-slack-signature') {
        return signature;
      }
      return undefined;
    },
  } as any;
}

describe('SlackAudienceService', () => {
  let service: SlackAudienceService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-key';
    process.env.AD_PULSE_SLACK_CLIENT_ID = 'slack-client-id';
    process.env.AD_PULSE_SLACK_CLIENT_SECRET = 'slack-client-secret';
    process.env.AD_PULSE_SLACK_SIGNING_SECRET = 'slack-signing-secret';
    process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET = 'slack-link-secret';
    process.env.BACKEND_URL = 'https://api.example.test';
    service = new SlackAudienceService();
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockGetOverview.mockResolvedValue({ statuses: [], sources: [] });
    mockGetProviderStatus.mockResolvedValue({ provider: 'slack', label: 'Slack', status: 'CONNECTED', isConfigured: true, availableCount: 1, selectedCount: 1, lastSyncedAt: null });
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceAuthConnection.count.mockResolvedValue(1);
    mockPrisma.socialAudienceAuthConnection.update.mockResolvedValue({ id: 'auth-slack-1' });
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceDailyMetric.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceDailyMetric.upsert.mockResolvedValue({ id: 'metric-1' });
  });

  it('completes Slack OAuth, stores the bot token, and discovers channels for reporting', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-existing',
      metadata: { pendingState: 'state-1' },
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({
      id: 'auth-slack-1',
      userId: 'user-1',
      tokenExpiresAt: null,
    });
    mockedAxios.post.mockResolvedValue({
      data: {
        ok: true,
        access_token: 'xoxb-token',
        bot_user_id: 'B123',
        authed_user: { id: 'UADMIN' },
        team: { id: 'T123', name: 'Acme' },
      },
    } as any);
    mockedAxios.get.mockResolvedValue({
      data: {
        ok: true,
        channels: [
          { id: 'C123', name: 'launch', is_member: true, is_private: false, num_members: 42 },
          { id: 'C999', name: 'random', is_member: false, is_private: false, num_members: 5 },
        ],
        response_metadata: { next_cursor: '' },
      },
    } as any);
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.upsert
      .mockResolvedValueOnce({ id: 'conn-launch', userId: 'user-1', externalAccountId: 'C123' })
      .mockResolvedValueOnce({ id: 'conn-random', userId: 'user-1', externalAccountId: 'C999' });

    await service.completeConnection(testScope, 'oauth-code', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://slack.com/api/oauth.v2.access',
      expect.stringContaining('code=oauth-code'),
      expect.any(Object),
    );
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({
        externalUserId: 'T123',
        encryptedAccessToken: expect.any(String),
        status: 'CONNECTED',
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'SLACK',
        externalAccountId: 'C123',
        externalAccountName: 'launch',
        isSelected: true,
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalAccountId: 'C999',
        isSelected: false,
      }),
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'SLACK',
        externalAccountId: 'C123',
        audienceCountEndOfDay: 42,
      }),
    }));
  });

  it('rejects connecting a Slack workspace already connected to another AdPulse workspace', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-existing',
      metadata: { pendingState: 'state-1' },
    });
    mockPrisma.socialAudienceAuthConnection.findFirst.mockResolvedValue({ id: 'auth-other-workspace' });
    mockedAxios.post.mockResolvedValue({
      data: {
        ok: true,
        access_token: 'xoxb-token',
        bot_user_id: 'B123',
        authed_user: { id: 'UADMIN' },
        team: { id: 'T123', name: 'Acme' },
      },
    } as any);

    await expect(service.completeConnection(testScope, 'oauth-code', 'state-1'))
      .rejects.toThrow('This Slack workspace is already connected to another AdPulse workspace');

    expect(mockPrisma.socialAudienceAuthConnection.findFirst).toHaveBeenCalledWith({
      where: {
        provider: 'slack',
        externalUserId: 'T123',
        workspaceId: { not: 'workspace-1' },
        status: { not: 'DISCONNECTED' },
      },
      select: { id: true },
    });
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.upsert).not.toHaveBeenCalled();
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('maps Slack member joins into Audience CRM, daily growth, and community attribution events', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('xoxb-token');
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([{
      id: 'auth-slack-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalUserId: 'T123',
      encryptedAccessToken: encryptedToken,
      metadata: { teamName: 'Acme' },
      status: 'CONNECTED',
    }]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          ok: true,
          channel: { id: 'C123', name: 'launch', is_member: true, is_private: false, num_members: 43 },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          ok: true,
          user: {
            id: 'U123',
            name: 'ada',
            profile: {
              display_name: 'Ada',
              real_name: 'Ada Lovelace',
              email: 'ada@example.com',
              image_72: 'https://example.com/ada.png',
            },
          },
        },
      } as any);
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.upsert.mockResolvedValue({
      id: 'conn-launch',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'C123',
      externalAccountName: 'launch',
    });
    mockIngestPublicEvent.mockResolvedValue({ duplicate: false, personId: 'person-1', eventId: 'event-1' });
    mockRecordCommunityEvent.mockResolvedValue({ id: 'community-event-1' });

    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'Ev123',
      event_time: 1777063200,
      event: {
        type: 'member_joined_channel',
        team: 'T123',
        channel: 'C123',
        user: 'U123',
        event_ts: '1777063200.000100',
      },
    }));

    expect(mockIngestPublicEvent).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'user-1',
      workspaceId: 'workspace-1',
      event: 'join',
      externalEventId: 'Ev123',
      provider: 'slack',
      providerAccountId: 'T123',
      providerUserId: 'U123',
      email: 'ada@example.com',
      sourceId: 'C123',
      sourceName: 'launch',
      sourceType: 'slack_channel',
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalAccountId: 'C123',
        audienceCountEndOfDay: 43,
        netNewAudience: 1,
      }),
    }));
    expect(mockRecordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      workspaceId: 'workspace-1',
      email: 'ada@example.com',
      eventType: 'slack_channel_join',
      sourcePlatform: 'slack',
      externalIdentities: expect.arrayContaining([
        { type: 'slack_user_id', value: 'U123' },
        { type: 'slack_team_user_id', value: 'T123:U123' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'slack_join',
        campaign: 'launch',
      }),
    }));
  });

  it('skips ambiguous Slack team events instead of broadcasting across workspaces', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('xoxb-token');
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      {
        id: 'auth-slack-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        externalUserId: 'T123',
        encryptedAccessToken: encryptedToken,
        metadata: { teamName: 'Acme' },
        status: 'CONNECTED',
      },
      {
        id: 'auth-slack-2',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        externalUserId: 'T123',
        encryptedAccessToken: encryptedToken,
        metadata: { teamName: 'Acme' },
        status: 'CONNECTED',
      },
    ]);

    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'Ev123',
      event_time: 1777063200,
      event: {
        type: 'member_joined_channel',
        team: 'T123',
        channel: 'C123',
        user: 'U123',
        event_ts: '1777063200.000100',
      },
    }));

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.upsert).not.toHaveBeenCalled();
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
  });

  it('ignores Slack member events when no workspace owns the Slack team', async () => {
    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'Ev123',
      event_time: 1777063200,
      event: {
        type: 'member_joined_channel',
        team: 'T123',
        channel: 'C123',
        user: 'U123',
        event_ts: '1777063200.000100',
      },
    }));

    expect(mockPrisma.socialAudienceAuthConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
  });

  it('answers Slack URL verification without touching the database', async () => {
    await expect(service.handleEventsRequest(buildSlackRequest({
      type: 'url_verification',
      challenge: 'challenge-token',
    }))).resolves.toEqual({ challenge: 'challenge-token' });

    expect(mockPrisma.socialAudienceAuthConnection.findMany).not.toHaveBeenCalled();
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
  });

  it('disconnects the resolved Slack workspace when Slack sends app_uninstalled', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { id: 'auth-slack-1', workspaceId: 'workspace-1', metadata: { teamName: 'Acme' } },
    ]);
    mockPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });

    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'EvUninstall',
      event: {
        type: 'app_uninstalled',
        team: 'T123',
      },
    }));

    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'auth-slack-1', workspaceId: 'workspace-1' },
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace-1', authConnectionId: 'auth-slack-1', provider: 'SLACK' }),
      data: expect.objectContaining({ status: 'DISCONNECTED', encryptedAccessToken: null }),
    }));
  });

  it('does not disconnect Slack workspaces when app_uninstalled cannot resolve one owner', async () => {
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([
      { id: 'auth-slack-1', workspaceId: 'workspace-1', metadata: { teamName: 'Acme' } },
      { id: 'auth-slack-2', workspaceId: 'workspace-2', metadata: { teamName: 'Acme' } },
    ]);

    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'EvUninstall',
      event: {
        type: 'app_uninstalled',
        team: 'T123',
      },
    }));

    expect(mockPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).not.toHaveBeenCalled();
  });

  it('creates signed Slack outbound links and records attributed clicks when identity is present', async () => {
    mockPrisma.socialAudienceConnection.findFirst
      .mockResolvedValueOnce({
        id: 'conn-launch',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'SLACK',
        status: 'CONNECTED',
        externalAccountId: 'C123',
        externalAccountName: 'launch',
        metadata: { teamId: 'T123' },
      })
      .mockResolvedValueOnce({
        id: 'conn-launch',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'SLACK',
        status: 'CONNECTED',
        externalAccountId: 'C123',
        externalAccountName: 'launch',
        metadata: { teamId: 'T123' },
        authConnection: { externalUserId: 'T123' },
      });
    mockRecordCommunityEvent.mockResolvedValue({ id: 'click-event-1' });

    const created = await service.createTrackedLink(testScope, {
      connectionId: 'conn-launch',
      destinationUrl: 'https://example.com/checkout',
      campaign: 'launch-offer',
      slackUserId: 'U123',
    });
    const redirectUrl = new URL(created.redirectUrl);
    const query = Object.fromEntries(redirectUrl.searchParams.entries());

    await expect(service.resolveTrackedRedirect('conn-launch', query)).resolves.toBe('https://example.com/checkout');
    expect(mockRecordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      eventType: 'slack_outbound_click',
      externalIdentities: expect.arrayContaining([
        { type: 'slack_user_id', value: 'U123' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'slack_outbound_click',
        campaign: 'launch-offer',
        landingUrl: 'https://example.com/checkout',
      }),
    }));
  });

  it('rejects selecting Slack channels without a usable connection token', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'conn-stale', status: 'RECONNECT_REQUIRED', encryptedAccessToken: null },
    ]);

    await expect(service.selectSources(testScope, ['conn-stale'])).rejects.toThrow('One or more selected Slack channels are no longer available');

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('scopes Slack channel selection updates to the workspace owner and provider', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'conn-launch', status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('xoxb-token') },
      { id: 'conn-random', status: 'CONNECTED', encryptedAccessToken: tokenEncryptionService.encrypt('xoxb-token') },
    ]);

    await service.selectSources(testScope, ['conn-launch']);

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'SLACK' },
      data: { isSelected: false },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'SLACK', id: { in: ['conn-launch'] } },
      data: { isSelected: true, status: 'CONNECTED' },
    });
  });

  it('refreshes available Slack channels during sync without requiring a selected channel', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('xoxb-token');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-slack-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalUserId: 'T123',
      encryptedAccessToken: encryptedToken,
      metadata: { teamId: 'T123', teamName: 'Acme' },
      status: 'CONNECTED',
    });
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        ok: true,
        channels: [
          { id: 'C123', name: 'launch', is_member: true, is_private: false, num_members: 42 },
          { id: 'C999', name: 'random', is_member: false, is_private: false, num_members: 5 },
        ],
        response_metadata: { next_cursor: '' },
      },
    } as any);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.upsert
      .mockResolvedValueOnce({ id: 'conn-launch', userId: 'user-1', externalAccountId: 'C123' })
      .mockResolvedValueOnce({ id: 'conn-random', userId: 'user-1', externalAccountId: 'C999' });

    await expect(service.syncSelectedSources(testScope)).resolves.toEqual(expect.objectContaining({
      provider: 'slack',
      syncedSourceCount: 0,
      syncedDays: 0,
    }));

    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://slack.com/api/conversations.list',
      expect.objectContaining({
        headers: { Authorization: 'Bearer xoxb-token' },
        params: expect.objectContaining({ types: 'public_channel,private_channel' }),
      }),
    );
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalAccountId: 'C123',
        externalAccountName: 'launch',
        isSelected: true,
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalAccountId: 'C999',
        externalAccountName: 'random',
        isSelected: false,
      }),
    }));
  });

  it('marks Slack auth as reconnect required when refresh has no usable token', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-slack-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalUserId: 'T123',
      encryptedAccessToken: null,
      metadata: { teamId: 'T123', teamName: 'Acme' },
      status: 'CONNECTED',
    });

    await expect(service.syncSelectedSources(testScope)).rejects.toThrow('Reconnect Slack before refreshing channels');

    expect(mockPrisma.socialAudienceAuthConnection.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'auth-slack-1' },
      data: expect.objectContaining({ status: 'RECONNECT_REQUIRED', reconnectRequiredAt: expect.any(Date) }),
    }));
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.findMany).not.toHaveBeenCalled();
  });

  it('ignores Slack member events for channels the customer deselected', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('xoxb-token');
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([{
      id: 'auth-slack-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalUserId: 'T123',
      encryptedAccessToken: encryptedToken,
      metadata: { teamName: 'Acme' },
      status: 'CONNECTED',
    }]);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        ok: true,
        channel: { id: 'C123', name: 'launch', is_member: true, is_private: false, num_members: 43 },
      },
    } as any);
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue({
      id: 'conn-launch',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'C123',
      externalAccountName: 'launch',
      isSelected: false,
      metadata: { teamId: 'T123' },
    });
    mockPrisma.socialAudienceConnection.upsert.mockResolvedValue({
      id: 'conn-launch',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'C123',
      externalAccountName: 'launch',
      isSelected: false,
    });

    await service.handleEventsRequest(buildSlackRequest({
      type: 'event_callback',
      team_id: 'T123',
      event_id: 'Ev123',
      event_time: 1777063200,
      event: {
        type: 'member_joined_channel',
        team: 'T123',
        channel: 'C123',
        user: 'U123',
        event_ts: '1777063200.000100',
      },
    }));

    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ externalAccountName: 'launch' }),
    }));
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('syncs Slack channel size without overwriting same-day join or leave counts', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('xoxb-token');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-slack-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalUserId: 'T123',
      encryptedAccessToken: encryptedToken,
      metadata: { teamId: 'T123', teamName: 'Acme' },
      status: 'CONNECTED',
    });
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-launch',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        authConnectionId: 'auth-slack-1',
        encryptedAccessToken: encryptedToken,
        externalAccountId: 'C123',
        externalAccountName: 'launch',
        metadata: { teamId: 'T123' },
        authConnection: { id: 'auth-slack-1', encryptedAccessToken: encryptedToken, status: 'CONNECTED' },
      },
    ]);
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          ok: true,
          channels: [],
          response_metadata: { next_cursor: '' },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          ok: true,
          channel: { id: 'C123', name: 'launch', is_member: true, is_private: false, num_members: 44 },
        },
      } as any);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });

    await service.syncSelectedSources(testScope);

    const upsertInput = mockPrisma.socialAudienceDailyMetric.upsert.mock.calls[0]?.[0] as any;
    expect(upsertInput.update).toEqual(expect.objectContaining({
      audienceCountEndOfDay: 44,
    }));
    expect(upsertInput.update).not.toHaveProperty('netNewAudience');
  });
});
