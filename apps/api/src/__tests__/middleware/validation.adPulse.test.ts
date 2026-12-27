import { adPulseSchemas } from '../../middleware/validation';

describe('adPulseSchemas', () => {
  it('accepts a valid report config payload', () => {
    const { error } = adPulseSchemas.updateReportConfig.validate({
      timezone: 'UTC',
      deliveryTime: '08:30',
      deliveryCadence: 'weekly',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
      includedPlatforms: ['meta', 'google'],
      includedAccountIds: ['123e4567-e89b-12d3-a456-426614174000'],
      deliveryChannels: ['email', 'telegram'],
      isEnabled: true,
    });

    expect(error).toBeUndefined();
  });

  it('rejects malformed payloads', () => {
    const { error } = adPulseSchemas.startIntegration.validate({
      redirectUri: 'not-a-url',
    });

    expect(error).toBeDefined();
  });

  it('requires provider state on integration completion', () => {
    const { error } = adPulseSchemas.completeIntegration.validate({
      code: 'code-1',
      redirectUri: 'https://app.example.com/callback',
    });

    expect(error).toBeDefined();
  });

  it('rejects unsupported report platforms', () => {
    const { error } = adPulseSchemas.updateReportConfig.validate({
      timezone: 'UTC',
      deliveryTime: '08:30',
      deliveryCadence: 'daily',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      includedPlatforms: ['meta', 'snapchat'],
      includedAccountIds: ['123e4567-e89b-12d3-a456-426614174000'],
      deliveryChannels: ['email'],
      isEnabled: true,
    });

    expect(error).toBeDefined();
  });

  it('accepts ad-hoc single-day and date-range report payloads', () => {
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-10', endDate: '2026-04-10' }).error).toBeUndefined();
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-10' }).error?.message).toContain('Provide both startDate and endDate');
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-10', endDate: '2026-04-12' }).error).toBeUndefined();
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-10', endDate: '2026-04-12', includeComparison: true }).error).toBeUndefined();
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-10', endDate: '2026-04-12', platform: 'google', accountId: '1234567890', status: 'paused' }).error).toBeUndefined();
  });

  it('accepts valid report breakdown payloads', () => {
    expect(
      adPulseSchemas.reportBreakdown.validate({
        startDate: '2026-04-10',
        endDate: '2026-04-12',
        platform: 'meta',
        accountId: 'account-1',
        campaignId: 'campaign-1',
        entityLevel: 'adset',
      }).error,
    ).toBeUndefined();
  });

  it('rejects invalid ad-hoc report ranges', () => {
    expect(adPulseSchemas.generateReport.validate({ endDate: '2026-04-12' }).error).toBeDefined();
    expect(adPulseSchemas.generateReport.validate({ startDate: '2026-04-12', endDate: '2026-04-10' }).error).toBeDefined();
  });

  it('rejects invalid report breakdown ranges', () => {
    expect(adPulseSchemas.reportBreakdown.validate({ endDate: '2026-04-12' }).error).toBeDefined();
    expect(
      adPulseSchemas.reportBreakdown.validate({
        startDate: '2026-04-12',
        endDate: '2026-04-10',
      }).error,
    ).toBeDefined();
  });

  it('validates account selection and telegram toggle payloads', () => {
    expect(
      adPulseSchemas.selectAccounts.validate({
        accountIds: ['123e4567-e89b-12d3-a456-426614174000'],
      }).error,
    ).toBeUndefined();
    expect(adPulseSchemas.selectAccounts.validate({ accountIds: ['not-a-uuid'] }).error).toBeDefined();

    expect(adPulseSchemas.updateTelegram.validate({ isEnabled: true }).error).toBeUndefined();
    expect(adPulseSchemas.updateTelegram.validate({ isEnabled: 'yes' }).error).toBeDefined();
  });

  it('validates and coerces insights query params', () => {
    const { error, value } = adPulseSchemas.insightsQuery.validate({
      startDate: '2026-04-08',
      endDate: '2026-04-09',
      accountId: 'account-1',
      accountIds: 'account-2',
      platform: 'google',
      limit: '5',
      debug: 'true',
      forceFresh: 'false',
    });

    expect(error).toBeUndefined();
    expect(value).toEqual({
      startDate: '2026-04-08',
      endDate: '2026-04-09',
      accountId: 'account-1',
      accountIds: ['account-2'],
      platform: 'google',
      limit: 5,
      debug: true,
      forceFresh: false,
    });
  });

  it('rejects invalid insights query params instead of ignoring them', () => {
    expect(adPulseSchemas.insightsQuery.validate({ limit: 'abc' }).error?.message).toContain('Limit must be a positive integer');
    expect(adPulseSchemas.insightsQuery.validate({ platform: 'snapchat' }).error).toBeDefined();
    expect(adPulseSchemas.insightsQuery.validate({ forceFresh: 'sometimes' }).error).toBeDefined();
    expect(adPulseSchemas.insightsQuery.validate({ startDate: '2026-02-31' }).error?.message).toContain('"startDate" must be a valid YYYY-MM-DD date');
    expect(adPulseSchemas.insightsQuery.validate({ startDate: '2026-04-09', endDate: '2026-04-08' }).error?.message).toContain('endDate must be on or after startDate');
  });

  it('validates and normalizes audience growth vs spend query params', () => {
    const { error, value } = adPulseSchemas.audienceGrowthVsSpendQuery.validate({
      dateFrom: '2026-04-01',
      spendProviders: ['meta_ads', 'google_ads'],
      adAccountIds: 'account-1',
      campaignIds: '11111111-1111-4111-8111-111111111111:campaign-1',
      audienceProviders: 'telegram',
      audienceSourceIds: 'source-1',
      audienceScopeMode: 'custom',
      paymentProviders: 'stripe',
      audienceMetric: 'total',
      aggregateSpend: 'false',
      aggregateAudience: 'true',
    });

    expect(error).toBeUndefined();
    expect(value).toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      spendProviders: ['meta_ads', 'google_ads'],
      adAccountIds: ['account-1'],
      campaignIds: ['11111111-1111-4111-8111-111111111111:campaign-1'],
      audienceProviders: ['telegram'],
      audienceSourceIds: ['source-1'],
      audienceScopeMode: 'custom',
      paymentProviders: ['stripe'],
      audienceMetric: 'total',
      groupBy: 'day',
      aggregateSpend: false,
      aggregateAudience: true,
    });
  });

  it('rejects invalid audience growth vs spend query params instead of filtering them out', () => {
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-01', spendProviders: 'snapchat_ads' }).error).toBeDefined();
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-01', audienceProviders: 'threads' }).error).toBeDefined();
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-01', paymentProviders: 'paypal' }).error).toBeDefined();
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-01', aggregateSpend: 'sometimes' }).error).toBeDefined();
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-31' }).error?.message).toContain('"dateFrom" must be a valid YYYY-MM-DD date');
    expect(adPulseSchemas.audienceGrowthVsSpendQuery.validate({ dateFrom: '2026-04-02', dateTo: '2026-04-01' }).error?.message).toContain('endDate must be on or after startDate');
  });

  it('validates organic social sync lookback days', () => {
    expect(adPulseSchemas.syncOrganicSocialProvider.validate({}).value).toEqual({ days: 30 });
    expect(adPulseSchemas.syncOrganicSocialProvider.validate({ days: 30 }).error).toBeUndefined();
    expect(adPulseSchemas.syncOrganicSocialProvider.validate({ days: 90 }).error).toBeUndefined();
    expect(adPulseSchemas.syncOrganicSocialProvider.validate({ days: 7 }).error).toBeDefined();
  });

  it('validates and normalizes organic social report query params', () => {
    const { error, value } = adPulseSchemas.organicSocialReportQuery.validate({
      dateFrom: '2026-04-01',
      providers: ['instagram', 'threads'],
      sourceIds: 'account-1',
      sourceKeys: 'instagram:account-1',
    });

    expect(error).toBeUndefined();
    expect(value).toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram', 'threads'],
      sourceIds: ['account-1'],
      sourceKeys: ['instagram:account-1'],
    });
  });

  it('rejects invalid organic social report query params', () => {
    expect(adPulseSchemas.organicSocialReportQuery.validate({ dateFrom: '2026-04-01', providers: 'snapchat' }).error).toBeDefined();
    expect(adPulseSchemas.organicSocialReportQuery.validate({ dateFrom: '2026-04-01', sourceKeys: 'snapchat:account-1' }).error).toBeDefined();
    expect(adPulseSchemas.organicSocialReportQuery.validate({ dateFrom: '2026-04-01', sourceKeys: 'x:%E0%A4%A' }).error?.message).toContain('valid organic social source key');
    expect(adPulseSchemas.organicSocialReportQuery.validate({ dateFrom: '2026-04-31' }).error?.message).toContain('"dateFrom" must be a valid YYYY-MM-DD date');
    expect(adPulseSchemas.organicSocialReportQuery.validate({ dateFrom: '2026-04-02', dateTo: '2026-04-01' }).error?.message).toContain('endDate must be on or after startDate');
  });

  it('validates Paddle payment credentials', () => {
    expect(adPulseSchemas.connectPaddlePayments.validate({
      apiKey: 'pdl_live_1234567890',
      webhookSecret: 'paddle-webhook-secret',
      environment: 'production',
    }).error).toBeUndefined();

    expect(adPulseSchemas.connectPaddlePayments.validate({
      apiKey: 'short',
      webhookSecret: 'secret',
      environment: 'staging',
    }).error).toBeDefined();
  });

  it('allows only http or https Telegram tracked-link destination URLs', () => {
    expect(adPulseSchemas.createTelegramTrackedLink.validate({
      telegramChatConnectionId: '123e4567-e89b-12d3-a456-426614174000',
      destinationType: 'external',
      destinationUrl: 'https://example.com/path',
    }).error).toBeUndefined();

    expect(adPulseSchemas.createTelegramTrackedLink.validate({
      telegramChatConnectionId: '123e4567-e89b-12d3-a456-426614174000',
      destinationType: 'external',
      destinationUrl: 'javascript:alert(1)',
    }).error).toBeDefined();

    expect(adPulseSchemas.updateTelegramTrackedLink.validate({
      destinationUrl: 'data:text/html,phishing',
    }).error).toBeDefined();
  });

  it('rejects arbitrary metadata on public Smart Link tracking token consumption', () => {
    expect(adPulseSchemas.consumePublicTrackingToken.validate({
      token: 'aps_token',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      externalUserId: 'tg-user-1',
    }).error).toBeUndefined();

    expect(adPulseSchemas.consumePublicTrackingToken.validate({
      token: 'aps_token',
      eventType: 'telegram_bot_start',
      sourcePlatform: 'telegram',
      metadata: { forged: true },
    }).error).toBeDefined();
  });

  it('accepts valid first-party purchase ingestion payloads', () => {
    expect(adPulseSchemas.ingestFirstPartyPurchase.validate({
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'cs_123',
      amount: 99,
      currency: 'USD',
      occurredAt: '2026-04-11T12:00:00.000Z',
      trackingContext: {
        anonymousId: 'anon-1',
        landingUrl: 'https://adpulse.app/pricing?utm_source=google',
        utmSource: 'google',
        gclid: 'gclid-123',
      },
    }).error).toBeUndefined();
  });

  it('does not require tenant id for first-party purchase ingestion', () => {
    const { error } = adPulseSchemas.ingestFirstPartyPurchase.validate({
      email: 'buyer@example.com',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'cs_123',
      amount: 99,
      currency: 'USD',
      occurredAt: '2026-04-11T12:00:00.000Z',
      trackingContext: {
        anonymousId: 'anon-1',
      },
    });

    expect(error).toBeUndefined();
  });

  it('does not treat body user ids as sufficient for first-party purchase ingestion', () => {
    const { error } = adPulseSchemas.ingestFirstPartyPurchase.validate({
      userId: '123e4567-e89b-12d3-a456-426614174000',
      provider: 'STRIPE',
      purchaseKind: 'subscription',
      externalId: 'cs_123',
      amount: 99,
      currency: 'USD',
      occurredAt: '2026-04-11T12:00:00.000Z',
    });

    expect(error?.message).toContain('must contain at least one of [email, trackingContext]');
  });

  it('accepts valid generalized event ingestion payloads', () => {
    expect(adPulseSchemas.ingestEvents.validate({
      events: [
        {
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
          rawPayload: {
            campaign_id: 'campaign-1',
          },
        },
      ],
    }).error).toBeUndefined();
  });

  it('rejects malformed first-party purchase ingestion payloads', () => {
    expect(adPulseSchemas.ingestFirstPartyPurchase.validate({
      tenantId: 'merchant-1',
      provider: 'STRIPE',
      purchaseKind: 'invalid',
      externalId: 'cs_123',
      amount: -1,
      currency: 'USD',
      occurredAt: 'not-a-date',
    }).error).toBeDefined();
  });

  it('rejects malformed generalized event ingestion payloads', () => {
    expect(adPulseSchemas.ingestEvents.validate({
      events: [
        {
          type: '',
          domain: 'acquisition',
          sourceApp: 'express',
          occurredAt: 'not-a-date',
        },
      ],
    }).error).toBeDefined();
    expect(adPulseSchemas.ingestEvents.validate({ events: [] }).error).toBeDefined();
  });

  it('accepts valid change marker payloads', () => {
    expect(adPulseSchemas.createChangeMarker.validate({
      date: '2026-04-10',
      type: 'changed_landing_page',
      category: 'marketing',
      note: 'Global launch update',
    }).error).toBeUndefined();

    expect(adPulseSchemas.createChangeMarker.validate({
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      date: '2026-04-10',
      type: 'changed_landing_page',
      category: 'product',
      note: 'Swapped hero and CTA',
    }).error).toBeUndefined();

    expect(adPulseSchemas.updateChangeMarker.validate({
      type: 'updated_creative',
      category: null,
      note: '',
    }).error).toBeUndefined();
  });

  it('rejects invalid change marker payloads', () => {
    expect(adPulseSchemas.createChangeMarker.validate({
      accountId: '',
      date: '2026-04-10',
      type: 'changed_landing_page',
    }).error).toBeDefined();

    expect(adPulseSchemas.createChangeMarker.validate({
      date: '2026-04-10',
      type: 'unknown_change',
    }).error).toBeDefined();

    expect(adPulseSchemas.createChangeMarker.validate({
      date: '2026-04-10',
      type: 'other',
      category: 'invalid_category',
    }).error).toBeDefined();

    expect(adPulseSchemas.updateChangeMarker.validate({}).error).toBeDefined();
  });
});
