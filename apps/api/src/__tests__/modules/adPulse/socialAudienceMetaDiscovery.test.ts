const mockPrisma: any = {
  // Row locks and the races they decide run in integration/concurrencyWorkflows.test.ts.
  $queryRaw: jest.fn(),
  $transaction: jest.fn((operation: (tx: unknown) => unknown) => operation(mockPrisma)),
  socialAudienceAuthConnection: { count: jest.fn() },
  socialAudienceConnection: {
    count: jest.fn(),
    upsert: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
};
const mockLoggerInfo = jest.fn();
const mockLoggerWarn = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: mockLoggerInfo,
    warn: mockLoggerWarn,
  },
}));

jest.mock('axios');

import axios from 'axios';
import {
  listManagedAudienceCandidates,
  sanitizeAudienceDiscoveryPayload,
  upsertDiscoveredSources,
} from '../../../modules/adPulse/socialAudience/metaAudienceDiscovery';

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Meta audience discovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
    mockPrisma.socialAudienceConnection.upsert.mockResolvedValue({ id: 'connection-1' });
    mockPrisma.socialAudienceAuthConnection.count.mockResolvedValue(1);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([]);
    mockPrisma.socialAudienceConnection.updateMany.mockResolvedValue({ count: 0 });
  });

  it('sanitizes nested Meta discovery payloads without retaining page access tokens', () => {
    expect(sanitizeAudienceDiscoveryPayload({
      id: 'page-1',
      access_token: 'page-token',
      instagram_business_account: {
        id: 'ig-1',
        username: 'brand',
        access_token: 'nested-token',
      },
      emptyAfterSanitize: {
        access_token: 'only-secret',
      },
    })).toEqual({
      id: 'page-1',
      instagram_business_account: {
        id: 'ig-1',
        username: 'brand',
      },
      emptyAfterSanitize: null,
    });
  });

  it('discovers managed Facebook Pages and linked Instagram accounts from Graph API rows', async () => {
    mockedAxios.get.mockResolvedValue({
      data: {
        data: [
          {
            id: ' page-1 ',
            name: ' Brand Page ',
            access_token: 'page-token',
            category: 'Business',
            followers_count: '320.6',
            fan_count: { value: { total: '299.4' } },
            instagram_business_account: {
              id: 'ig-1',
              username: ' brand ',
              name: 'Brand IG',
              followers_count: { value: '123.2' },
              access_token: 'nested-ig-token',
            },
          },
          {
            id: '',
            name: 'Ignored empty id page',
          },
        ],
      },
    } as any);

    const candidates = await listManagedAudienceCandidates('v20.0', 'user-access-token');

    expect(mockedAxios.get).toHaveBeenCalledWith('https://graph.facebook.com/v20.0/me/accounts', expect.objectContaining({
      maxRedirects: 0,
      params: expect.objectContaining({
        access_token: 'user-access-token',
        limit: 100,
      }),
    }));
    expect(candidates).toEqual([
      {
        provider: 'facebook_page',
        externalAccountId: 'page-1',
        externalAccountName: 'Brand Page',
        accessToken: 'page-token',
        metadata: {
          category: 'Business',
          followersCount: 321,
          fanCount: 299,
          rawDiscoveryPayload: expect.objectContaining({
            id: ' page-1 ',
            instagram_business_account: expect.not.objectContaining({
              access_token: 'nested-ig-token',
            }),
          }),
        },
      },
      {
        provider: 'instagram',
        externalAccountId: 'ig-1',
        externalAccountName: '@brand',
        accessToken: 'page-token',
        parentExternalAccountId: 'page-1',
        metadata: {
          username: ' brand ',
          linkedPageId: 'page-1',
          linkedPageName: 'Brand Page',
          followersCount: 123,
          rawDiscoveryPayload: {
            id: 'ig-1',
            username: ' brand ',
            name: 'Brand IG',
            followers_count: { value: '123.2' },
          },
        },
      },
    ]);
    expect(candidates[0].metadata.rawDiscoveryPayload).not.toEqual(expect.objectContaining({
      access_token: 'page-token',
    }));
  });

  it('follows Meta account pagination when a user manages many pages', async () => {
    const nextUrl = 'https://graph.facebook.com/v20.0/me/accounts?after=cursor-1';
    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          data: [],
          paging: { next: nextUrl },
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'page-2',
              name: 'Second Page',
              access_token: 'page-token-2',
            },
          ],
        },
      } as any);

    const candidates = await listManagedAudienceCandidates('v20.0', 'user-access-token');

    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/me/accounts', expect.objectContaining({
      maxRedirects: 0,
      params: expect.objectContaining({
        access_token: 'user-access-token',
        limit: 100,
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, nextUrl, expect.objectContaining({
      params: undefined,
      maxRedirects: 0,
    }));
    expect(candidates).toEqual([
      expect.objectContaining({
        provider: 'facebook_page',
        externalAccountId: 'page-2',
        externalAccountName: 'Second Page',
      }),
    ]);
  });

  it('discovers Business Manager Pages and Instagram accounts when /me/accounts is empty', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: 'biz-1', name: 'Business One' }] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'page-business-1',
              name: 'Business Page',
              access_token: 'business-page-token',
              instagram_business_account: {
                id: 'ig-linked-business-1',
                username: 'linked_brand',
                followers_count: 456,
              },
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any)
      .mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'ig-owned-1',
              username: 'owned_brand',
              followers_count: 789,
            },
          ],
        },
      } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const candidates = await listManagedAudienceCandidates('v20.0', 'user-access-token', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
    });

    expect(mockedAxios.get).toHaveBeenNthCalledWith(2, 'https://graph.facebook.com/v20.0/me/businesses', expect.objectContaining({
      maxRedirects: 0,
      params: expect.objectContaining({
        access_token: 'user-access-token',
        fields: 'id,name',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(3, 'https://graph.facebook.com/v20.0/biz-1/owned_pages', expect.objectContaining({
      maxRedirects: 0,
      params: expect.objectContaining({
        access_token: 'user-access-token',
      }),
    }));
    expect(mockedAxios.get).toHaveBeenNthCalledWith(5, 'https://graph.facebook.com/v20.0/biz-1/owned_instagram_accounts', expect.objectContaining({
      maxRedirects: 0,
      params: expect.objectContaining({
        access_token: 'user-access-token',
        fields: 'id,username,name,followers_count',
      }),
    }));
    expect(candidates).toEqual([
      expect.objectContaining({
        provider: 'facebook_page',
        externalAccountId: 'page-business-1',
        externalAccountName: 'Business Page',
        accessToken: 'business-page-token',
        metadata: expect.objectContaining({
          businessId: 'biz-1',
          businessName: 'Business One',
          discoverySource: 'business_owned_pages',
        }),
      }),
      expect.objectContaining({
        provider: 'instagram',
        externalAccountId: 'ig-linked-business-1',
        externalAccountName: '@linked_brand',
        accessToken: 'business-page-token',
        parentExternalAccountId: 'page-business-1',
        metadata: expect.objectContaining({
          businessId: 'biz-1',
          businessName: 'Business One',
          discoverySource: 'business_owned_pages',
        }),
      }),
      expect.objectContaining({
        provider: 'instagram',
        externalAccountId: 'ig-owned-1',
        externalAccountName: '@owned_brand',
        accessToken: 'user-access-token',
        parentExternalAccountId: null,
        metadata: expect.objectContaining({
          businessId: 'biz-1',
          businessName: 'Business One',
          discoverySource: 'business_owned_instagram_accounts',
        }),
      }),
    ]);
    expect(mockLoggerInfo).toHaveBeenCalledWith('meta_audience_discovery_completed', expect.objectContaining({
      businessDiscoveryAttempted: true,
      businessCount: 1,
      businessPageRowsReturned: 1,
      businessInstagramRowsReturned: 1,
      facebookPageCount: 1,
      instagramAccountCount: 2,
      candidateCount: 3,
    }));
  });

  it('logs sanitized discovery diagnostics when Meta returns no managed sources', async () => {
    mockedAxios.get.mockResolvedValue({
      data: {
        data: [],
        paging: {},
      },
    } as any);

    const candidates = await listManagedAudienceCandidates('v20.0', 'user-access-token', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
      externalUserId: 'facebook-user-1',
      profileName: 'Meta Owner',
    });

    expect(candidates).toEqual([]);
    expect(mockLoggerInfo).toHaveBeenCalledWith('meta_audience_discovery_completed', expect.objectContaining({
      userId: 'user-1',
      authConnectionId: 'auth-1',
      externalUserId: 'facebook-user-1',
      profileName: 'Meta Owner',
      graphVersion: 'v20.0',
      pagesFetched: 1,
      pageRowsReturned: 0,
      pageRowCounts: [0],
      facebookPageCount: 0,
      instagramAccountCount: 0,
      candidateCount: 0,
      hitPageLimit: false,
      responseKeys: ['data', 'paging'],
    }));
    expect(mockLoggerWarn).toHaveBeenCalledWith('meta_audience_discovery_returned_no_sources', expect.objectContaining({
      userId: 'user-1',
      authConnectionId: 'auth-1',
      externalUserId: 'facebook-user-1',
      profileName: 'Meta Owner',
      candidateCount: 0,
    }));
    expect(JSON.stringify(mockLoggerInfo.mock.calls)).not.toContain('user-access-token');
    expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain('user-access-token');
  });

  it('logs Meta Graph error diagnostics without access tokens when discovery fails', async () => {
    const providerError = Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: {
        status: 400,
        data: {
          error: {
            message: 'Missing permissions',
            type: 'OAuthException',
            code: 200,
            error_subcode: 123,
            fbtrace_id: 'trace-1',
          },
        },
      },
    });
    mockedAxios.get.mockRejectedValue(providerError);

    await expect(listManagedAudienceCandidates('v20.0', 'user-access-token', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
    })).rejects.toThrow('Request failed');

    expect(mockLoggerWarn).toHaveBeenCalledWith('meta_audience_discovery_failed', expect.objectContaining({
      userId: 'user-1',
      authConnectionId: 'auth-1',
      graphVersion: 'v20.0',
      pagesFetched: 1,
      pageRowCounts: [],
      error: {
        status: 400,
        message: 'Missing permissions',
        type: 'OAuthException',
        code: 200,
        errorSubcode: 123,
        fbtraceId: 'trace-1',
      },
    }));
    expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain('user-access-token');
  });

  it('upserts discovered Meta sources, links Instagram parents, and disconnects stale sources', async () => {
    const tokenEncryptionService = {
      encrypt: jest.fn((value: string | null) => (value ? `encrypted:${value}` : null)),
    };
    mockPrisma.socialAudienceConnection.upsert.mockImplementation(async (input: any) => {
      if (input.create.provider === 'FACEBOOK_PAGE') {
        return { id: 'page-connection-1' };
      }

      return { id: 'ig-connection-1' };
    });
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'page-connection-1', provider: 'FACEBOOK_PAGE', externalAccountId: 'page-1' },
      { id: 'ig-connection-1', provider: 'INSTAGRAM', externalAccountId: 'ig-1' },
      { id: 'old-page-connection', provider: 'FACEBOOK_PAGE', externalAccountId: 'old-page' },
      { id: 'old-ig-connection', provider: 'INSTAGRAM', externalAccountId: 'old-ig' },
    ]);

    await upsertDiscoveredSources({
      authConnectionId: 'auth-1',
      encryptedAuthToken: 'stored-token',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      tokenExpiresAt: new Date('2026-06-01T00:00:00.000Z'),
      tokenEncryptionService,
      candidates: [
        {
          provider: 'facebook_page',
          externalAccountId: 'page-1',
          externalAccountName: 'Brand Page',
          accessToken: 'page-token',
          metadata: { fanCount: 1200 },
        },
        {
          provider: 'instagram',
          externalAccountId: 'ig-1',
          externalAccountName: '@brand',
          accessToken: 'page-token',
          parentExternalAccountId: 'page-1',
          metadata: { username: 'brand' },
        },
      ],
    });

    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: {
        workspaceId_provider_externalAccountId: {
          workspaceId: 'workspace-1',
          provider: 'FACEBOOK_PAGE',
          externalAccountId: 'page-1',
        },
      },
      update: expect.objectContaining({
        authConnectionId: 'auth-1',
        encryptedAccessToken: 'encrypted:page-token',
        status: 'CONNECTED',
        reconnectRequiredAt: null,
      }),
      create: expect.objectContaining({
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'FACEBOOK_PAGE',
        externalAccountId: 'page-1',
        encryptedAccessToken: 'encrypted:page-token',
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      update: expect.objectContaining({
        parentConnectionId: 'page-connection-1',
        externalAccountName: '@brand',
        encryptedAccessToken: 'encrypted:page-token',
      }),
      create: expect.objectContaining({
        provider: 'INSTAGRAM',
        parentConnectionId: 'page-connection-1',
        externalAccountId: 'ig-1',
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: {
          in: ['FACEBOOK_PAGE', 'INSTAGRAM'],
        },
      },
      select: {
        id: true,
        provider: true,
        externalAccountId: true,
      },
    });
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-page-connection', 'old-ig-connection'] } },
      data: {
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
    expect(mockLoggerInfo).toHaveBeenCalledWith('meta_audience_sources_upserted', {
      userId: 'user-1',
      authConnectionId: 'auth-1',
      candidateCount: 2,
      facebookPageCandidateCount: 1,
      instagramCandidateCount: 1,
      staleRowCount: 2,
    });
  });

  it('only refreshes requested Meta audience providers when scoped', async () => {
    const tokenEncryptionService = {
      encrypt: jest.fn((value: string | null) => (value ? `encrypted:${value}` : null)),
    };
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'old-ig-connection', provider: 'INSTAGRAM', externalAccountId: 'old-ig' },
    ]);

    await upsertDiscoveredSources({
      authConnectionId: 'auth-1',
      encryptedAuthToken: 'stored-token',
      userId: 'user-1',
      tokenExpiresAt: null,
      tokenEncryptionService,
      providers: ['instagram'],
      candidates: [
        {
          provider: 'facebook_page',
          externalAccountId: 'page-1',
          externalAccountName: 'Brand Page',
          accessToken: 'page-token',
          metadata: { fanCount: 1200 },
        },
        {
          provider: 'instagram',
          externalAccountId: 'ig-1',
          externalAccountName: '@brand',
          accessToken: 'ig-token',
          parentExternalAccountId: 'page-1',
          metadata: { username: 'brand' },
        },
      ],
    });

    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledTimes(1);
    expect(mockPrisma.socialAudienceConnection.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ provider: 'INSTAGRAM' }),
    }));
    expect(mockPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        provider: { in: ['INSTAGRAM'] },
      }),
    }));
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['old-ig-connection'] } },
    }));
  });

  it.each([
    ['a sign-in selects every account', {}, { chosen: true, declined: true, returned: true, added: true }],
    ['a refresh keeps what somebody deselected', { refresh: true }, { chosen: true, declined: false, returned: true, added: true }],
    ['a limit stores no other account, and selects none that somebody deselected', { importsSelectedOnly: { instagram: ['chosen', 'declined'] } }, { chosen: true, declined: false }],
    ['a later refresh keeps the limit', { refresh: true, importsSelectedOnly: { instagram: ['chosen', 'declined'] } }, { chosen: true, declined: false }],
    ['an empty limit allows nothing', { refresh: true, importsSelectedOnly: { instagram: [] } }, {}],
    ['the limit for Pages says nothing about Instagram', { refresh: true, importsSelectedOnly: { facebook_page: [] } }, { chosen: true, declined: false, returned: true, added: true }],
  ])('%s', async (_name, options, expected) => {
    mockPrisma.socialAudienceConnection.count.mockResolvedValue(3);
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: '1', provider: 'INSTAGRAM', externalAccountId: 'chosen', isSelected: true, status: 'CONNECTED' }, { id: '2', provider: 'INSTAGRAM', externalAccountId: 'declined', isSelected: false, status: 'CONNECTED' },
      { id: '3', provider: 'INSTAGRAM', externalAccountId: 'returned', isSelected: false, status: 'DISCONNECTED' },
    ]);
    await upsertDiscoveredSources({
      authConnectionId: 'auth-1', encryptedAuthToken: 'stored-token', userId: 'user-1', workspaceId: 'workspace-1', tokenExpiresAt: null, tokenEncryptionService: { encrypt: (value: string | null) => value },
      candidates: ['chosen', 'declined', 'returned', 'added'].map((id) => ({ provider: 'instagram' as const, externalAccountId: id, externalAccountName: id, accessToken: 'token', parentExternalAccountId: null, metadata: {} })),
      ...options,
    } as never);
    const stored = mockPrisma.socialAudienceConnection.upsert.mock.calls.map(([{ create, update }]: any) => [create.externalAccountId, create.isSelected, update.isSelected]);
    expect(stored).toEqual(Object.entries(expected).map(([id, isSelected]) => [id, isSelected, isSelected]));
  });

  it('disconnects stale Meta sources when fresh discovery returns no candidates', async () => {
    const tokenEncryptionService = {
      encrypt: jest.fn(),
    };
    mockPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      { id: 'old-page-connection', provider: 'FACEBOOK_PAGE', externalAccountId: 'old-page' },
      { id: 'old-ig-connection', provider: 'INSTAGRAM', externalAccountId: 'old-ig' },
    ]);

    await upsertDiscoveredSources({
      authConnectionId: 'auth-1',
      encryptedAuthToken: 'stored-token',
      userId: 'user-1',
      tokenExpiresAt: null,
      tokenEncryptionService,
      candidates: [],
    });

    expect(mockPrisma.socialAudienceConnection.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.socialAudienceConnection.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-page-connection', 'old-ig-connection'] } },
      data: {
        isSelected: false,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
  });
});
