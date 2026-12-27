import axios from 'axios';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { MessagingSubscriptionService } from '../../../modules/adPulse/conversations/messagingSubscriptionService';

jest.mock('../../../modules/adPulse/lifecycle/providerDisconnect', () => ({
  // The real transaction, revocation and scheduling run in integration/dataLifecycle.test.ts.
  disconnectProviderAccess: jest.fn(async (_workspaceId: string, _provider: string, clear: (tx: unknown) => Promise<unknown>) => {
    const database = jest.requireMock('../../../lib/database');
    await clear(database.default ?? database);
    return [];
  }),
}));
jest.mock('../../../lib/database', () => ({
  $queryRaw: jest.fn(),
  messagingConnection: {
    count: jest.fn(),
    create: jest.fn(),
    deleteMany: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  socialAudienceConnection: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  socialAudienceAuthConnection: {
    updateMany: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const tokenEncryptionService = new TokenEncryptionService();
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function encryptedToken(value: string) {
  return tokenEncryptionService.encrypt(value)!;
}

function formValue(callIndex: number, key: string) {
  const body = mockedAxios.post.mock.calls[callIndex][1] as URLSearchParams;
  return body.get(key);
}

describe('MessagingSubscriptionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AD_PULSE_META_MESSAGING_API_VERSION = '20.0';
    delete process.env.AD_PULSE_META_MESSAGING_APP_ID;
    delete process.env.AD_PULSE_META_MESSAGING_APP_SECRET;
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
    mockedAxios.post.mockResolvedValue({ data: { success: true } } as any);
    mockedAxios.delete.mockResolvedValue({ data: { success: true } } as any);
    mockedAxios.get.mockResolvedValue({ data: { data: [] } } as any);
    mockedPrisma.$queryRaw.mockResolvedValue([] as any);
    mockedPrisma.messagingConnection.count.mockResolvedValue(0 as any);
    mockedPrisma.messagingConnection.findFirst.mockResolvedValue(null as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.messagingConnection.create.mockImplementation(async (input: any) => ({ id: `connection-${mockedPrisma.messagingConnection.create.mock.calls.length}`, ...input.data }));
    mockedPrisma.messagingConnection.deleteMany.mockResolvedValue({ count: 0 } as any);
    mockedPrisma.messagingConnection.update.mockImplementation(async (input: any) => ({ id: input.where.id, ...input.data }));
    mockedPrisma.socialAudienceConnection.findFirst.mockResolvedValue(null as any);
    mockedPrisma.socialAudienceConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.socialAudienceConnection.update.mockImplementation(async (input: any) => ({ id: input.where.id, ...input.data }));
    mockedPrisma.socialAudienceAuthConnection.updateMany.mockResolvedValue({ count: 0 } as any);
  });

  afterEach(() => {
    delete process.env.AD_PULSE_META_MESSAGING_API_VERSION;
    delete process.env.AD_PULSE_META_MESSAGING_APP_ID;
    delete process.env.AD_PULSE_META_MESSAGING_APP_SECRET;
  });

  it('subscribes and stores every selected Facebook Page messaging account', async () => {
    await new MessagingSubscriptionService().connectSelectedAudienceSources({
      userId: 'user-1',
      provider: 'facebook_page',
      sources: [
        {
          id: 'source-page-1',
          externalAccountId: 'page-1',
          externalAccountName: 'Main Page',
          encryptedAccessToken: encryptedToken('page-token-1'),
          tokenExpiresAt: new Date('2026-06-01T00:00:00.000Z'),
          metadata: { category: 'education' },
        },
        {
          id: 'source-page-2',
          externalAccountId: 'page-2',
          externalAccountName: 'Backup Page',
          encryptedAccessToken: encryptedToken('page-token-2'),
          tokenExpiresAt: null,
          metadata: null,
        },
      ],
    });

    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v20.0/page-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(formValue(0, 'access_token')).toBe('page-token-1');
    expect(formValue(0, 'subscribed_fields')).toBe('messages,messaging_postbacks,message_deliveries,message_reads,messaging_referrals');
    expect(formValue(1, 'access_token')).toBe('page-token-2');
    expect(mockedLogger.info).toHaveBeenCalledWith('meta_messaging_webhook_subscription_started', expect.objectContaining({
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
      subscriptionTargetId: 'page-1',
      subscribedFields: ['messages', 'messaging_postbacks', 'message_deliveries', 'message_reads', 'messaging_referrals'],
    }));
    expect(mockedLogger.info).toHaveBeenCalledWith('meta_messaging_webhook_subscription_succeeded', expect.objectContaining({
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
      subscriptionTargetId: 'page-1',
    }));

    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledTimes(2);
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        userId: 'user-1',
        provider: 'facebook_messenger',
        providerAccountId: 'page-1',
        displayName: 'Main Page',
        status: 'connected',
        lastError: null,
        permissions: ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement'],
        metadata: expect.objectContaining({
          audienceConnectionId: 'source-page-1',
          category: 'education',
          setupMode: 'meta_audience_selection',
          webhookSubscribed: true,
        }),
      }),
    });
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        providerAccountId: 'page-2',
        displayName: 'Backup Page',
        status: 'connected',
      }),
    });
  });

  it('continues across selected Instagram accounts when one subscription fails', async () => {
    mockedAxios.post
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 400, data: { error: { message: 'Missing instagram_manage_messages' } } },
      })
      .mockResolvedValueOnce({ data: { success: true } } as any);

    await new MessagingSubscriptionService().connectSelectedAudienceSources({
      userId: 'user-1',
      provider: 'instagram',
      sources: [
        {
          id: 'source-ig-1',
          externalAccountId: 'ig-1',
          externalAccountName: '@main',
          encryptedAccessToken: encryptedToken('page-token-1'),
          metadata: { linkedPageId: 'page-1' },
        },
        {
          id: 'source-ig-2',
          externalAccountId: 'ig-2',
          externalAccountName: '@backup',
          encryptedAccessToken: encryptedToken('page-token-2'),
          metadata: { linkedPageId: 'page-2' },
        },
      ],
    });

    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v20.0/page-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(mockedAxios.post).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v20.0/page-2/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(formValue(0, 'access_token')).toBe('page-token-1');
    expect(formValue(1, 'access_token')).toBe('page-token-2');
    expect(formValue(0, 'subscribed_fields')).toBe('messages,messaging_postbacks');
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        status: 'error',
        lastError: 'Meta webhook subscription failed. Check permissions and reconnect the account.',
          metadata: expect.objectContaining({
            webhookSubscribed: false,
            webhookSubscriptionError: 'Meta webhook subscription failed. Check permissions and reconnect the account.',
            webhookSubscriptionTargetId: 'page-1',
          }),
        }),
    });
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        providerAccountId: 'ig-2',
        status: 'connected',
        lastError: null,
        metadata: expect.objectContaining({
          webhookSubscriptionTargetId: 'page-2',
        }),
      }),
    });
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_subscription_failed', expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      subscriptionTargetId: 'page-1',
    }));
  });

  it('retries Instagram subscriptions with messages only when optional fields are rejected', async () => {
    mockedAxios.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 400, data: { error: { message: '(#3) Application does not have the granular permission to make this API call.' } } },
    });

    await new MessagingSubscriptionService().connectMetaMessagingAccount({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@main',
      encryptedAccessToken: encryptedToken('page-token-1'),
      metadata: { linkedPageId: 'page-1' },
      requireSubscriptionToken: true,
    });

    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(formValue(0, 'subscribed_fields')).toBe('messages,messaging_postbacks');
    expect(formValue(1, 'subscribed_fields')).toBe('messages');
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_subscription_retrying_minimal_fields', expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      subscriptionTargetId: 'page-1',
      subscribedFields: ['messages', 'messaging_postbacks'],
      retrySubscribedFields: ['messages'],
    }));
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        status: 'connected',
        lastError: null,
        metadata: expect.objectContaining({
          webhookSubscribed: true,
          webhookSubscribedFields: ['messages'],
          webhookSubscriptionFallbackFromFields: ['messages', 'messaging_postbacks'],
          webhookSubscriptionTargetId: 'page-1',
        }),
      }),
    });
  });

  it('logs Meta granular scope diagnostics when Instagram subscription is rejected', async () => {
    process.env.AD_PULSE_META_MESSAGING_APP_ID = 'app-1';
    process.env.AD_PULSE_META_MESSAGING_APP_SECRET = 'secret-1';
    const granularPermissionError = {
      isAxiosError: true,
      response: { status: 400, data: { error: { message: '(#3) Application does not have the granular permission to make this API call.' } } },
    };
    mockedAxios.post
      .mockRejectedValueOnce(granularPermissionError)
      .mockRejectedValueOnce(granularPermissionError);
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: {
          is_valid: true,
          app_id: 'app-1',
          granular_scopes: [
            { scope: 'instagram_manage_messages', target_ids: ['other-ig'] },
            { scope: 'pages_messaging', target_ids: ['page-1'] },
          ],
        },
      },
    } as any);

    await new MessagingSubscriptionService().connectMetaMessagingAccount({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@main',
      encryptedAccessToken: encryptedToken('page-token-1'),
      metadata: { linkedPageId: 'page-1' },
      requireSubscriptionToken: true,
    });

    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(formValue(0, 'subscribed_fields')).toBe('messages,messaging_postbacks');
    expect(formValue(1, 'subscribed_fields')).toBe('messages');

    expect(mockedAxios.get).toHaveBeenCalledWith('https://graph.facebook.com/v20.0/debug_token', expect.objectContaining({
      params: {
        input_token: 'page-token-1',
        access_token: 'app-1|secret-1',
      },
    }));
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_granular_scope_diagnostic', expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      linkedPageId: 'page-1',
      requiredPermission: 'instagram_manage_messages',
      requiredPermissionPresent: true,
      requiredPermissionTargetCount: 1,
      requiredPermissionIncludesAccount: false,
      requiredPermissionIncludesLinkedPage: false,
      requiredPermissionTargetIdsSample: ['other-ig'],
      scopeTargetDiagnostics: expect.arrayContaining([
        expect.objectContaining({
          scope: 'instagram_manage_messages',
          present: true,
          targetCount: 1,
          includesAccount: false,
          includesLinkedPage: false,
          targetIdsSample: ['other-ig'],
        }),
        expect.objectContaining({
          scope: 'pages_messaging',
          present: true,
          targetCount: 1,
          includesAccount: false,
          includesLinkedPage: true,
          targetIdsSample: ['page-1'],
        }),
        expect.objectContaining({
          scope: 'pages_manage_metadata',
          present: false,
          targetCount: 0,
          includesAccount: false,
          includesLinkedPage: false,
        }),
      ]),
    }));
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_subscription_failed', expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      subscriptionTargetId: 'page-1',
      error: expect.anything(),
      userFacingError: expect.stringContaining('Instagram Messaging/Webhooks'),
    }));
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        status: 'error',
        lastError: expect.stringContaining('Instagram Messaging/Webhooks'),
        metadata: expect.objectContaining({
          webhookSubscribed: false,
          webhookSubscriptionError: expect.stringContaining('Instagram Messaging/Webhooks'),

          webhookSubscriptionTargetId: 'page-1',
        }),
      }),
    });
  });

  it('uses the stored Page token for Instagram webhook subscriptions when a linked Page is present', async () => {
    const encryptedPageToken = encryptedToken('page-token-1');
    const encryptedUserToken = encryptedToken('user-token-1');

    await new MessagingSubscriptionService().connectMetaMessagingAccount({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@main',
      encryptedAccessToken: encryptedPageToken,
      encryptedSubscriptionAccessToken: encryptedUserToken,
      metadata: { linkedPageId: 'page-1' },
      requireSubscriptionToken: true,
    });

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/page-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(formValue(0, 'access_token')).toBe('page-token-1');
    const createInput = mockedPrisma.messagingConnection.create.mock.calls[0][0] as any;
    expect(tokenEncryptionService.decrypt(createInput.data.encryptedAccessToken)).toBe('page-token-1');
  });

  it('subscribes Instagram messaging by Instagram account id when the linked Page ID is missing', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { success: true } } as any);

    await new MessagingSubscriptionService().connectMetaMessagingAccount({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@main',
      encryptedAccessToken: encryptedToken('ig-token-1'),
      requireSubscriptionToken: true,
    });

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/ig-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        status: 'connected',
        lastError: null,
        metadata: expect.objectContaining({
          webhookSubscribed: true,
          webhookSubscriptionTargetId: 'ig-1',
        }),
      }),
    });
  });

  it('stores and logs a clear Instagram subscription error when the token is missing', async () => {
    await new MessagingSubscriptionService().connectMetaMessagingAccount({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      displayName: '@main',
      encryptedAccessToken: null,
      metadata: { linkedPageId: 'page-1' },
      requireSubscriptionToken: true,
    });

    expect(mockedAxios.post).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_webhook_subscription_skipped', expect.objectContaining({
      userId: 'user-1',
      provider: 'instagram_messaging',
      providerAccountId: 'ig-1',
      subscriptionTargetId: 'page-1',
      reason: 'access_token_missing',
      credentialRequired: true,
    }));
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        status: 'error',
        lastError: 'Meta messaging access token is missing',
        metadata: expect.objectContaining({
          webhookSubscribed: false,
          webhookSubscriptionError: 'Meta messaging access token is missing',
        }),
      }),
    });
  });

  it('skips selected audience accounts already owned by another workspace', async () => {
    mockedPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'other-connection' }] as any);
    mockedPrisma.socialAudienceConnection.findFirst.mockResolvedValueOnce({
      id: 'audience-source-1',
      metadata: { username: 'main' },
    } as any);

    await new MessagingSubscriptionService().connectSelectedAudienceSources({
      userId: 'user-1',
      provider: 'instagram',
      sources: [{
        id: 'source-ig-1',
        externalAccountId: 'ig-1',
        externalAccountName: '@main',
        encryptedAccessToken: encryptedToken('ig-token-1'),
        metadata: null,
      }],
    });

    expect(mockedAxios.post).not.toHaveBeenCalled();
    expect(mockedPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.messagingConnection.findFirst).not.toHaveBeenCalled();
    expect(mockedPrisma.messagingConnection.create).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_connection_setup_failed', expect.objectContaining({
      providerAccountId: 'ig-1',
      error: expect.anything(),
    }));
    expect(mockedPrisma.socialAudienceConnection.update).toHaveBeenCalledWith({
      where: { id: 'audience-source-1' },
      data: {
        metadata: expect.objectContaining({
          username: 'main',
          messagingSetupError: 'This messaging account is already connected to another workspace',
          messagingSetupProvider: 'instagram_messaging',
          messagingSetupStatus: 'error',
          messagingSetupFailedAt: expect.any(String),
        }),
      },
    });
  });

  it('keeps a successful messaging connection when clearing stale audience setup errors fails', async () => {
    mockedPrisma.socialAudienceConnection.findFirst.mockRejectedValueOnce(new Error('metadata unavailable'));

    await new MessagingSubscriptionService().connectSelectedAudienceSources({
      userId: 'user-1',
      provider: 'facebook_page',
      sources: [{
        id: 'source-page-1',
        externalAccountId: 'page-1',
        externalAccountName: 'Main Page',
        encryptedAccessToken: encryptedToken('page-token-1'),
        metadata: null,
      }],
    });

    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'facebook_messenger',
        providerAccountId: 'page-1',
        status: 'connected',
        lastError: null,
      }),
    });
    expect(mockedLogger.warn).toHaveBeenCalledWith('meta_messaging_connection_setup_error_clear_failed', expect.objectContaining({
      providerAccountId: 'page-1',
      error: expect.anything(),
    }));
    expect(mockedLogger.warn).not.toHaveBeenCalledWith('meta_messaging_connection_setup_failed', expect.anything());
  });

  it('subscribes a WABA and stores every discovered WhatsApp phone number', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        data: [
          { id: 'phone-number-1', display_phone_number: '+155501', verified_name: 'Main Line' },
          { id: 'phone-number-2', display_phone_number: '+155502', verified_name: 'Support Line' },
        ],
      },
    } as any);

    await new MessagingSubscriptionService().connectWhatsAppMessagingAccounts({
      userId: 'user-1',
      wabaId: 'waba-1',
      phoneNumberId: 'phone-number-1',
      displayName: 'Primary WhatsApp',
      accessToken: 'whatsapp-token-1',
      webhookVerifyToken: 'verify-token-1',
      metadata: { setupSource: 'test' },
    });

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/waba-1/subscribed_apps',
      expect.any(URLSearchParams),
      expect.objectContaining({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    );
    expect(formValue(0, 'access_token')).toBe('whatsapp-token-1');
    expect(formValue(0, 'subscribed_fields')).toBeNull();
    expect(mockedAxios.get).toHaveBeenCalledWith('https://graph.facebook.com/v20.0/waba-1/phone_numbers', expect.objectContaining({
      params: expect.objectContaining({ fields: 'id,display_phone_number,verified_name' }),
    }));

    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledTimes(2);
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        userId: 'user-1',
        provider: 'whatsapp_business',
        providerAccountId: 'phone-number-1',
        displayName: 'Primary WhatsApp',
        status: 'connected',
        permissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
        metadata: expect.objectContaining({
          wabaId: 'waba-1',
          phoneNumberId: 'phone-number-1',
          webhookSubscribed: true,
          setupSource: 'test',
        }),
      }),
    });
    expect(mockedPrisma.messagingConnection.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        providerAccountId: 'phone-number-2',
        displayName: 'Support Line',
        metadata: expect.objectContaining({
          displayPhoneNumber: '+155502',
          verifiedName: 'Support Line',
        }),
      }),
    });
  });

  it('keeps the provided WhatsApp phone number when phone discovery fails', async () => {
    mockedAxios.get.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 400, data: { error: { message: 'Cannot read phone numbers' } } },
    });

    await new MessagingSubscriptionService().connectWhatsAppMessagingAccounts({
      userId: 'user-1',
      wabaId: 'waba-1',
      phoneNumberId: 'phone-number-1',
      accessToken: 'whatsapp-token-1',
    });

    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledTimes(1);
    expect(mockedPrisma.messagingConnection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        providerAccountId: 'phone-number-1',
        status: 'error',
        lastError: 'WhatsApp phone number discovery failed',
        metadata: expect.objectContaining({ phoneNumberDiscoveryError: 'WhatsApp phone number discovery failed' }),
      }),
    });
    expect(mockedLogger.warn).toHaveBeenCalledWith('whatsapp_messaging_phone_number_discovery_failed', expect.objectContaining({
      wabaId: 'waba-1',
      error: expect.anything(),
    }));
  });

  it('unsubscribes Meta messaging webhooks before deleting local connections', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        id: 'connection-1',
        provider: 'facebook_messenger',
        providerAccountId: 'page-1',
        encryptedAccessToken: encryptedToken('page-token-1'),
        metadata: null,
      },
    ] as any);

    const result = await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'facebook_messenger');

    expect(mockedAxios.delete).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/page-1/subscribed_apps',
      expect.objectContaining({ params: { access_token: 'page-token-1' } }),
    );
    expect(mockedPrisma.messagingConnection.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'facebook_messenger' },
    });
    expect(result).toEqual({
      provider: 'facebook_messenger',
      disconnectedConnectionCount: 1,
      webhookUnsubscribeCount: 1,
    });
  });

  it('unsubscribes Instagram messaging webhooks from the stored subscription target', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        id: 'connection-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        encryptedAccessToken: encryptedToken('page-token-1'),
        metadata: { webhookSubscriptionTargetId: 'page-1', linkedPageId: 'page-1' },
      },
    ] as any);

    const result = await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'instagram_messaging');

    expect(mockedAxios.delete).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/page-1/subscribed_apps',
      expect.objectContaining({ params: { access_token: 'page-token-1' } }),
    );
    expect(mockedPrisma.messagingConnection.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'instagram_messaging' },
    });
    expect(result).toEqual({
      provider: 'instagram_messaging',
      disconnectedConnectionCount: 1,
      webhookUnsubscribeCount: 1,
    });
  });

  it('still deletes local messaging connections when webhook unsubscribe fails', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        id: 'connection-1',
        provider: 'facebook_messenger',
        providerAccountId: 'page-1',
        encryptedAccessToken: encryptedToken('expired-page-token'),
        metadata: null,
      },
    ] as any);
    mockedAxios.delete.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 400, data: { error: { message: 'Invalid OAuth access token' } } },
    });

    const result = await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'facebook_messenger');

    expect(mockedLogger.warn).toHaveBeenCalledWith('messaging_webhook_unsubscribe_failed', expect.objectContaining({
      userId: 'user-1',
      provider: 'facebook_messenger',
      providerAccountId: 'page-1',
      error: expect.anything(),
    }));
    expect(mockedPrisma.messagingConnection.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'facebook_messenger' },
    });
    expect(result).toEqual({
      provider: 'facebook_messenger',
      disconnectedConnectionCount: 1,
      webhookUnsubscribeCount: 1,
    });
  });

  it('deduplicates WhatsApp WABA webhook unsubscribe calls before deleting phone connections', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        id: 'connection-1',
        provider: 'whatsapp_business',
        providerAccountId: 'phone-number-1',
        encryptedAccessToken: encryptedToken('whatsapp-token-1'),
        metadata: { wabaId: 'waba-1' },
      },
      {
        id: 'connection-2',
        provider: 'whatsapp_business',
        providerAccountId: 'phone-number-2',
        encryptedAccessToken: encryptedToken('whatsapp-token-1'),
        metadata: { wabaId: 'waba-1' },
      },
    ] as any);

    const result = await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'whatsapp_business_messaging');

    expect(mockedAxios.delete).toHaveBeenCalledTimes(1);
    expect(mockedAxios.delete).toHaveBeenCalledWith(
      'https://graph.facebook.com/v20.0/waba-1/subscribed_apps',
      expect.objectContaining({ params: { access_token: 'whatsapp-token-1' } }),
    );
    expect(mockedPrisma.messagingConnection.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'whatsapp_business' },
    });
    expect(mockedPrisma.messagingConnection.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: { in: ['whatsapp_business'] },
        status: { not: 'disconnected' },
      },
    });
    expect(mockedPrisma.socialAudienceAuthConnection.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'whatsapp_messaging' },
      data: expect.objectContaining({
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        status: 'DISCONNECTED',
        metadata: expect.anything(),
      }),
    });
    expect(result).toEqual({
      provider: 'whatsapp_business_messaging',
      disconnectedConnectionCount: 2,
      webhookUnsubscribeCount: 1,
    });
  });

  it('keeps shared Meta messaging auth while another Meta messaging provider remains connected', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      {
        id: 'connection-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        encryptedAccessToken: encryptedToken('ig-token-1'),
        metadata: null,
      },
    ] as any);
    mockedPrisma.messagingConnection.count.mockResolvedValueOnce(1 as any);

    await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'instagram_messaging');

    expect(mockedPrisma.messagingConnection.count).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: { in: ['instagram_messaging', 'facebook_messenger'] },
        status: { not: 'disconnected' },
      },
    });
    expect(mockedPrisma.socialAudienceAuthConnection.updateMany).not.toHaveBeenCalled();
  });

  it('clears stale audience setup errors when disconnecting Meta messaging without stored connections', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValueOnce([] as any);
    mockedPrisma.socialAudienceConnection.findMany.mockResolvedValueOnce([{
      id: 'audience-source-1',
      metadata: {
        username: 'main',
        messagingSetupError: 'This messaging account is already connected to another workspace',
        messagingSetupProvider: 'instagram_messaging',
        messagingSetupStatus: 'error',
        messagingSetupFailedAt: '2026-05-13T10:00:00.000Z',
      },
    }] as any);

    const result = await new MessagingSubscriptionService().disconnectMessagingProvider(testScope, 'instagram_messaging');

    expect(mockedAxios.delete).not.toHaveBeenCalled();
    expect(mockedPrisma.messagingConnection.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'instagram_messaging' },
    });
    expect(mockedPrisma.socialAudienceConnection.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', workspaceId: 'workspace-1', provider: 'INSTAGRAM' },
      select: { id: true, metadata: true },
    });
    expect(mockedPrisma.socialAudienceConnection.update).toHaveBeenCalledWith({
      where: { id: 'audience-source-1' },
      data: { metadata: { username: 'main' } },
    });
    expect(result).toEqual({
      provider: 'instagram_messaging',
      disconnectedConnectionCount: 0,
      webhookUnsubscribeCount: 0,
    });
  });
});
