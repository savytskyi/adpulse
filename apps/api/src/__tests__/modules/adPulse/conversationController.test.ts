import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const mockMetaMessagingAuthService = {
  buildCallbackRedirectUrl: jest.fn(),
  startConnection: jest.fn(),
  completeConnection: jest.fn(),
  listAvailableAccounts: jest.fn(),
  selectAccounts: jest.fn(),
};

const mockWhatsAppMessagingAuthService = {
  buildCallbackRedirectUrl: jest.fn(),
  startConnection: jest.fn(),
  completeConnection: jest.fn(),
  listAvailableAccounts: jest.fn(),
  selectAccounts: jest.fn(),
};

jest.mock('../../../lib/database', () => ({
  messagingConnection: {
    findFirst: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/conversations/metaMessagingAuthService', () => ({
  metaMessagingAuthService: mockMetaMessagingAuthService,
}));

jest.mock('../../../modules/adPulse/conversations/whatsappMessagingAuthService', () => ({
  whatsappMessagingAuthService: mockWhatsAppMessagingAuthService,
}));

import {
  completeMetaMessagingAuth,
  completeWhatsAppMessagingAuth,
  handleMetaMessagingWebhook,
  handleWhatsAppMessagingWebhook,
  listMetaMessagingAccounts,
  listWhatsAppMessagingAccounts,
  metaMessagingAuthCallback,
  selectMetaMessagingAccounts,
  selectWhatsAppMessagingAccounts,
  startMetaMessagingAuth,
  startWhatsAppMessagingAuth,
  whatsappMessagingAuthCallback,
  verifyWhatsAppMessagingWebhook,
  verifyMetaMessagingWebhook,
} from '../../../modules/adPulse/conversations/conversationController';
import prisma from '../../../lib/database';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildResponse() {
  const res = {
    json: jest.fn(),
    redirect: jest.fn(),
    send: jest.fn(),
    status: jest.fn(),
  } as unknown as Response & {
    json: jest.Mock;
    redirect: jest.Mock;
    send: jest.Mock;
    status: jest.Mock;
  };
  res.status.mockReturnValue(res);
  return res;
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function buildMetaPostRequest(body: Record<string, unknown>, secret = 'meta-secret', signature?: string) {
  const rawBody = JSON.stringify(body);
  const resolvedSignature = signature
    || `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const headers = {
    'x-hub-signature-256': resolvedSignature,
  };

  return {
    body,
    rawBody,
    get: jest.fn((name: string) => headers[name.toLowerCase() as keyof typeof headers]),
  } as unknown as Request & { rawBody: string };
}

describe('conversationController Meta messaging webhook skeleton', () => {
  const originalVerifyToken = process.env.AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN;
  const originalWhatsAppVerifyToken = process.env.AD_PULSE_WHATSAPP_MESSAGING_WEBHOOK_VERIFY_TOKEN;
  const originalMessagingAppSecret = process.env.AD_PULSE_META_MESSAGING_APP_SECRET;
  const originalWhatsAppAppSecret = process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET;
  const originalMetaAppSecret = process.env.AD_PULSE_META_APP_SECRET;
  const originalFacebookAppSecret = process.env.FACEBOOK_APP_SECRET;

  afterEach(() => {
    jest.clearAllMocks();
    restoreEnv('AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN', originalVerifyToken);
    restoreEnv('AD_PULSE_WHATSAPP_MESSAGING_WEBHOOK_VERIFY_TOKEN', originalWhatsAppVerifyToken);
    restoreEnv('AD_PULSE_META_MESSAGING_APP_SECRET', originalMessagingAppSecret);
    restoreEnv('AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET', originalWhatsAppAppSecret);
    restoreEnv('AD_PULSE_META_APP_SECRET', originalMetaAppSecret);
    restoreEnv('FACEBOOK_APP_SECRET', originalFacebookAppSecret);
  });

  it('redirects Meta messaging OAuth callbacks back to the frontend', async () => {
    mockMetaMessagingAuthService.buildCallbackRedirectUrl.mockReturnValue('https://app.example.com/app/integrations?platform=meta-messaging');
    const res = buildResponse();

    await metaMessagingAuthCallback({
      query: {
        code: 'code-1',
        state: 'instagram_messaging:state-1',
      },
    } as unknown as Request, res);

    expect(mockMetaMessagingAuthService.buildCallbackRedirectUrl).toHaveBeenCalledWith({
      code: 'code-1',
      state: 'instagram_messaging:state-1',
      error: null,
      error_reason: null,
    });
    expect(res.redirect).toHaveBeenCalledWith('https://app.example.com/app/integrations?platform=meta-messaging');
  });

  it('redirects WhatsApp messaging OAuth callbacks back to the frontend', async () => {
    mockWhatsAppMessagingAuthService.buildCallbackRedirectUrl.mockReturnValue('https://app.example.com/app/integrations?platform=whatsapp-messaging');
    const res = buildResponse();

    await whatsappMessagingAuthCallback({
      query: {
        code: 'code-1',
        state: 'whatsapp_messaging:state-1',
      },
    } as unknown as Request, res);

    expect(mockWhatsAppMessagingAuthService.buildCallbackRedirectUrl).toHaveBeenCalledWith({
      code: 'code-1',
      state: 'whatsapp_messaging:state-1',
      error: null,
      error_reason: null,
    });
    expect(res.redirect).toHaveBeenCalledWith('https://app.example.com/app/integrations?platform=whatsapp-messaging');
  });

  it('routes Meta messaging OAuth account selection through the auth service', async () => {
    const res = buildResponse();
    const accountsResponse = {
      provider: 'instagram_messaging',
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    };
    mockMetaMessagingAuthService.startConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/oauth', state: 'instagram_messaging:state-1' });
    mockMetaMessagingAuthService.completeConnection.mockResolvedValue(accountsResponse);
    mockMetaMessagingAuthService.listAvailableAccounts.mockResolvedValue(accountsResponse);
    mockMetaMessagingAuthService.selectAccounts.mockResolvedValue(accountsResponse);
    const workspace = { id: 'workspace-1', ownerUserId: 'user-1', canWrite: true };

    await startMetaMessagingAuth({ user: { id: 'user-1' }, workspace, body: { provider: 'instagram_messaging' } } as unknown as Request, res);
    await completeMetaMessagingAuth({ user: { id: 'user-1' }, workspace, body: { provider: 'instagram_messaging', code: 'code-1', state: 'instagram_messaging:state-1' } } as unknown as Request, res);
    await listMetaMessagingAccounts({ user: { id: 'user-1' }, workspace, query: { provider: 'instagram_messaging' } } as unknown as Request, res);
    await selectMetaMessagingAccounts({ user: { id: 'user-1' }, workspace, body: { provider: 'instagram_messaging', accountIds: ['instagram_messaging:ig-1'] } } as unknown as Request, res);

    expect(mockMetaMessagingAuthService.startConnection).toHaveBeenCalledWith(testScope, 'instagram_messaging');
    expect(mockMetaMessagingAuthService.completeConnection).toHaveBeenCalledWith(testScope, 'instagram_messaging', 'code-1', 'instagram_messaging:state-1');
    expect(mockMetaMessagingAuthService.listAvailableAccounts).toHaveBeenCalledWith(testScope, 'instagram_messaging');
    expect(mockMetaMessagingAuthService.selectAccounts).toHaveBeenCalledWith(testScope, 'instagram_messaging', ['instagram_messaging:ig-1']);
    expect(res.json).toHaveBeenCalledWith(accountsResponse);
  });

  it('routes WhatsApp messaging OAuth phone selection through the auth service', async () => {
    const res = buildResponse();
    const accountsResponse = {
      isConfigured: true,
      authStatus: 'CONNECTED',
      accounts: [],
      selectedAccountIds: [],
    };
    mockWhatsAppMessagingAuthService.startConnection.mockResolvedValue({ mode: 'oauth', authUrl: 'https://facebook.com/oauth', state: 'whatsapp_messaging:state-1' });
    mockWhatsAppMessagingAuthService.completeConnection.mockResolvedValue(accountsResponse);
    mockWhatsAppMessagingAuthService.listAvailableAccounts.mockResolvedValue(accountsResponse);
    mockWhatsAppMessagingAuthService.selectAccounts.mockResolvedValue(accountsResponse);
    const workspace = { id: 'workspace-1', ownerUserId: 'user-1', canWrite: true };

    await startWhatsAppMessagingAuth({ user: { id: 'user-1' }, workspace, body: {} } as unknown as Request, res);
    await completeWhatsAppMessagingAuth({ user: { id: 'user-1' }, workspace, body: { code: 'code-1', state: 'whatsapp_messaging:state-1' } } as unknown as Request, res);
    await listWhatsAppMessagingAccounts({ user: { id: 'user-1' }, workspace } as unknown as Request, res);
    await selectWhatsAppMessagingAccounts({ user: { id: 'user-1' }, workspace, body: { accountIds: ['whatsapp_business:waba-1:phone-1'] } } as unknown as Request, res);

    expect(mockWhatsAppMessagingAuthService.startConnection).toHaveBeenCalledWith(testScope);
    expect(mockWhatsAppMessagingAuthService.completeConnection).toHaveBeenCalledWith(testScope, 'code-1', 'whatsapp_messaging:state-1');
    expect(mockWhatsAppMessagingAuthService.listAvailableAccounts).toHaveBeenCalledWith(testScope);
    expect(mockWhatsAppMessagingAuthService.selectAccounts).toHaveBeenCalledWith(testScope, ['whatsapp_business:waba-1:phone-1']);
    expect(res.json).toHaveBeenCalledWith(accountsResponse);
  });

  it('verifies Meta messaging webhook challenges with the configured token', async () => {
    process.env.AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN = 'verify-token-1';
    const res = buildResponse();

    await verifyMetaMessagingWebhook({
      query: {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'verify-token-1',
        'hub.challenge': 'challenge-123',
      },
    } as unknown as Request, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('challenge-123');
  });

  it('verifies Meta messaging webhook challenges with a stored manual connection token', async () => {
    delete process.env.AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN;
    mockedPrisma.messagingConnection.findFirst.mockResolvedValueOnce({ id: 'connection-1' } as any);
    const res = buildResponse();

    await verifyMetaMessagingWebhook({
      query: {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'manual-token-1',
        'hub.challenge': 'challenge-123',
      },
    } as unknown as Request, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('challenge-123');
    expect(mockedPrisma.messagingConnection.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        provider: { in: ['instagram_messaging', 'facebook_messenger'] },
      }),
    }));
  });

  it('rejects Meta messaging webhook verification without the configured token', async () => {
    process.env.AD_PULSE_META_MESSAGING_WEBHOOK_VERIFY_TOKEN = 'verify-token-1';

    await expect(verifyMetaMessagingWebhook({
      query: {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'wrong-token',
        'hub.challenge': 'challenge-123',
      },
    } as unknown as Request, buildResponse())).rejects.toThrow('Meta messaging webhook verification failed');
  });

  it('acknowledges Meta messaging webhook payloads through the parser skeleton', async () => {
    process.env.AD_PULSE_META_MESSAGING_APP_SECRET = 'meta-secret';
    const res = buildResponse();

    await handleMetaMessagingWebhook(buildMetaPostRequest({ object: 'page' }), res);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ received: true, processed: 0, skipped: 0 });
  });

  it('rejects Meta messaging webhook payloads without an app secret', async () => {
    delete process.env.AD_PULSE_META_MESSAGING_APP_SECRET;
    delete process.env.AD_PULSE_META_APP_SECRET;
    delete process.env.FACEBOOK_APP_SECRET;

    await expect(handleMetaMessagingWebhook(
      buildMetaPostRequest({ object: 'page' }),
      buildResponse(),
    )).rejects.toThrow('Meta messaging webhook app secret is not configured');
  });

  it('rejects Meta messaging webhook payloads with invalid signatures', async () => {
    process.env.AD_PULSE_META_MESSAGING_APP_SECRET = 'meta-secret';

    await expect(handleMetaMessagingWebhook(
      buildMetaPostRequest({ object: 'page' }, 'meta-secret', 'sha256=bad'),
      buildResponse(),
    )).rejects.toThrow('Invalid Meta messaging webhook signature');
  });

  it('verifies WhatsApp messaging webhook challenges with the configured token', async () => {
    process.env.AD_PULSE_WHATSAPP_MESSAGING_WEBHOOK_VERIFY_TOKEN = 'wa-verify-token';
    const res = buildResponse();

    await verifyWhatsAppMessagingWebhook({
      query: {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'wa-verify-token',
        'hub.challenge': 'wa-challenge-123',
      },
    } as unknown as Request, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('wa-challenge-123');
  });

  it('validates WhatsApp webhook signatures before acknowledging payloads', async () => {
    process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET = 'whatsapp-secret';
    const res = buildResponse();

    await handleWhatsAppMessagingWebhook(buildMetaPostRequest({ object: 'whatsapp_business_account' }, 'whatsapp-secret'), res);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ received: true, processed: 0, skipped: 0 });
  });

  it('rejects WhatsApp webhook payloads with invalid signatures', async () => {
    process.env.AD_PULSE_WHATSAPP_MESSAGING_APP_SECRET = 'whatsapp-secret';

    await expect(handleWhatsAppMessagingWebhook(
      buildMetaPostRequest({ object: 'whatsapp_business_account' }, 'whatsapp-secret', 'sha256=bad'),
      buildResponse(),
    )).rejects.toThrow('Invalid WhatsApp messaging webhook signature');
  });
});
