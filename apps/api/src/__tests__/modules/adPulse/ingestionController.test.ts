const recordPurchase = jest.fn();
const recordEvents = jest.fn();

jest.mock('../../../modules/adPulse/events/eventStoreService', () => ({
  adPulseEventStoreService: {
    recordEvents,
    recordPurchase,
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn(),
  assertActiveWorkspaceSubscription: jest.fn(),
}));

import { ForbiddenError } from '../../../middleware/errorHandler';
import { ingestEvents, ingestFirstPartyPurchase } from '../../../modules/adPulse/events/ingestionController';
import { assertActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedAssertActiveWorkspaceSubscription = assertActiveWorkspaceSubscription as jest.MockedFunction<typeof assertActiveWorkspaceSubscription>;

describe('ingestionController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    recordEvents.mockResolvedValue([{ id: 'event-1' }, { id: 'event-2' }]);
    recordPurchase.mockResolvedValue({ id: 'purchase-1' });
  });

  it('maps checkout tracking data into a normalized purchase write', async () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await ingestFirstPartyPurchase({
      adPulseIngestionProjectId: 'project-1',
      adPulseIngestionWorkspaceId: 'workspace-1',
      body: {
        tenantId: 'spoofed-merchant',
        userId: '123e4567-e89b-12d3-a456-426614174000',
        email: 'buyer@example.com',
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'cs_123',
        amount: 99,
        currency: 'usd',
        occurredAt: '2026-04-11T12:00:00.000Z',
        metadata: { planKey: 'yearly', password: 'synthetic-password' },
        rawPayload: { authorization: 'synthetic-auth', cookie: 'synthetic-cookie', page: '/pricing?webhookToken=synthetic-webhook' },
        trackingContext: {
          anonymousId: 'anon-1',
          sessionId: 'session-1',
          landingPath: '/pricing',
          landingUrl: 'https://adpulse.app/pricing?utm_source=google',
          landingReferrer: 'https://google.com',
          utmSource: 'google',
          utmMedium: 'cpc',
          utmCampaign: 'brand',
          gclid: 'gclid-123',
        },
      },
    } as any, res);

    const purchaseInput = recordPurchase.mock.calls[0][0];
    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'project-1' });
    expect(purchaseInput).toEqual(expect.objectContaining({
      tenantId: 'project-1',
      workspaceId: 'workspace-1',
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'cs_123',
      amount: 99,
      currency: 'USD',
      sourceApp: 'unknown',
      sourcePlatform: 'unknown',
      metadata: expect.objectContaining({
        planKey: 'yearly',
        dataQualityFlags: ['missing_source_app', 'missing_source_platform'],
      }),
      analyticsAnonymousId: 'anon-1',
      analyticsSessionId: 'session-1',
      attributionTouch: expect.objectContaining({
        source: 'google',
        medium: 'cpc',
        campaign: 'brand',
        gclid: 'gclid-123',
        landingPath: '/pricing',
        landingUrl: '/pricing',
        rawParams: expect.objectContaining({
          analytics_anonymous_id: 'anon-1',
          analytics_session_id: 'session-1',
        }),
      }),
    }));
    expect(JSON.stringify(purchaseInput)).not.toContain('synthetic-');
    expect(purchaseInput.userId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ accepted: true, purchaseId: 'purchase-1' });
  });

  it('rejects first-party purchases without authenticated project ids before writing', async () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await expect(ingestFirstPartyPurchase({
      body: {
        email: 'buyer@example.com',
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'cs_123',
        amount: 99,
        currency: 'usd',
        occurredAt: '2026-04-11T12:00:00.000Z',
        trackingContext: { anonymousId: 'anon-1' },
      },
    } as any, res)).rejects.toThrow('AdPulse ingestion project authentication is required');

    expect(recordPurchase).not.toHaveBeenCalled();
  });

  it('rejects first-party purchases for unpaid projects before writing', async () => {
    mockedAssertActiveWorkspaceSubscription.mockRejectedValueOnce(new ForbiddenError('An active subscription is required for AdPulse'));
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await expect(ingestFirstPartyPurchase({
      adPulseIngestionProjectId: 'project-1',
      adPulseIngestionWorkspaceId: 'workspace-1',
      body: {
        email: 'buyer@example.com',
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'cs_123',
        amount: 99,
        currency: 'usd',
        occurredAt: '2026-04-11T12:00:00.000Z',
      },
    } as any, res)).rejects.toThrow('An active subscription is required for AdPulse');

    expect(recordPurchase).not.toHaveBeenCalled();
  });

  it('rejects first-party purchases without currency before writing', async () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await expect(ingestFirstPartyPurchase({
      adPulseIngestionProjectId: 'project-1',
      adPulseIngestionWorkspaceId: 'workspace-1',
      body: {
        email: 'buyer@example.com',
        provider: 'STRIPE',
        purchaseKind: 'subscription',
        externalId: 'cs_123',
        amount: 99,
        occurredAt: '2026-04-11T12:00:00.000Z',
      },
    } as any, res)).rejects.toThrow('Purchase currency is required');

    expect(recordPurchase).not.toHaveBeenCalled();
  });

  it('maps generalized events into event-store writes', async () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await ingestEvents({
      adPulseIngestionProjectId: 'project-1',
      adPulseIngestionWorkspaceId: 'workspace-1',
      body: {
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
            metadata: { metrics: { spend: 10 } },
            rawPayload: { campaign_id: 'campaign-1' },
          },
        ],
      },
    } as any, res);

    const eventInput = recordEvents.mock.calls[0][0][0];
    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'project-1' });
    expect(eventInput).toEqual(expect.objectContaining({
      tenantId: 'project-1',
      workspaceId: 'workspace-1',
      type: 'ad_metrics_daily',
      domain: 'acquisition',
      sourceApp: 'express',
      sourcePlatform: 'meta',
      externalSourceId: 'campaign-1',
      dedupeKey: 'event-1',
      metadata: { metrics: { spend: 10 } },
      rawPayload: { campaign_id: 'campaign-1' },
    }));
    expect(eventInput.userId).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      accepted: true,
      eventCount: 2,
      eventIds: ['event-1', 'event-2'],
    });
  });

  it('marks generalized events with missing source context as unknown', async () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await ingestEvents({
      adPulseIngestionProjectId: 'project-1',
      adPulseIngestionWorkspaceId: 'workspace-1',
      body: {
        events: [
          {
            type: 'checkout_viewed',
            domain: 'commerce',
            occurredAt: '2026-04-11T00:00:00.000Z',
            metadata: { page: '/checkout' },
          },
        ],
      },
    } as any, res);

    expect(recordEvents.mock.calls[0][0][0]).toEqual(expect.objectContaining({
      sourceApp: 'unknown',
      sourcePlatform: 'unknown',
      metadata: {
        page: '/checkout',
        dataQualityFlags: ['missing_source_app', 'missing_source_platform'],
      },
    }));
  });
});
