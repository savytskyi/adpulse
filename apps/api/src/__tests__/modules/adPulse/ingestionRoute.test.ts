import express from 'express';
import request from 'supertest';
import { asyncHandler, errorHandler, UnauthorizedError } from '../../../middleware/errorHandler';
import { adPulseSchemas, validate } from '../../../middleware/validation';

const recordEvents = jest.fn();
const recordPurchase = jest.fn();
const mockAuthenticateProjectRequest = jest.fn();
const mockAssertActiveWorkspaceSubscription = jest.fn();

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordEvents,
    recordPurchase,
  },
}));

jest.mock('../../../modules/adPulse/events/webhookSecretService', () => ({
  webhookSecretService: {
    authenticateProjectRequest: mockAuthenticateProjectRequest,
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveWorkspaceSubscription: mockAssertActiveWorkspaceSubscription,
}));

import { ingestEvents, ingestFirstPartyPurchase } from '../../../modules/adPulse/events/ingestionController';
import {
  captureAdPulseIngestionRawBody,
  requireAdPulseIngestionAuthorized,
} from '../../../modules/adPulse/events/ingestionAuth';

function createApp() {
  const app = express();
  app.use(express.json({ verify: captureAdPulseIngestionRawBody }));
  app.post(
    '/api/ad-pulse/ingestion/events',
    requireAdPulseIngestionAuthorized,
    validate(adPulseSchemas.ingestEvents),
    asyncHandler(ingestEvents),
  );
  app.post(
    '/api/ad-pulse/ingestion/purchases',
    requireAdPulseIngestionAuthorized,
    validate(adPulseSchemas.ingestFirstPartyPurchase),
    asyncHandler(ingestFirstPartyPurchase),
  );
  app.use(errorHandler);
  return app;
}

describe('POST /api/ad-pulse/ingestion/purchases', () => {
  const payload = {
    tenantId: 'spoofed-merchant',
    userId: '123e4567-e89b-12d3-a456-426614174000',
    email: 'buyer@example.com',
    provider: 'STRIPE',
    purchaseKind: 'subscription',
    externalId: 'cs_123',
    amount: 99,
    currency: 'usd',
    occurredAt: '2026-04-11T12:00:00.000Z',
    trackingContext: {
      anonymousId: 'anon-1',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthenticateProjectRequest.mockResolvedValue({ projectId: 'project-1', workspaceId: 'workspace-1', publicProjectId: 'proj_abcdef' });
    mockAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    recordEvents.mockResolvedValue([{ id: 'event-1' }]);
    recordPurchase.mockResolvedValue({ id: 'purchase-1' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('accepts authenticated requests and uses the authenticated project for writes', async () => {
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/ingestion/purchases')
      .send(payload);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true, purchaseId: 'purchase-1' });
    expect(mockAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'project-1' });
    expect(recordPurchase).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'project-1',
      workspaceId: 'workspace-1',
      sourceApp: 'unknown',
      sourcePlatform: 'unknown',
      email: 'buyer@example.com',
    }));
    expect(recordPurchase.mock.calls[0][0].userId).toBeUndefined();
  });

  it('rejects invalid auth before request validation runs', async () => {
    const app = createApp();
    mockAuthenticateProjectRequest.mockRejectedValue(new UnauthorizedError('Invalid AdPulse ingestion signature'));

    const response = await request(app)
      .post('/api/ad-pulse/ingestion/purchases')
      .send({});

    expect(response.status).toBe(401);
    expect(response.body).toEqual(expect.objectContaining({ error: 'Invalid AdPulse ingestion signature' }));
    expect(mockAssertActiveWorkspaceSubscription).not.toHaveBeenCalled();
    expect(recordPurchase).not.toHaveBeenCalled();
  });

  it('rejects replayed requests with the same nonce', async () => {
    const app = createApp();
    mockAuthenticateProjectRequest
      .mockResolvedValueOnce({ projectId: 'project-1', workspaceId: 'workspace-1', publicProjectId: 'proj_abcdef' })
      .mockRejectedValueOnce(new UnauthorizedError('Replay detected for AdPulse ingestion request'));

    const firstResponse = await request(app)
      .post('/api/ad-pulse/ingestion/purchases')
      .send(payload);

    const secondResponse = await request(app)
      .post('/api/ad-pulse/ingestion/purchases')
      .send(payload);

    expect(firstResponse.status).toBe(202);
    expect(secondResponse.status).toBe(401);
    expect(secondResponse.body).toEqual(expect.objectContaining({ error: 'Replay detected for AdPulse ingestion request' }));
    expect(recordPurchase).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/ad-pulse/ingestion/events', () => {
  const payload = {
    events: [
      {
        tenantId: 'spoofed-merchant',
        userId: '123e4567-e89b-12d3-a456-426614174000',
        type: 'ad_metrics_daily',
        domain: 'acquisition',
        sourceApp: 'express',
        sourcePlatform: 'meta',
        externalSourceId: 'campaign-1',
        occurredAt: '2026-04-11T00:00:00.000Z',
        dedupeKey: 'event-1',
        metadata: {
          metrics: {
            spend: 10,
          },
        },
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthenticateProjectRequest.mockResolvedValue({ projectId: 'project-1', workspaceId: 'workspace-1', publicProjectId: 'proj_abcdef' });
    mockAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    recordEvents.mockResolvedValue([{ id: 'event-1' }]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('accepts authenticated generalized event ingestion requests', async () => {
    const app = createApp();

    const response = await request(app)
      .post('/api/ad-pulse/ingestion/events')
      .send(payload);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true, eventCount: 1, eventIds: ['event-1'] });
    expect(mockAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'project-1' });
    expect(recordEvents).toHaveBeenCalledWith([
      expect.objectContaining({
        tenantId: 'project-1',
        workspaceId: 'workspace-1',
        type: 'ad_metrics_daily',
        domain: 'acquisition',
        sourcePlatform: 'meta',
        dedupeKey: 'event-1',
      }),
    ]);
    expect(recordEvents.mock.calls[0][0][0].userId).toBeUndefined();
  });
});
