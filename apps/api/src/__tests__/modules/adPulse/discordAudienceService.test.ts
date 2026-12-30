const mockPrisma = {
  socialAudienceAuthConnection: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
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
  $transaction: jest.fn((input: unknown) => (Array.isArray(input) ? Promise.all(input) : input)),
};
const mockAssertActiveSubscription = jest.fn();
const mockIngestPublicEvent = jest.fn();
const mockRecordCommunityEvent = jest.fn();
const mockRecordEvent = jest.fn();
const mockGetOverview = jest.fn();
const mockGetProviderStatus = jest.fn();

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
import { DiscordAudienceService } from '../../../modules/adPulse/socialAudience/discordService';
import { createDiscordEventSignature } from '../../../modules/adPulse/socialAudience/discordUtils';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildDiscordRequest(body: Record<string, unknown>, eventsSecret = 'discord-events-secret') {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Date.now());
  const signature = createDiscordEventSignature(eventsSecret, timestamp, rawBody);

  return {
    body,
    rawBody,
    get: (name: string) => {
      if (name === 'x-ad-pulse-discord-timestamp') {
        return timestamp;
      }
      if (name === 'x-ad-pulse-discord-signature') {
        return signature;
      }
      return undefined;
    },
  } as any;
}

describe('DiscordAudienceService', () => {
  let service: DiscordAudienceService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-key';
    process.env.AD_PULSE_DISCORD_CLIENT_ID = 'discord-client-id';
    process.env.AD_PULSE_DISCORD_CLIENT_SECRET = 'discord-client-secret';
    process.env.AD_PULSE_DISCORD_BOT_TOKEN = 'discord-bot-token';
    process.env.AD_PULSE_DISCORD_EVENTS_SECRET = 'discord-events-secret';
    process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET = 'discord-link-secret';
    process.env.BACKEND_URL = 'https://api.example.test';
    service = new DiscordAudienceService();
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockGetOverview.mockResolvedValue({ statuses: [], sources: [] });
    mockGetProviderStatus.mockResolvedValue({ provider: 'discord', label: 'Discord', status: 'CONNECTED', isConfigured: true, availableCount: 1, selectedCount: 1, lastSyncedAt: null });
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.findFirst.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceDailyMetric.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceDailyMetric.upsert.mockResolvedValue({ id: 'metric-1' });
  });

  it('completes Discord OAuth, stores tokens, and discovers bot-installed guilds for reporting', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-existing',
      metadata: { pendingState: 'state-1' },
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({
      id: 'auth-discord-1',
      userId: 'user-1',
      tokenExpiresAt: null,
    });
    mockedAxios.post.mockResolvedValue({
      data: {
        access_token: 'discord-user-token',
        refresh_token: 'discord-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'identify guilds bot',
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { id: 'UADMIN', username: 'admin', global_name: 'Admin User' } } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server', owner: true }] } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server' }] } as any)
      .mockResolvedValueOnce({ data: { id: 'G123', name: 'Launch Server', approximate_member_count: 120 } } as any);
    mockPrisma.socialAudienceConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceConnection.upsert.mockResolvedValue({
      id: 'conn-discord-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'G123',
    });

    await service.completeConnection(testScope, 'oauth-code', 'state-1');

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://discord.com/api/v10/oauth2/token',
      expect.stringContaining('code=oauth-code'),
      expect.any(Object),
    );
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({
        externalUserId: 'UADMIN',
        encryptedAccessToken: expect.any(String),
        status: 'CONNECTED',
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'DISCORD',
        externalAccountId: 'G123',
        externalAccountName: 'Launch Server',
        isSelected: true,
      }),
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        provider: 'DISCORD',
        externalAccountId: 'G123',
        audienceCountEndOfDay: 120,
      }),
    }));
  });

  it('rejects connecting a Discord server already connected to another AdPulse workspace', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-existing',
      metadata: { pendingState: 'state-1' },
    });
    mockPrisma.socialAudienceConnection.findFirst.mockResolvedValue({ externalAccountId: 'G123' });
    mockedAxios.post.mockResolvedValue({
      data: {
        access_token: 'discord-user-token',
        refresh_token: 'discord-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'identify guilds bot',
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { id: 'UADMIN', username: 'admin', global_name: 'Admin User' } } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server', owner: true }] } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server' }] } as any)
      .mockResolvedValueOnce({ data: { id: 'G123', name: 'Launch Server', approximate_member_count: 120 } } as any);

    await expect(service.completeConnection(testScope, 'oauth-code', 'state-1'))
      .rejects.toThrow('This Discord server is already connected to another AdPulse workspace');

    expect(mockPrisma.socialAudienceConnection.findFirst).toHaveBeenCalledWith({
      where: {
        provider: 'DISCORD',
        externalAccountId: { in: ['G123'] },
        workspaceId: { not: 'workspace-1' },
        status: { not: 'DISCONNECTED' },
      },
      select: { externalAccountId: true },
    });
    expect(mockPrisma.socialAudienceAuthConnection.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('does not connect bot-overlap guilds the OAuth user cannot manage', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-existing',
      metadata: { pendingState: 'state-1' },
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({
      id: 'auth-discord-1',
      userId: 'user-1',
      tokenExpiresAt: null,
    });
    mockedAxios.post.mockResolvedValue({
      data: {
        access_token: 'discord-user-token',
        refresh_token: 'discord-refresh-token',
        expires_in: 3600,
      },
    } as any);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { id: 'UADMIN', username: 'member' } } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server', owner: false, permissions: '0' }] } as any)
      .mockResolvedValueOnce({ data: [{ id: 'G123', name: 'Launch Server' }] } as any);

    await service.completeConnection(testScope, 'oauth-code', 'state-1');

    expect(mockPrisma.socialAudienceConnection.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('maps forwarded Discord join events into Audience CRM, daily growth, and community attribution events', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([{
      id: 'conn-discord-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'G123',
      externalAccountName: 'Launch Server',
      metadata: { sourceType: 'discord_server' },
      status: 'CONNECTED',
      authConnection: { id: 'auth-discord-1', status: 'CONNECTED' },
    }]);
    mockIngestPublicEvent.mockResolvedValue({ duplicate: false, personId: 'person-1', eventId: 'event-1' });
    mockRecordCommunityEvent.mockResolvedValue({ id: 'community-event-1' });

    await service.handleEventsRequest(buildDiscordRequest({
      type: 'guild_member_add',
      id: 'EvDiscord123',
      guild_id: 'G123',
      guild_name: 'Launch Server',
      member_count: 121,
      source_token: 'utm-launch',
      invite_code: 'abc123',
      occurred_at: '2026-04-27T12:00:00.000Z',
      user: {
        id: 'D123',
        username: 'ada',
        global_name: 'Ada',
        email: 'ada@example.com',
      },
    }));

    expect(mockIngestPublicEvent).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'user-1',
      workspaceId: 'workspace-1',
      event: 'join',
      externalEventId: 'EvDiscord123',
      provider: 'discord',
      providerAccountId: 'G123',
      providerUserId: 'D123',
      email: 'ada@example.com',
      sourceId: 'G123',
      sourceName: 'Launch Server',
      sourceType: 'discord_server',
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        externalAccountId: 'G123',
        audienceCountEndOfDay: 121,
        netNewAudience: 1,
      }),
    }));
    expect(mockRecordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      workspaceId: 'workspace-1',
      email: 'ada@example.com',
      eventType: 'discord_server_join',
      sourcePlatform: 'discord',
      externalIdentities: expect.arrayContaining([
        { type: 'discord_user_id', value: 'D123' },
        { type: 'discord_guild_user_id', value: 'G123:D123' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'discord_join',
        source: 'utm-launch',
        campaign: 'Launch Server',
      }),
    }));
  });

  it('skips ambiguous Discord guild events instead of broadcasting across workspaces', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        id: 'conn-discord-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        externalAccountId: 'G123',
        externalAccountName: 'Launch Server',
        status: 'CONNECTED',
        authConnection: { id: 'auth-discord-1', status: 'CONNECTED' },
      },
      {
        id: 'conn-discord-2',
        userId: 'user-2',
        workspaceId: 'workspace-2',
        externalAccountId: 'G123',
        externalAccountName: 'Launch Server',
        status: 'CONNECTED',
        authConnection: { id: 'auth-discord-2', status: 'CONNECTED' },
      },
    ]);

    await service.handleEventsRequest(buildDiscordRequest({
      type: 'guild_member_add',
      id: 'EvDiscord123',
      guild_id: 'G123',
      guild_name: 'Launch Server',
      occurred_at: '2026-04-27T12:00:00.000Z',
      user: { id: 'D123', username: 'ada' },
    }));

    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('ignores Discord guild events when no workspace owns the guild connection', async () => {
    await service.handleEventsRequest(buildDiscordRequest({
      type: 'guild_member_add',
      id: 'EvDiscord123',
      guild_id: 'G123',
      guild_name: 'Launch Server',
      occurred_at: '2026-04-27T12:00:00.000Z',
      user: { id: 'D123', username: 'ada' },
    }));

    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
    expect(mockRecordCommunityEvent).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceDailyMetric.upsert).not.toHaveBeenCalled();
  });

  it('handles Discord Gateway envelopes with member.user and preserves unknown member counts as null', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([{
      id: 'conn-discord-1',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalAccountId: 'G123',
      externalAccountName: 'Launch Server',
      metadata: { sourceType: 'discord_server' },
      status: 'CONNECTED',
      authConnection: { id: 'auth-discord-1', status: 'CONNECTED' },
    }]);
    mockIngestPublicEvent.mockResolvedValue({ duplicate: false, personId: 'person-1', eventId: 'event-1' });
    mockRecordCommunityEvent.mockResolvedValue({ id: 'community-event-1' });

    await service.handleEventsRequest(buildDiscordRequest({
      t: 'GUILD_MEMBER_ADD',
      d: {
        guild_id: 'G123',
        guild_name: 'Launch Server',
        occurred_at: '2026-04-27T12:00:00.000Z',
        member: {
          user: {
            id: 'D123',
            username: 'ada',
            global_name: 'Ada',
            email: 'ada@example.com',
          },
        },
      },
    }));

    expect(mockIngestPublicEvent).toHaveBeenCalledWith(expect.objectContaining({
      providerUserId: 'D123',
      email: 'ada@example.com',
      name: 'Ada',
    }));
    expect(mockPrisma.socialAudienceDailyMetric.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        audienceCountEndOfDay: null,
        netNewAudience: 1,
      }),
    }));
  });

  it('scopes Discord server selection updates to the workspace owner and provider', async () => {
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'discord-server-1', status: 'CONNECTED', encryptedAccessToken: 'bot-token' },
      { id: 'discord-server-2', status: 'CONNECTED', encryptedAccessToken: 'bot-token' },
    ]);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 1 });

    await service.selectSources(testScope, ['discord-server-1']);

    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'DISCORD' },
      data: { isSelected: false },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'DISCORD', id: { in: ['discord-server-1'] } },
      data: { isSelected: true, status: 'CONNECTED' },
    });
  });

  it('creates signed Discord outbound links and records attributed clicks when identity is present', async () => {
    mockPrisma.socialAudienceConnection.findFirst
      .mockResolvedValueOnce({
        id: 'conn-discord-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'DISCORD',
        status: 'CONNECTED',
        externalAccountId: 'G123',
        externalAccountName: 'Launch Server',
      })
      .mockResolvedValueOnce({
        id: 'conn-discord-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'DISCORD',
        status: 'CONNECTED',
        externalAccountId: 'G123',
        externalAccountName: 'Launch Server',
        authConnection: { externalUserId: 'UADMIN' },
      });
    mockRecordCommunityEvent.mockResolvedValue({ id: 'click-event-1' });

    const created = await service.createTrackedLink(testScope, {
      connectionId: 'conn-discord-1',
      destinationUrl: 'https://example.com/checkout',
      campaign: 'launch-offer',
      discordUserId: 'D123',
    });
    const redirectUrl = new URL(created.redirectUrl);
    const query = Object.fromEntries(redirectUrl.searchParams.entries());

    await expect(service.resolveTrackedRedirect('conn-discord-1', query)).resolves.toBe('https://example.com/checkout');
    expect(mockRecordCommunityEvent).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'user-1',
      eventType: 'discord_outbound_click',
      externalIdentities: expect.arrayContaining([
        { type: 'discord_user_id', value: 'D123' },
      ]),
      attributionTouch: expect.objectContaining({
        sourceType: 'discord_outbound_click',
        campaign: 'launch-offer',
        landingUrl: 'https://example.com/checkout',
      }),
    }));
  });
});
