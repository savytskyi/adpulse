const mockPrisma = {
  socialAudienceAuthConnection: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
  },
  messagingConnection: {
    findMany: jest.fn(),
  },
};

const mockAssertActiveSubscription = jest.fn();
const mockConnectWhatsAppMessagingAccounts = jest.fn();
const mockListWhatsAppPhoneNumbers = jest.fn();
const mockRandomUUID = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: Object.assign(mockPrisma, { $executeRaw: jest.fn(), $transaction: (work: (tx: unknown) => unknown) => work(mockPrisma) }),
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: mockAssertActiveSubscription,
  assertActiveWorkspaceSubscription: mockAssertActiveSubscription,
}));

jest.mock('../../../modules/adPulse/conversations/messagingSubscriptionService', () => ({
  messagingSubscriptionService: {
    connectWhatsAppMessagingAccounts: mockConnectWhatsAppMessagingAccounts,
    listWhatsAppPhoneNumbers: mockListWhatsAppPhoneNumbers,
  },
}));

jest.mock('crypto', () => {
  const actualCrypto = jest.requireActual<typeof import('crypto')>('crypto');
  return {
    ...actualCrypto,
    randomUUID: mockRandomUUID,
  };
});

jest.mock('axios');

import { storeOAuthState } from '../../../utils/oauthState';
import axios from 'axios';
import { logger } from '../../../lib/logger';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import { WhatsAppMessagingAuthService } from '../../../modules/adPulse/conversations/whatsappMessagingAuthService';

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedLogger = logger as jest.Mocked<typeof logger>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const envKeys = [
  'AD_PULSE_TOKEN_ENCRYPTION_KEY',
  'AD_PULSE_WHATSAPP_MESSAGING_APP_ID',
  'AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET',
  'AD_PULSE_WHATSAPP_MESSAGING_API_VERSION',
  'AD_PULSE_WHATSAPP_MESSAGING_REDIRECT_URI',
  'AD_PULSE_WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID',
  'BACKEND_URL',
  'FRONTEND_URL',
] as const;

const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function restoreEnv() {
  envKeys.forEach((key) => {
    const originalValue = originalEnv[key];
    if (originalValue === undefined) {
      delete process.env[key];
      return;
    }

    process.env[key] = originalValue;
  });
}

describe('WhatsAppMessagingAuthService', () => {
  const tokenEncryptionService = new TokenEncryptionService();

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();

    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key-for-whatsapp-messaging';
    process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_ID = 'whatsapp-client-id';
    process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET = 'whatsapp-client-secret';
    process.env.AD_PULSE_WHATSAPP_MESSAGING_API_VERSION = '20.0';
    process.env.AD_PULSE_WHATSAPP_MESSAGING_REDIRECT_URI = 'https://api.example.com/api/ad-pulse/integrations/whatsapp-messaging/callback';
    process.env.AD_PULSE_WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID = 'business-login-config-1';
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.FRONTEND_URL = 'https://app.example.com';

    mockRandomUUID.mockReturnValue('state-1');
    mockAssertActiveSubscription.mockResolvedValue(undefined);
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue(null);
    mockPrisma.socialAudienceAuthConnection.upsert.mockResolvedValue({ id: 'auth-1' });
    mockPrisma.socialAudienceAuthConnection.update.mockResolvedValue({ id: 'auth-1' });
    mockPrisma.messagingConnection.findMany.mockResolvedValue([]);
    mockConnectWhatsAppMessagingAccounts.mockResolvedValue({ id: 'messaging-connection-1' });
    mockListWhatsAppPhoneNumbers.mockResolvedValue([]);
    mockedAxios.isAxiosError.mockImplementation((error: unknown): error is any => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));
    mockedAxios.get.mockReset();
  });

  afterEach(() => {
    restoreEnv();
    jest.useRealTimers();
  });

  it('starts WhatsApp Business Login with the configured signup config id', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: { keep: 'value' },
    });

    const result = await new WhatsAppMessagingAuthService().startConnection(testScope);
    const authUrl = new URL(result.authUrl);

    expect(mockAssertActiveSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(result.state).toBe('whatsapp_messaging:state-1');
    expect(authUrl.searchParams.get('auth_type')).toBe('rerequest');
    expect(authUrl.searchParams.get('client_id')).toBe('whatsapp-client-id');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://api.example.com/api/ad-pulse/integrations/whatsapp-messaging/callback');
    expect(authUrl.searchParams.get('config_id')).toBe('business-login-config-1');
    expect(authUrl.searchParams.get('override_default_response_type')).toBe('true');
    expect(authUrl.searchParams.get('return_scopes')).toBe('true');
    expect(authUrl.searchParams.get('scope')).toContain('business_management');
    expect(authUrl.searchParams.get('scope')).toContain('whatsapp_business_management');
    expect(authUrl.searchParams.get('scope')).toContain('whatsapp_business_messaging');
    expect(mockPrisma.socialAudienceAuthConnection.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_provider: {
          workspaceId: 'workspace-1',
          provider: 'whatsapp_messaging',
        },
      },
      update: {
        metadata: {
          keep: 'value',
          pendingState: storeOAuthState('whatsapp_messaging:state-1'),
          requestedProvider: 'whatsapp_messaging',
          requestedScopes: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
        },
      },
      create: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        provider: 'whatsapp_messaging',
        metadata: {
          pendingState: storeOAuthState('whatsapp_messaging:state-1'),
          requestedProvider: 'whatsapp_messaging',
          requestedScopes: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
        },
      },
    });
  });

  it('falls back to explicit WhatsApp approval scopes without a Business Login config id', async () => {
    delete process.env.AD_PULSE_WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID;

    const result = await new WhatsAppMessagingAuthService().startConnection(testScope);
    const authUrl = new URL(result.authUrl);

    expect(authUrl.searchParams.get('config_id')).toBeNull();
    expect(authUrl.searchParams.get('scope')).toContain('business_management');
    expect(authUrl.searchParams.get('scope')).toContain('whatsapp_business_management');
    expect(authUrl.searchParams.get('scope')).toContain('whatsapp_business_messaging');
  });

  it('builds frontend callback redirects for WhatsApp authorization results', () => {
    const redirectUrl = new URL(new WhatsAppMessagingAuthService().buildCallbackRedirectUrl({
      code: 'oauth-code',
      state: 'whatsapp_messaging:state-1',
      error_reason: 'user_denied',
    }));

    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe('https://app.example.com/app/integrations');
    expect(redirectUrl.searchParams.get('platform')).toBe('whatsapp-messaging');
    expect(redirectUrl.searchParams.get('code')).toBe('oauth-code');
    expect(redirectUrl.searchParams.get('state')).toBe('whatsapp_messaging:state-1');
    expect(redirectUrl.searchParams.get('whatsappAuthError')).toBe('user_denied');
  });

  it('completes OAuth, discovers WABAs and stores selectable phone-number candidates', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-12T12:00:00.000Z'));
    let savedMetadata: Record<string, unknown> | null = null;

    mockPrisma.socialAudienceAuthConnection.findUnique.mockImplementation(async () => {
      if (!savedMetadata) {
        return {
          id: 'auth-1',
          metadata: {
            pendingState: 'whatsapp_messaging:state-1',
            requestedProvider: 'whatsapp_messaging',
            keep: 'preserved',
          },
        };
      }

      return {
        id: 'auth-1',
        status: 'CONNECTED',
        metadata: savedMetadata,
      };
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockImplementation(async (input: any) => {
      savedMetadata = input.update.metadata;
      return { id: 'auth-1' };
    });
    mockPrisma.messagingConnection.findMany.mockResolvedValueOnce([
      { providerAccountId: 'phone-1', status: 'connected', lastError: null },
    ]);
    mockListWhatsAppPhoneNumbers.mockResolvedValue([
      {
        id: 'phone-1',
        displayName: 'Main Sales Line',
        metadata: { displayPhoneNumber: '+15550101' },
      },
    ]);
    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'short-lived-token', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({ data: { access_token: 'long-lived-token', expires_in: 60 * 24 * 60 * 60 } } as any)
      .mockResolvedValueOnce({ data: { id: 'external-user-1', name: 'Meta Owner' } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: 'business-1', name: 'Brand Business' }] } } as any)
      .mockResolvedValueOnce({ data: { data: [{ id: 'waba-1', name: 'Brand WABA' }] } } as any)
      .mockResolvedValueOnce({ data: { data: [] } } as any);

    const result = await new WhatsAppMessagingAuthService().completeConnection(testScope, 'oauth-code', 'whatsapp_messaging:state-1');

    expect(mockedAxios.get).toHaveBeenNthCalledWith(1, 'https://graph.facebook.com/v20.0/oauth/access_token', expect.objectContaining({
      params: {
        client_id: 'whatsapp-client-id',
        client_secret: 'whatsapp-client-secret',
        redirect_uri: 'https://api.example.com/api/ad-pulse/integrations/whatsapp-messaging/callback',
        code: 'oauth-code',
      },
    }));
    expect(mockListWhatsAppPhoneNumbers).toHaveBeenCalledWith('waba-1', 'long-lived-token');

    const upsertInput = mockPrisma.socialAudienceAuthConnection.upsert.mock.calls[0][0];
    expect(tokenEncryptionService.decrypt(upsertInput.update.encryptedAccessToken)).toBe('long-lived-token');
    expect(upsertInput.update.status).toBe('CONNECTED');
    expect(savedMetadata).toEqual(expect.objectContaining({
      keep: 'preserved',
      source: 'whatsapp_embedded_signup',
      profileName: 'Meta Owner',
      whatsappMessagingCandidatesRefreshedAt: '2026-05-12T12:00:00.000Z',
    }));
    const storedCandidates = savedMetadata?.whatsappMessagingCandidates as Array<Record<string, unknown>>;
    expect(storedCandidates).toHaveLength(1);
    expect(storedCandidates[0]).toEqual(expect.objectContaining({
      id: 'whatsapp_business:waba-1:phone-1',
      wabaId: 'waba-1',
      phoneNumberId: 'phone-1',
      displayName: 'Main Sales Line',
    }));
    expect(tokenEncryptionService.decrypt(storedCandidates[0].encryptedAccessToken as string)).toBe('long-lived-token');
    expect(result).toEqual(expect.objectContaining({
      isConfigured: true,
      authStatus: 'CONNECTED',
      selectedAccountIds: ['whatsapp_business:waba-1:phone-1'],
    }));
  });

  it('persists OAuth diagnostics and returns a client error when WhatsApp business discovery fails', async () => {
    let savedMetadata: Record<string, unknown> | null = null;
    const graphError = {
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: { status: 400, data: { error: { message: 'Missing business permissions' } } },
    };

    mockPrisma.socialAudienceAuthConnection.findUnique.mockImplementation(async () => {
      if (!savedMetadata) {
        return {
          id: 'auth-1',
          metadata: {
            pendingState: 'whatsapp_messaging:state-1',
            requestedProvider: 'whatsapp_messaging',
          },
        };
      }

      return {
        id: 'auth-1',
        status: 'CONNECTED',
        metadata: savedMetadata,
      };
    });
    mockPrisma.socialAudienceAuthConnection.upsert.mockImplementation(async (input: any) => {
      savedMetadata = input.update.metadata;
      return { id: 'auth-1' };
    });
    mockedAxios.get
      .mockResolvedValueOnce({ data: { access_token: 'short-lived-token', expires_in: 3600 } } as any)
      .mockResolvedValueOnce({ data: { access_token: 'long-lived-token', expires_in: 60 * 24 * 60 * 60 } } as any)
      .mockResolvedValueOnce({ data: { id: 'external-user-1', name: 'Meta Owner' } } as any)
      .mockRejectedValueOnce(graphError);

    await expect(new WhatsAppMessagingAuthService().completeConnection(testScope, 'oauth-code', 'whatsapp_messaging:state-1'))
      .rejects.toMatchObject({
        name: 'BadRequestError',
        statusCode: 400,
        message: 'WhatsApp messaging connection failed during account discovery',
      });

    expect(savedMetadata?.whatsappMessagingCandidates).toEqual([]);
    expect(savedMetadata?.whatsappMessagingDiscoveryError).toBe('WhatsApp account discovery failed');
    expect(mockedLogger.warn).toHaveBeenCalledWith('whatsapp_messaging_business_discovery_failed', expect.objectContaining({
      userId: 'user-1',
      error: expect.anything(),
    }));
  });

  it('returns a client error when Meta rejects WhatsApp OAuth completion', async () => {
    const graphError = {
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: { status: 400, data: { error: { message: 'Redirect URI mismatch' } } },
    };

    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      metadata: {
        pendingState: 'whatsapp_messaging:state-1',
        requestedProvider: 'whatsapp_messaging',
      },
    });
    mockedAxios.get.mockRejectedValueOnce(graphError);

    await expect(new WhatsAppMessagingAuthService().completeConnection(testScope, 'oauth-code', 'whatsapp_messaging:state-1'))
      .rejects.toMatchObject({
        name: 'BadRequestError',
        statusCode: 400,
        message: 'WhatsApp messaging connection failed',
      });
    expect(mockedLogger.warn).toHaveBeenCalledWith('whatsapp_messaging_oauth_complete_failed', expect.objectContaining({
      userId: 'user-1',
      authConnectionId: 'auth-1',
      error: expect.anything(),
    }));
  });

  it('connects selected WhatsApp phone numbers with encrypted OAuth credentials', async () => {
    const encryptedToken = tokenEncryptionService.encrypt('long-lived-token');
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      metadata: {
        whatsappMessagingCandidates: [{
          id: 'whatsapp_business:waba-1:phone-1',
          wabaId: 'waba-1',
          phoneNumberId: 'phone-1',
          displayName: 'Main Sales Line',
          encryptedAccessToken: encryptedToken,
          tokenExpiresAt: '2026-07-11T12:00:00.000Z',
          metadata: { wabaName: 'Brand WABA' },
        }],
      },
    });

    await new WhatsAppMessagingAuthService().selectAccounts(testScope, ['whatsapp_business:waba-1:phone-1']);

    expect(mockConnectWhatsAppMessagingAccounts).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      wabaId: 'waba-1',
      phoneNumberId: 'phone-1',
      displayName: 'Main Sales Line',
      encryptedAccessToken: encryptedToken,
      permissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
      metadata: expect.objectContaining({
        setupMode: 'whatsapp_messaging_oauth_selection',
        whatsappMessagingAuthConnectionId: 'auth-1',
      }),
      requireSubscriptionToken: true,
      discoverPhoneNumbers: false,
    }));
  });

  it('rejects selected WhatsApp phone numbers that are not in the latest OAuth candidates', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'CONNECTED',
      metadata: {
        whatsappMessagingCandidates: [{
          id: 'whatsapp_business:waba-1:phone-1',
          wabaId: 'waba-1',
          phoneNumberId: 'phone-1',
          displayName: 'Main Sales Line',
          encryptedAccessToken: tokenEncryptionService.encrypt('long-lived-token'),
          tokenExpiresAt: null,
          metadata: null,
        }],
      },
    });

    await expect(new WhatsAppMessagingAuthService().selectAccounts(testScope, ['whatsapp_business:waba-2:phone-2']))
      .rejects.toThrow('One or more selected WhatsApp phone numbers are no longer available');

    expect(mockConnectWhatsAppMessagingAccounts).not.toHaveBeenCalled();
  });

  it('requires a connected WhatsApp OAuth auth connection before selecting phone numbers', async () => {
    mockPrisma.socialAudienceAuthConnection.findUnique.mockResolvedValue({
      id: 'auth-1',
      status: 'DISCONNECTED',
      metadata: {},
    });

    await expect(new WhatsAppMessagingAuthService().selectAccounts(testScope, ['whatsapp_business:waba-1:phone-1']))
      .rejects.toThrow('Connect WhatsApp messaging before selecting phone numbers');

    expect(mockConnectWhatsAppMessagingAccounts).not.toHaveBeenCalled();
  });
});
