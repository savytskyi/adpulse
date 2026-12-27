const mockAuthenticateProjectRequest = jest.fn();

jest.mock('../../../modules/adPulse/events/webhookSecretService', () => ({
  webhookSecretService: {
    authenticateProjectRequest: mockAuthenticateProjectRequest,
  },
}));

import {
  AD_PULSE_INGESTION_NONCE_HEADER,
  AD_PULSE_INGESTION_PROJECT_ID_HEADER,
  AD_PULSE_INGESTION_SIGNATURE_HEADER,
  AD_PULSE_INGESTION_TIMESTAMP_HEADER,
  assertAdPulseIngestionAuthorizedAsync,
  captureAdPulseIngestionRawBody,
  createAdPulseIngestionSignature,
  requireAdPulseIngestionAuthorized,
} from '../../../modules/adPulse/events/ingestionAuth';

type RequestHeaders = Record<string, string>;

function buildRequest(headers: RequestHeaders, rawBody?: string) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );

  return {
    headers: normalizedHeaders,
    body: {},
    query: {},
    rawBody,
    get: jest.fn((name: string) => normalizedHeaders[name.toLowerCase()]),
  } as any;
}

function buildSignedRequest(options: {
  rawBody?: string;
  timestamp?: string;
  nonce?: string;
  secret?: string;
  signature?: string;
} = {}) {
  const rawBody = options.rawBody ?? '{"provider":"STRIPE"}';
  const timestamp = options.timestamp ?? '1700000000000';
  const nonce = options.nonce ?? 'nonce-1';
  const secret = options.secret ?? 'secret-1';
  const signature = options.signature
    ?? createAdPulseIngestionSignature(secret, timestamp, nonce, rawBody);

  return buildRequest({
    [AD_PULSE_INGESTION_TIMESTAMP_HEADER]: timestamp,
    [AD_PULSE_INGESTION_NONCE_HEADER]: nonce,
    [AD_PULSE_INGESTION_SIGNATURE_HEADER]: signature,
  }, rawBody);
}

function flushMiddlewarePromise() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe('ingestionAuth', () => {
  const fixedNow = 1700000000000;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('delegates ingestion auth to the project-scoped webhook secret service', async () => {
    const request = buildSignedRequest();
    mockAuthenticateProjectRequest.mockResolvedValue({ projectId: 'project-1', publicProjectId: 'proj_abcdef' });

    await expect(assertAdPulseIngestionAuthorizedAsync(request)).resolves.toEqual({
      projectId: 'project-1',
      publicProjectId: 'proj_abcdef',
    });

    expect(mockAuthenticateProjectRequest).toHaveBeenCalledWith(request, expect.objectContaining({
      projectIdHeader: AD_PULSE_INGESTION_PROJECT_ID_HEADER,
      signatureHeader: AD_PULSE_INGESTION_SIGNATURE_HEADER,
      timestampHeader: AD_PULSE_INGESTION_TIMESTAMP_HEADER,
      nonceHeader: AD_PULSE_INGESTION_NONCE_HEADER,
      nonceScopePrefix: 'ad-pulse-ingestion',
      allowProjectIdFromRequest: false,
      messages: expect.objectContaining({
        projectIdRequired: 'AdPulse ingestion project id is required',
        replayHeadersRequired: 'AdPulse ingestion timestamp and nonce are required',
        signatureInvalid: 'Invalid AdPulse ingestion signature',
      }),
    }));
  });

  it('attaches authenticated ingestion project ids to requests', async () => {
    const req = buildRequest({}, '{}');
    const next = jest.fn();
    mockAuthenticateProjectRequest.mockResolvedValue({
      projectId: 'project-1',
      publicProjectId: 'proj_abcdef',
    });

    requireAdPulseIngestionAuthorized(req, {} as any, next);
    await flushMiddlewarePromise();

    expect(req.adPulseIngestionProjectId).toBe('project-1');
    expect(req.adPulseIngestionPublicProjectId).toBe('proj_abcdef');
    expect(next).toHaveBeenCalledWith();
  });

  it('passes auth errors to Express error handling', async () => {
    const req = buildRequest({}, '{}');
    const next = jest.fn();
    const authError = new Error('Invalid AdPulse ingestion signature');
    mockAuthenticateProjectRequest.mockRejectedValue(authError);

    requireAdPulseIngestionAuthorized(req, {} as any, next);
    await flushMiddlewarePromise();

    expect(next).toHaveBeenCalledWith(authError);
  });

  it('creates ingestion HMAC signatures', () => {
    const rawBody = '{"provider":"STRIPE"}';
    const timestamp = String(fixedNow);
    const nonce = 'nonce-prefixed-signature';
    const signature = createAdPulseIngestionSignature('secret-1', timestamp, nonce, rawBody);

    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(signature).toBe(createAdPulseIngestionSignature('secret-1', timestamp, nonce, rawBody));
  });

  it('captures raw bodies for Telegram customer bot forwarding routes', () => {
    const req = {
      originalUrl: '/api/integrations/telegram/customer-bot/webhook/workspace-1',
      url: '/api/integrations/telegram/customer-bot/webhook/workspace-1',
    } as any;

    captureAdPulseIngestionRawBody(req, {} as any, Buffer.from('{"eventId":"evt-1"}'), 'utf8');

    expect(req.rawBody).toBe('{"eventId":"evt-1"}');
  });

  it('captures raw bodies for provider webhook routes that verify signatures', () => {
    const shopifyReq = {
      originalUrl: '/api/ad-pulse/payments/shopify/webhook/shopify-int-1',
      url: '/api/ad-pulse/payments/shopify/webhook/shopify-int-1',
    } as any;
    const slackReq = {
      originalUrl: '/api/ad-pulse/integrations/slack/events',
      url: '/api/ad-pulse/integrations/slack/events',
    } as any;
    const discordReq = {
      originalUrl: '/api/ad-pulse/integrations/discord/events',
      url: '/api/ad-pulse/integrations/discord/events',
    } as any;
    const metaMessagingReq = {
      originalUrl: '/api/ad-pulse/integrations/meta/messaging/webhook',
      url: '/api/ad-pulse/integrations/meta/messaging/webhook',
    } as any;
    const metaMessagingAliasReq = {
      originalUrl: '/api/ad-pulse/integrations/meta-messaging/webhook',
      url: '/api/ad-pulse/integrations/meta-messaging/webhook',
    } as any;
    const whatsappMessagingReq = {
      originalUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
      url: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
    } as any;
    const paddleReq = {
      originalUrl: '/api/ad-pulse/payments/paddle/webhook/paddle-int-1',
      url: '/api/ad-pulse/payments/paddle/webhook/paddle-int-1',
    } as any;

    captureAdPulseIngestionRawBody(shopifyReq, {} as any, Buffer.from('{"id":1002}'), 'utf8');
    captureAdPulseIngestionRawBody(slackReq, {} as any, Buffer.from('{"event_id":"Ev1"}'), 'utf8');
    captureAdPulseIngestionRawBody(discordReq, {} as any, Buffer.from('{"id":"EvD1"}'), 'utf8');
    captureAdPulseIngestionRawBody(metaMessagingReq, {} as any, Buffer.from('{"object":"page"}'), 'utf8');
    captureAdPulseIngestionRawBody(metaMessagingAliasReq, {} as any, Buffer.from('{"object":"instagram"}'), 'utf8');
    captureAdPulseIngestionRawBody(whatsappMessagingReq, {} as any, Buffer.from('{"object":"whatsapp_business_account"}'), 'utf8');
    captureAdPulseIngestionRawBody(paddleReq, {} as any, Buffer.from('{"event_id":"evt_1"}'), 'utf8');

    expect(shopifyReq.rawBody).toBe('{"id":1002}');
    expect(slackReq.rawBody).toBe('{"event_id":"Ev1"}');
    expect(discordReq.rawBody).toBe('{"id":"EvD1"}');
    expect(metaMessagingReq.rawBody).toBe('{"object":"page"}');
    expect(metaMessagingAliasReq.rawBody).toBe('{"object":"instagram"}');
    expect(whatsappMessagingReq.rawBody).toBe('{"object":"whatsapp_business_account"}');
    expect(paddleReq.rawBody).toBe('{"event_id":"evt_1"}');
  });
});
