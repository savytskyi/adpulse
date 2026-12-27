import crypto from 'node:crypto';

const mockPrisma = {
  audienceWebhookSecret: {
    findUnique: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
  },
  audienceAuditLog: {
    create: jest.fn(),
  },
};
const decrypt = jest.fn();
const encrypt = jest.fn();
const reserveReplayNonce = jest.fn();

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../lib/tokenEncryption', () => ({
  tokenEncryptionService: {
    decrypt,
    encrypt,
  },
}));

jest.mock('../../../lib/replayNonceStore', () => ({
  reserveReplayNonce,
}));

jest.mock('../../../modules/adPulse/workspace/workspaceRequestContext', () => ({
  getWorkspaceRequestScope: () => ({ userId: 'user-1', workspaceId: 'workspace-1' }),
}));

import {
  AUDIENCE_PROJECT_ID_HEADER,
  AUDIENCE_NONCE_HEADER,
  AUDIENCE_SIGNATURE_HEADER,
  AUDIENCE_TIMESTAMP_HEADER,
  webhookSecretService,
} from '../../../modules/adPulse/events/webhookSecretService';

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function buildRequest(input: {
  token?: string;
  headers?: Record<string, string>;
  rawBody?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
}) {
  const headers = {
    ...(input.token ? { authorization: `Bearer ${input.token}` } : {}),
    ...(input.headers || {}),
  };
  return {
    headers,
    query: input.query || {},
    body: input.body || {},
    rawBody: input.rawBody,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
  } as any;
}

function buildReplayHeaders(timestamp: string, nonce: string) {
  return {
    [AUDIENCE_TIMESTAMP_HEADER]: timestamp,
    [AUDIENCE_NONCE_HEADER]: nonce,
  };
}

describe('WebhookSecretService', () => {
  const secretToken = 'ap_proj_abcdef.secret-token';
  const storedSecret = {
    id: 'secret-1',
    projectId: 'project-1',
    workspaceId: 'workspace-1',
    publicProjectId: 'proj_abcdef',
    encryptedSecret: 'encrypted',
    secretHash: sha256(secretToken),
    secretPreview: 'ap_proj_abcdef...oken',
    rotatedAt: null,
    lastUsedAt: null,
    createdAt: new Date('2026-04-25T10:00:00.000Z'),
  };
  const originalPublicApiBaseUrl = process.env.PUBLIC_API_BASE_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    if (originalPublicApiBaseUrl === undefined) {
      delete process.env.PUBLIC_API_BASE_URL;
    } else {
      process.env.PUBLIC_API_BASE_URL = originalPublicApiBaseUrl;
    }
    decrypt.mockReturnValue(secretToken);
    encrypt.mockReturnValue('encrypted-new');
    mockPrisma.audienceWebhookSecret.findUnique.mockResolvedValue(storedSecret);
    mockPrisma.audienceWebhookSecret.update.mockResolvedValue({ ...storedSecret, lastUsedAt: new Date() });
    mockPrisma.audienceWebhookSecret.create.mockResolvedValue(storedSecret);
    mockPrisma.audienceAuditLog.create.mockResolvedValue({ id: 'audit-1' });
    reserveReplayNonce.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalPublicApiBaseUrl === undefined) {
      delete process.env.PUBLIC_API_BASE_URL;
      return;
    }

    process.env.PUBLIC_API_BASE_URL = originalPublicApiBaseUrl;
  });

  it('creates a new setup secret once and returns the full token only on creation', async () => {
    process.env.PUBLIC_API_BASE_URL = 'https://api.example.com/';
    mockPrisma.audienceWebhookSecret.findUnique.mockResolvedValueOnce(null);
    mockPrisma.audienceWebhookSecret.create.mockImplementationOnce(async ({ data }: any) => ({
      id: 'secret-created',
      ...data,
      rotatedAt: null,
      lastUsedAt: null,
      createdAt: new Date('2026-04-25T10:00:00.000Z'),
    }));

    const result = await webhookSecretService.getSetup({ userId: 'project-1', workspaceId: 'workspace-1' });
    const createData = mockPrisma.audienceWebhookSecret.create.mock.calls[0][0].data;

    expect(createData.projectId).toBe('project-1');
    expect(createData.workspaceId).toBe('workspace-1');
    expect(createData.publicProjectId).toMatch(/^proj_[a-f0-9]{20}$/);
    expect(result.projectId).toBe(createData.publicProjectId);
    expect(result.secretToken).toMatch(new RegExp(`^ap_${createData.publicProjectId}\\.`));
    expect(encrypt).toHaveBeenCalledWith(result.secretToken);
    expect(createData.secretHash).toBe(sha256(result.secretToken!));
    expect(createData.secretPreview).toBe(`${result.secretToken!.slice(0, 16)}...${result.secretToken!.slice(-4)}`);
    expect(result.endpointUrl).toBe('https://api.example.com/api/public/audience/events');
    expect(result.examples.curl).toContain(`Authorization: Bearer ${result.secretToken}`);
    expect(result.examples.curl).toContain(`${AUDIENCE_TIMESTAMP_HEADER}: $(date +%s000)`);
    expect(result.examples.curl).toContain(`${AUDIENCE_NONCE_HEADER}: $(uuidgen)`);
    expect(result.examples.js).toContain(`'${AUDIENCE_TIMESTAMP_HEADER}': timestamp`);
    expect(result.examples.js).toContain(`'${AUDIENCE_NONCE_HEADER}': nonce`);
    expect(result.examples.payloads.purchase).toEqual(expect.objectContaining({
      event: 'purchase',
      externalEventId: 'purchase_order_123',
      amount: 199,
      currency: 'EUR',
    }));
  });

  it('returns existing setup details without re-exposing the stored secret token', async () => {
    const result = await webhookSecretService.getSetup({ userId: 'project-1', workspaceId: 'workspace-1' });

    expect(mockPrisma.audienceWebhookSecret.create).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      projectId: 'proj_abcdef',
      secretToken: null,
      secretPreview: 'ap_proj_abcdef...oken',
      createdAt: '2026-04-25T10:00:00.000Z',
    }));
    expect(result.examples.curl).toContain('Authorization: Bearer <ap_proj_abcdef...oken>');
    expect(result.examples.curl).toContain(`${AUDIENCE_TIMESTAMP_HEADER}: $(date +%s000)`);
    expect(result.examples.curl).toContain(`${AUDIENCE_NONCE_HEADER}: $(uuidgen)`);
  });

  it('rotates existing secrets without changing the public project id and records an audit entry', async () => {
    mockPrisma.audienceWebhookSecret.update.mockImplementationOnce(async ({ data }: any) => ({
      ...storedSecret,
      ...data,
    }));

    const result = await webhookSecretService.rotateSecret({ userId: 'project-1', workspaceId: 'workspace-1' }, 'actor-1');
    const rotatedToken = encrypt.mock.calls[0][0];
    const updateData = mockPrisma.audienceWebhookSecret.update.mock.calls[0][0].data;

    expect(rotatedToken).toMatch(/^ap_proj_abcdef\./);
    expect(updateData).toEqual(expect.objectContaining({
      encryptedSecret: 'encrypted-new',
      secretHash: sha256(rotatedToken),
      secretPreview: `${rotatedToken.slice(0, 16)}...${rotatedToken.slice(-4)}`,
      rotatedAt: expect.any(Date),
    }));
    expect(result).toEqual(expect.objectContaining({
      projectId: 'proj_abcdef',
      secretToken: rotatedToken,
    }));
    expect(mockPrisma.audienceAuditLog.create).toHaveBeenCalledWith({
      data: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        actorUserId: 'actor-1',
        action: 'audience_webhook_secret_rotated',
        metadata: { publicProjectId: 'proj_abcdef' },
      },
    });
  });

  it('creates and audits a new secret when rotating before setup exists', async () => {
    mockPrisma.audienceWebhookSecret.findUnique.mockResolvedValueOnce(null);
    mockPrisma.audienceWebhookSecret.create.mockImplementationOnce(async ({ data }: any) => ({
      id: 'secret-created',
      ...data,
      rotatedAt: null,
      lastUsedAt: null,
      createdAt: new Date('2026-04-25T10:00:00.000Z'),
    }));

    const result = await webhookSecretService.rotateSecret({ userId: 'project-1', workspaceId: 'workspace-1' }, null);
    const createData = mockPrisma.audienceWebhookSecret.create.mock.calls[0][0].data;

    expect(result.secretToken).toMatch(new RegExp(`^ap_${createData.publicProjectId}\\.`));
    expect(mockPrisma.audienceAuditLog.create).toHaveBeenCalledWith({
      data: {
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        actorUserId: null,
        action: 'audience_webhook_secret_created',
        metadata: { publicProjectId: createData.publicProjectId },
      },
    });
  });

  it('authenticates bearer tokens that include the public project id', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);

    const result = await webhookSecretService.authenticateRequest(buildRequest({
      token: secretToken,
      headers: buildReplayHeaders(String(fixedNow), 'bearer-nonce-1'),
    }));

    expect(result).toEqual({ projectId: 'project-1', workspaceId: 'workspace-1', publicProjectId: 'proj_abcdef' });
    expect(mockPrisma.audienceWebhookSecret.findUnique).toHaveBeenCalledWith({
      where: { publicProjectId: 'proj_abcdef' },
    });
    expect(reserveReplayNonce).toHaveBeenCalledWith(
      'audience-webhook:proj_abcdef',
      'bearer-nonce-1',
      fixedNow + 5 * 60 * 1000,
      fixedNow,
    );
    expect(mockPrisma.audienceWebhookSecret.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'secret-1' },
    }));
  });

  it('rejects invalid bearer secrets', async () => {
    await expect(webhookSecretService.authenticateRequest(buildRequest({ token: 'ap_proj_abcdef.bad' })))
      .rejects.toThrow('Invalid audience project or secret');
    expect(reserveReplayNonce).not.toHaveBeenCalled();
  });

  it('requires timestamp and nonce headers for bearer tokens', async () => {
    await expect(webhookSecretService.authenticateRequest(buildRequest({ token: secretToken })))
      .rejects.toThrow('Audience webhook timestamp and nonce are required');
    expect(reserveReplayNonce).not.toHaveBeenCalled();
    expect(mockPrisma.audienceWebhookSecret.update).not.toHaveBeenCalled();
  });

  it('rejects stale bearer timestamps before reserving a replay nonce', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      token: secretToken,
      headers: buildReplayHeaders(String(fixedNow - (5 * 60 * 1000) - 1), 'stale-bearer-nonce'),
    }))).rejects.toThrow('Audience webhook timestamp is invalid');
    expect(reserveReplayNonce).not.toHaveBeenCalled();
    expect(mockPrisma.audienceWebhookSecret.update).not.toHaveBeenCalled();
  });

  it('does not expire accepted boundary-age bearer nonces immediately', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);

    await webhookSecretService.authenticateRequest(buildRequest({
      token: secretToken,
      headers: buildReplayHeaders(String(fixedNow - (5 * 60 * 1000)), 'boundary-bearer-nonce'),
    }));

    expect(reserveReplayNonce).toHaveBeenCalledWith(
      'audience-webhook:proj_abcdef',
      'boundary-bearer-nonce',
      fixedNow + 1,
      fixedNow,
    );
  });

  it('rejects replayed bearer nonces', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    reserveReplayNonce.mockResolvedValue(false);

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      token: secretToken,
      headers: buildReplayHeaders(String(fixedNow), 'replayed-bearer-nonce'),
    }))).rejects.toThrow('Replay detected for audience webhook request');
    expect(mockPrisma.audienceWebhookSecret.update).not.toHaveBeenCalled();
  });

  it('replay-protects bearer tokens with custom project-scoped ingestion headers', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);

    const result = await webhookSecretService.authenticateProjectRequest(buildRequest({
      token: secretToken,
      headers: {
        'x-ad-pulse-ingestion-timestamp': String(fixedNow),
        'x-ad-pulse-ingestion-nonce': 'ingestion-bearer-nonce-1',
      },
    }), {
      projectIdHeader: 'x-ad-pulse-ingestion-project-id',
      timestampHeader: 'x-ad-pulse-ingestion-timestamp',
      nonceHeader: 'x-ad-pulse-ingestion-nonce',
      signatureHeader: 'x-ad-pulse-ingestion-signature',
      nonceScopePrefix: 'ad-pulse-ingestion',
      allowProjectIdFromRequest: false,
      messages: {
        replayHeadersRequired: 'AdPulse ingestion timestamp and nonce are required',
        replayDetected: 'Replay detected for AdPulse ingestion request',
      },
    });

    expect(result.projectId).toBe('project-1');
    expect(reserveReplayNonce).toHaveBeenCalledWith(
      'ad-pulse-ingestion:proj_abcdef',
      'ingestion-bearer-nonce-1',
      fixedNow + 5 * 60 * 1000,
      fixedNow,
    );
  });

  it('authenticates HMAC signatures when the project id header is provided', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    const rawBody = JSON.stringify({ event: 'signup' });
    const timestamp = String(fixedNow);
    const nonce = 'nonce-1';
    const signature = crypto.createHmac('sha256', secretToken).update(`${timestamp}.${nonce}.${rawBody}`).digest('hex');

    const result = await webhookSecretService.authenticateRequest(buildRequest({
      rawBody,
      headers: {
        [AUDIENCE_PROJECT_ID_HEADER]: 'proj_abcdef',
        [AUDIENCE_TIMESTAMP_HEADER]: timestamp,
        [AUDIENCE_NONCE_HEADER]: nonce,
        [AUDIENCE_SIGNATURE_HEADER]: `sha256=${signature}`,
      },
    }));

    expect(result.projectId).toBe('project-1');
    expect(reserveReplayNonce).toHaveBeenCalledWith(
      'audience-webhook:proj_abcdef',
      nonce,
      fixedNow + 5 * 60 * 1000,
      fixedNow,
    );
    jest.restoreAllMocks();
  });

  it('authenticates HMAC signatures with custom project-scoped ingestion headers', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    const rawBody = JSON.stringify({ events: [{ type: 'purchase' }] });
    const timestamp = String(fixedNow);
    const nonce = 'ingestion-nonce-1';
    const signature = crypto.createHmac('sha256', secretToken).update(`${timestamp}.${nonce}.${rawBody}`).digest('hex');

    const result = await webhookSecretService.authenticateProjectRequest(buildRequest({
      rawBody,
      headers: {
        'x-ad-pulse-ingestion-project-id': 'proj_abcdef',
        'x-ad-pulse-ingestion-timestamp': timestamp,
        'x-ad-pulse-ingestion-nonce': nonce,
        'x-ad-pulse-ingestion-signature': `sha256=${signature}`,
      },
    }), {
      projectIdHeader: 'x-ad-pulse-ingestion-project-id',
      timestampHeader: 'x-ad-pulse-ingestion-timestamp',
      nonceHeader: 'x-ad-pulse-ingestion-nonce',
      signatureHeader: 'x-ad-pulse-ingestion-signature',
      nonceScopePrefix: 'ad-pulse-ingestion',
      allowProjectIdFromRequest: false,
      messages: {
        signatureInvalid: 'Invalid AdPulse ingestion signature',
      },
    });

    expect(result.projectId).toBe('project-1');
    expect(reserveReplayNonce).toHaveBeenCalledWith(
      'ad-pulse-ingestion:proj_abcdef',
      nonce,
      fixedNow + 5 * 60 * 1000,
      fixedNow,
    );
    jest.restoreAllMocks();
  });

  it('can disable project id fallbacks from request bodies and query strings', async () => {
    await expect(webhookSecretService.authenticateProjectRequest(buildRequest({
      body: { projectId: 'proj_abcdef' },
      query: { projectId: 'proj_abcdef' },
      rawBody: '{}',
    }), {
      projectIdHeader: 'x-ad-pulse-ingestion-project-id',
      allowProjectIdFromRequest: false,
      messages: {
        projectIdRequired: 'AdPulse ingestion project id is required',
      },
    })).rejects.toThrow('AdPulse ingestion project id is required');

    expect(mockPrisma.audienceWebhookSecret.findUnique).not.toHaveBeenCalled();
  });

  it('rejects replayed HMAC nonces', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    reserveReplayNonce.mockResolvedValue(false);
    const rawBody = JSON.stringify({ event: 'signup' });
    const timestamp = String(fixedNow);
    const nonce = 'nonce-1';
    const signature = crypto.createHmac('sha256', secretToken).update(`${timestamp}.${nonce}.${rawBody}`).digest('hex');

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      rawBody,
      headers: {
        [AUDIENCE_PROJECT_ID_HEADER]: 'proj_abcdef',
        [AUDIENCE_TIMESTAMP_HEADER]: timestamp,
        [AUDIENCE_NONCE_HEADER]: nonce,
        [AUDIENCE_SIGNATURE_HEADER]: `sha256=${signature}`,
      },
    }))).rejects.toThrow('Replay detected for audience webhook request');

    jest.restoreAllMocks();
  });

  it('requires a nonce for HMAC signatures', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    const rawBody = JSON.stringify({ event: 'signup' });
    const timestamp = String(fixedNow);
    const signature = crypto.createHmac('sha256', secretToken).update(`${timestamp}.nonce-1.${rawBody}`).digest('hex');

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      rawBody,
      headers: {
        [AUDIENCE_PROJECT_ID_HEADER]: 'proj_abcdef',
        [AUDIENCE_TIMESTAMP_HEADER]: timestamp,
        [AUDIENCE_SIGNATURE_HEADER]: `sha256=${signature}`,
      },
    }))).rejects.toThrow('Audience webhook signature is required');
    expect(reserveReplayNonce).not.toHaveBeenCalled();

    jest.restoreAllMocks();
  });

  it('rejects stale HMAC timestamps before reserving a replay nonce', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    const rawBody = JSON.stringify({ event: 'signup' });
    const timestamp = String(fixedNow - (5 * 60 * 1000) - 1);
    const nonce = 'nonce-stale';
    const signature = crypto.createHmac('sha256', secretToken).update(`${timestamp}.${nonce}.${rawBody}`).digest('hex');

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      rawBody,
      headers: {
        [AUDIENCE_PROJECT_ID_HEADER]: 'proj_abcdef',
        [AUDIENCE_TIMESTAMP_HEADER]: timestamp,
        [AUDIENCE_NONCE_HEADER]: nonce,
        [AUDIENCE_SIGNATURE_HEADER]: `sha256=${signature}`,
      },
    }))).rejects.toThrow('Audience webhook timestamp is invalid');
    expect(reserveReplayNonce).not.toHaveBeenCalled();
    expect(mockPrisma.audienceWebhookSecret.update).not.toHaveBeenCalled();
  });

  it('rejects invalid HMAC signatures without consuming the nonce', async () => {
    const fixedNow = 1777111200000;
    jest.spyOn(Date, 'now').mockReturnValue(fixedNow);

    await expect(webhookSecretService.authenticateRequest(buildRequest({
      rawBody: JSON.stringify({ event: 'signup' }),
      headers: {
        [AUDIENCE_PROJECT_ID_HEADER]: 'proj_abcdef',
        [AUDIENCE_TIMESTAMP_HEADER]: String(fixedNow),
        [AUDIENCE_NONCE_HEADER]: 'nonce-1',
        [AUDIENCE_SIGNATURE_HEADER]: 'sha256=not-a-valid-signature',
      },
    }))).rejects.toThrow('Invalid audience webhook signature');
    expect(reserveReplayNonce).not.toHaveBeenCalled();
    expect(mockPrisma.audienceWebhookSecret.update).not.toHaveBeenCalled();
  });
});
