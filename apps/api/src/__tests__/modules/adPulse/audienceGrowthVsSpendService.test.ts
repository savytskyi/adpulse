import {
  AudienceGrowthVsSpendService,
  buildAudienceGrowthVsSpendSeries,
} from '../../../modules/adPulse/funnel/audienceGrowthVsSpendService';
import {
  buildAudienceDailyMetricRows,
  buildSpendCampaignSelectionId,
} from '../../../modules/adPulse/socialAudienceTypes';

const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

describe('audience growth vs spend helpers', () => {
  it('computes net new audience only when consecutive snapshots exist', () => {
    const rows = buildAudienceDailyMetricRows(
      { start: '2026-04-01', end: '2026-04-04' },
      [
        {
          date: '2026-03-31',
          audienceCountEndOfDay: 100,
          rawPayload: { metricName: 'page_follows' },
        },
        {
          date: '2026-04-01',
          audienceCountEndOfDay: 108,
          rawPayload: { metricName: 'page_follows' },
        },
        {
          date: '2026-04-03',
          audienceCountEndOfDay: 120,
          rawPayload: { metricName: 'page_follows' },
        },
      ],
    );

    expect(rows).toEqual([
      expect.objectContaining({ date: '2026-04-01', audienceCountEndOfDay: 108, netNewAudience: 8 }),
      expect.objectContaining({ date: '2026-04-02', audienceCountEndOfDay: null, netNewAudience: null }),
      expect.objectContaining({ date: '2026-04-03', audienceCountEndOfDay: 120, netNewAudience: null }),
      expect.objectContaining({ date: '2026-04-04', audienceCountEndOfDay: null, netNewAudience: null }),
    ]);
  });

  it('uses exact follows and unfollows when provider snapshots include movement counts', () => {
    const rows = buildAudienceDailyMetricRows(
      { start: '2026-04-01', end: '2026-04-01' },
      [
        {
          date: '2026-04-01',
          audienceCountEndOfDay: 1000,
          newAudience: 10,
          audienceLoss: 2,
          rawPayload: { metricName: 'follows_and_unfollows' },
        },
      ],
    );

    expect(rows).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        audienceCountEndOfDay: 1000,
        newAudience: 10,
        audienceLoss: 2,
        netNewAudience: 8,
        rawPayload: expect.objectContaining({ newAudience: 10, audienceLoss: 2 }),
      }),
    ]);
  });

  it('keeps unavailable movement checks unknown instead of treating missing loss as zero', () => {
    const rows = buildAudienceDailyMetricRows(
      { start: '2026-04-01', end: '2026-04-01' },
      [
        {
          date: '2026-04-01',
          audienceCountEndOfDay: null,
          newAudience: 12,
          rawPayload: {
            metricName: 'follower_count',
            movementMetricChecked: 'follows_and_unfollows',
            movementMetricStatus: 'unavailable',
          },
        },
      ],
    );

    expect(rows).toEqual([
      expect.objectContaining({
        date: '2026-04-01',
        audienceCountEndOfDay: null,
        netNewAudience: null,
        newAudience: null,
        audienceLoss: null,
        rawPayload: expect.objectContaining({ movementMetricStatus: 'unavailable' }),
      }),
    ]);
  });

  it('aggregates mixed spend and audience providers into daily totals', () => {
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      audienceMetric: 'growth',
      aggregateSpend: true,
      aggregateAudience: true,
      spendSources: [
        {
          selectionId: 'ad-account-1',
          provider: 'meta_ads',
          providerLabel: 'Meta Ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaigns: [],
        },
      ],
      selectedAudienceSources: [
        {
          selectionId: 'audience-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T10:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'audience-2',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'page-1',
          sourceName: 'Brand Page',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T09:00:00.000Z',
          metadata: null,
        },
      ],
      spendRows: [
        {
          date: '2026-04-01',
          provider: 'meta_ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaignId: 'cmp-1',
          campaignName: 'Retargeting',
          amount: 120.55,
          currency: 'EUR',
        },
        {
          date: '2026-04-02',
          provider: 'meta_ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaignId: 'cmp-2',
          campaignName: 'Prospecting',
          amount: 98.21,
          currency: 'EUR',
        },
      ],
      audienceRows: [
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 4210,
          netNewAudience: 18,
        },
        {
          date: '2026-04-01',
          provider: 'facebook_page',
          sourceId: 'page-1',
          sourceName: 'Brand Page',
          audienceCountEndOfDay: 8021,
          netNewAudience: 4,
        },
        {
          date: '2026-04-02',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 4222,
          netNewAudience: 12,
        },
      ],
      paymentSources: [
        {
          provider: 'stripe',
          providerLabel: 'Stripe',
          sourceId: 'acct_1',
          sourceName: 'Primary Stripe',
        },
      ],
      paymentRows: [
        {
          date: '2026-04-02',
          provider: 'stripe',
          sourceId: 'acct_1',
          sourceName: 'Primary Stripe',
          grossAmount: 150,
          refundAmount: 25,
          netAmount: 125,
          paymentCount: 2,
          refundCount: 1,
        },
      ],
    });

    expect(series).toEqual([
      {
        key: 'spend_total',
        label: 'Ad spend',
        type: 'spend',
        data: [
          { date: '2026-04-01', value: 120.55 },
          { date: '2026-04-02', value: 98.21 },
          { date: '2026-04-03', value: 0 },
        ],
      },
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-01', value: 22, newAudience: 22, audienceLoss: 0, audienceGrowth: 22, audienceSize: 12231, movementStatus: 'inferred' },
          { date: '2026-04-02', value: 12, newAudience: 12, audienceLoss: 0, audienceGrowth: 12, audienceSize: null, movementStatus: 'partial' },
          { date: '2026-04-03', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null, movementStatus: 'unavailable' },
        ],
      },
      {
        key: 'payments_total',
        label: 'Payments received',
        type: 'payments',
        data: [
          { date: '2026-04-01', value: 0 },
          { date: '2026-04-02', value: 125 },
          { date: '2026-04-03', value: 0 },
        ],
      },
    ]);
  });

  it('keeps separate source series when aggregation is disabled and handles empty data', () => {
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-02',
      audienceMetric: 'growth',
      aggregateSpend: false,
      aggregateAudience: false,
      spendSources: [
        {
          selectionId: 'ad-account-1',
          provider: 'meta_ads',
          providerLabel: 'Meta Ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaigns: [],
        },
        {
          selectionId: 'ad-account-2',
          provider: 'google_ads',
          providerLabel: 'Google Ads',
          sourceId: '456',
          sourceName: 'Google Search',
          campaigns: [],
        },
      ],
      selectedAudienceSources: [
        {
          selectionId: 'audience-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-02T10:00:00.000Z',
          metadata: null,
        },
      ],
      spendRows: [
        {
          date: '2026-04-02',
          provider: 'google_ads',
          sourceId: '456',
          sourceName: 'Google Search',
          campaignId: 'cmp-2',
          campaignName: 'Search',
          amount: 40,
          currency: 'EUR',
        },
      ],
      audienceRows: [],
      paymentSources: [],
      paymentRows: [],
    });

    expect(series).toEqual([
      {
        key: 'spend:meta_ads:123',
        label: 'Meta Ads · Meta Main',
        type: 'spend',
        provider: 'meta_ads',
        sourceId: '123',
        sourceName: 'Meta Main',
        data: [
          { date: '2026-04-01', value: 0 },
          { date: '2026-04-02', value: 0 },
        ],
      },
      {
        key: 'spend:google_ads:456',
        label: 'Google Ads · Google Search',
        type: 'spend',
        provider: 'google_ads',
        sourceId: '456',
        sourceName: 'Google Search',
        data: [
          { date: '2026-04-01', value: 0 },
          { date: '2026-04-02', value: 40 },
        ],
      },
      {
        key: 'audience:instagram:ig-1',
        label: 'Instagram · @brand',
        type: 'audience_growth',
        provider: 'instagram',
        sourceId: 'ig-1',
        sourceName: '@brand',
        sourceUsername: 'brand',
        data: [
          { date: '2026-04-01', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null, movementStatus: 'unavailable' },
          { date: '2026-04-02', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null, movementStatus: 'unavailable' },
        ],
      },
    ]);
  });

  it('uses total audience size when the total metric is selected', () => {
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-03',
      audienceMetric: 'total',
      aggregateSpend: true,
      aggregateAudience: true,
      spendSources: [
        {
          selectionId: 'ad-account-1',
          provider: 'meta_ads',
          providerLabel: 'Meta Ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaigns: [],
        },
      ],
      selectedAudienceSources: [
        {
          selectionId: 'audience-1',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T10:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'audience-2',
          provider: 'telegram',
          providerLabel: 'Telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        },
      ],
      spendRows: [
        {
          date: '2026-04-01',
          provider: 'meta_ads',
          sourceId: '123',
          sourceName: 'Meta Main',
          campaignId: 'cmp-1',
          campaignName: 'Retargeting',
          amount: 120.55,
          currency: 'EUR',
        },
      ],
      audienceRows: [
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 4210,
          netNewAudience: 18,
        },
        {
          date: '2026-04-01',
          provider: 'telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          audienceCountEndOfDay: 812,
          netNewAudience: 6,
        },
        {
          date: '2026-04-02',
          provider: 'telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          audienceCountEndOfDay: 815,
          netNewAudience: 3,
        },
      ],
      paymentSources: [],
      paymentRows: [],
    });

    expect(series).toEqual([
      {
        key: 'spend_total',
        label: 'Ad spend',
        type: 'spend',
        data: [
          { date: '2026-04-01', value: 120.55 },
          { date: '2026-04-02', value: 0 },
          { date: '2026-04-03', value: 0 },
        ],
      },
      {
        key: 'audience_total',
        label: 'Ending audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-01', value: 5022, newAudience: 24, audienceLoss: 0, audienceGrowth: 24, audienceSize: 5022, movementStatus: 'inferred' },
          { date: '2026-04-02', value: null, newAudience: 3, audienceLoss: 0, audienceGrowth: 3, audienceSize: null, movementStatus: 'partial' },
          { date: '2026-04-03', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null, movementStatus: 'unavailable' },
        ],
      },
    ]);
  });

  it('preserves observed directional counts when a separate net reading disagrees', () => {
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceMetric: 'growth',
      aggregateSpend: true,
      aggregateAudience: true,
      spendSources: [],
      selectedAudienceSources: [
        {
          selectionId: 'audience-1',
          provider: 'telegram',
          providerLabel: 'Telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        },
      ],
      spendRows: [],
      audienceRows: [
        {
          date: '2026-04-01',
          provider: 'telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          audienceCountEndOfDay: 812,
          netNewAudience: 5,
          newAudience: 2,
          audienceLoss: 0,
        },
      ],
      paymentSources: [],
      paymentRows: [],
    });

    expect(series).toEqual([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        provider: 'telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        data: [{ date: '2026-04-01', value: 2, newAudience: 2, audienceLoss: 0, audienceGrowth: 2, audienceSize: 812, movementStatus: 'exact' }],
      },
    ]);
  });

  it('keeps per-source audience churn distinct when aggregation is disabled', () => {
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-02',
      audienceMetric: 'growth',
      aggregateSpend: true,
      aggregateAudience: false,
      spendSources: [],
      selectedAudienceSources: [
        {
          selectionId: 'audience-instagram',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        },
        {
          selectionId: 'audience-discord',
          provider: 'discord',
          providerLabel: 'Discord',
          sourceId: 'guild-1',
          sourceName: 'Community',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        },
      ],
      spendRows: [],
      audienceRows: [
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 497,
          netNewAudience: -3,
        },
        {
          date: '2026-04-01',
          provider: 'discord',
          sourceId: 'guild-1',
          sourceName: 'Community',
          audienceCountEndOfDay: 1200,
          netNewAudience: -5,
          newAudience: 2,
        },
        {
          date: '2026-04-02',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 501,
          netNewAudience: null,
          newAudience: 4,
        },
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'unselected-ig',
          sourceName: '@other',
          audienceCountEndOfDay: 999,
          netNewAudience: 50,
        },
      ],
      paymentSources: [],
      paymentRows: [],
    });

    expect(series).toEqual([
      {
        key: 'audience:instagram:ig-1',
        label: 'Instagram · @brand',
        type: 'audience_growth',
        provider: 'instagram',
        sourceId: 'ig-1',
        sourceName: '@brand',
        sourceUsername: 'brand',
        data: [
          { date: '2026-04-01', value: 0, newAudience: 0, audienceLoss: 3, audienceGrowth: -3, audienceSize: 497, movementStatus: 'inferred' },
          { date: '2026-04-02', value: 4, newAudience: 4, audienceLoss: 0, audienceGrowth: 4, audienceSize: 501, movementStatus: 'inferred' },
        ],
      },
      {
        key: 'audience:discord:guild-1',
        label: 'Discord · Community',
        type: 'audience_growth',
        provider: 'discord',
        sourceId: 'guild-1',
        sourceName: 'Community',
        data: [
          { date: '2026-04-01', value: 2, newAudience: 2, audienceLoss: 7, audienceGrowth: -5, audienceSize: 1200, movementStatus: 'inferred' },
          { date: '2026-04-02', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null, movementStatus: 'unavailable' },
        ],
      },
    ]);
  });

  it('merges social and telegram audience sources into one comparison response', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [
          {
            date: '2026-04-01',
            provider: 'meta_ads',
            sourceId: '123',
            sourceName: 'Meta Main',
            campaignId: 'cmp-1',
            campaignName: 'Retargeting',
            amount: 50,
            currency: 'EUR',
          },
        ],
        sources: [
          {
            selectionId: 'ad-account-1',
            provider: 'meta_ads',
            providerLabel: 'Meta Ads',
            sourceId: '123',
            sourceName: 'Meta Main',
            campaigns: [{ campaignId: 'cmp-1', campaignName: 'Retargeting' }],
          },
        ],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn()
        .mockResolvedValueOnce([
          {
            selectionId: 'audience-1',
            provider: 'instagram',
            providerLabel: 'Instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: '2026-04-01T10:00:00.000Z',
            metadata: null,
          },
        ])
        .mockResolvedValueOnce([
          {
            selectionId: 'audience-1',
            provider: 'instagram',
            providerLabel: 'Instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: '2026-04-01T10:00:00.000Z',
            metadata: null,
          },
        ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brand',
          audienceCountEndOfDay: 4210,
          netNewAudience: 18,
        },
      ]),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn()
        .mockResolvedValueOnce([
          {
            selectionId: 'chat-1',
            provider: 'telegram',
            providerLabel: 'Telegram',
            sourceId: '-1001',
            sourceName: 'Growth Channel',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: null,
            metadata: null,
          },
        ])
        .mockResolvedValueOnce([
          {
            selectionId: 'chat-1',
            provider: 'telegram',
            providerLabel: 'Telegram',
            sourceId: '-1001',
            sourceName: 'Growth Channel',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: null,
            metadata: null,
          },
        ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          audienceCountEndOfDay: 812,
          netNewAudience: 6,
        },
      ]),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };

    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceMetric: 'growth',
      audienceScopeMode: 'all',
      aggregateSpend: true,
      aggregateAudience: true,
    });

    expect(result).toEqual(expect.objectContaining({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceMetric: 'growth',
      currency: 'EUR',
      series: [
        {
          key: 'spend_total',
          label: 'Ad spend',
          type: 'spend',
          data: [{ date: '2026-04-01', value: 50 }],
        },
        {
          key: 'audience_total',
          label: 'New audience',
          type: 'audience_growth',
          data: [{ date: '2026-04-01', value: 24, newAudience: 24, audienceLoss: 0, audienceGrowth: 24, audienceSize: 5022, movementStatus: 'inferred' }],
        },
      ],
      sources: {
        spend: [
          {
            selectionId: 'ad-account-1',
            provider: 'meta_ads',
            providerLabel: 'Meta Ads',
            sourceId: '123',
            sourceName: 'Meta Main',
            campaigns: [{ campaignId: 'cmp-1', campaignName: 'Retargeting' }],
          },
        ],
        audience: [
          {
            selectionId: 'audience-1',
            provider: 'instagram',
            providerLabel: 'Instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: '2026-04-01T10:00:00.000Z',
            metadata: null,
          },
          {
            selectionId: 'chat-1',
            provider: 'telegram',
            providerLabel: 'Telegram',
            sourceId: '-1001',
            sourceName: 'Growth Channel',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: null,
            metadata: null,
          },
        ],
        selectedAudience: [
          {
            selectionId: 'audience-1',
            provider: 'instagram',
            providerLabel: 'Instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: '2026-04-01T10:00:00.000Z',
            metadata: null,
          },
          {
            selectionId: 'chat-1',
            provider: 'telegram',
            providerLabel: 'Telegram',
            sourceId: '-1001',
            sourceName: 'Growth Channel',
            isSelected: true,
            status: 'CONNECTED',
            lastSyncedAt: null,
            metadata: null,
          },
        ],
        payments: [],
      },
    }));

    expect(paymentReportingService.getDailyPaymentRows).toHaveBeenCalledWith(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      paymentProviders: undefined,
    });
  });

  it('preserves exact same-day acquisition and churn in aggregate audience series', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({ currency: 'EUR', rows: [], sources: [] }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'slack-source-1',
          provider: 'slack',
          providerLabel: 'Slack',
          sourceId: 'C-general',
          sourceName: 'general',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-01T10:00:00.000Z',
          metadata: null,
        },
      ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'slack',
          sourceId: 'C-general',
          sourceName: 'general',
          audienceCountEndOfDay: 108,
          netNewAudience: 8,
          newAudience: 10,
          audienceLoss: 2,
        },
      ]),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn().mockResolvedValue([]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([]),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({ currency: 'EUR', rows: [], sources: [] }),
    };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceProviders: ['slack'],
      audienceScopeMode: 'all',
      aggregateAudience: true,
    });

    expect(socialAudienceService.getDailyAudienceRows).toHaveBeenCalledWith(testScope, {
      dateFrom: '2026-03-31',
      dateTo: '2026-04-01',
      providers: ['slack'],
      sourceConnectionIds: ['slack-source-1'],
    });
    expect(result.series).toEqual([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        provider: 'slack',
        sourceId: 'C-general',
        sourceName: 'general',
        data: [{ date: '2026-04-01', value: 10, newAudience: 10, audienceLoss: 2, audienceGrowth: 8, audienceSize: 108, movementStatus: 'exact' }],
      },
    ]);
  });

  it('defaults auto scope to the most recently synced instagram source when no spend mapping is available', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [
          {
            selectionId: 'ad-account-1',
            provider: 'meta_ads',
            providerLabel: 'Meta Ads',
            sourceId: '123',
            sourceName: 'Meta Main',
            campaigns: [],
          },
        ],
        warnings: [],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'audience-older',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-old',
          sourceName: '@older',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-01T08:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'audience-newer',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-new',
          sourceName: '@newer',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-03T08:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'page-1',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'fb-page-1',
          sourceName: 'Brand Page',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-02T08:00:00.000Z',
          metadata: null,
        },
      ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-new',
          sourceName: '@newer',
          audienceCountEndOfDay: 500,
          netNewAudience: 12,
        },
      ]),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn().mockResolvedValue([]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([]),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };

    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceMetric: 'growth',
      audienceScopeMode: 'auto',
      aggregateSpend: true,
      aggregateAudience: true,
    });

    expect(result.sources.selectedAudience).toEqual([
      {
        selectionId: 'audience-newer',
        provider: 'instagram',
        providerLabel: 'Instagram',
        sourceId: 'ig-new',
        sourceName: '@newer',
        isSelected: true,
        status: 'CONNECTED',
        lastSyncedAt: '2026-04-03T08:00:00.000Z',
        metadata: null,
      },
    ]);
    expect(socialAudienceService.getDailyAudienceRows).toHaveBeenCalledWith(testScope, {
      dateFrom: '2026-03-31',
      dateTo: '2026-04-01',
      providers: undefined,
      sourceConnectionIds: ['audience-newer'],
    });
  });

  it.each([
    ['unavailable', []],
    ['partial', [{ date: '2026-04-01', provider: 'google_ads', sourceId: 'g1', sourceName: 'Search', campaignId: 'c', campaignName: 'C', amount: 20 }]],
  ])('reports %s spend as missing and not as zero', async (spendStatus, rows) => {
    const warnings = [{
      code: 'partial_live_data', message: 'Meta Ads could not be read.',
      affectedAccounts: [{ accountId: 'm1', accountName: 'Shop', platform: 'meta', reason: 'provider_unavailable' }],
    }];
    const sources = [
      { provider: 'meta_ads', providerLabel: 'Meta Ads', sourceId: 'm1', sourceName: 'Shop' },
      ...(rows.length ? [{ provider: 'google_ads', providerLabel: 'Google Ads', sourceId: 'g1', sourceName: 'Search' }] : []),
    ];
    const audience = { getSelectedSourceMetadata: jest.fn().mockResolvedValue([]), getAudienceSourceMetadata: jest.fn().mockResolvedValue([]), getDailyAudienceRows: jest.fn() };
    const service = new AudienceGrowthVsSpendService(
      { getDailySpendRows: jest.fn().mockResolvedValue({ currency: 'EUR', rows, sources, warnings }) } as any,
      audience as any,
      audience as any,
      { getDailyPaymentRows: jest.fn().mockResolvedValue({ currency: 'EUR', rows: [], sources: [] }) } as any,
    );
    const result = await service.getComparison(testScope, { dateFrom: '2026-04-01', dateTo: '2026-04-01', aggregateSpend: false });

    expect(result.spendStatus).toBe(spendStatus);
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'partial_live_data', affectedAccounts: warnings[0].affectedAccounts })]);
    expect(result.series.find(({ sourceId }) => sourceId === 'm1')?.data).toEqual([{ date: '2026-04-01', value: null }]);
    expect(result.paybackSignal?.metrics?.totalSpend).toBeNull();
  });

  it('rejects unsupported grouping before querying dependencies', async () => {
    const reportingService = { getDailySpendRows: jest.fn() };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn(),
      getDailyAudienceRows: jest.fn(),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn(),
      getDailyAudienceRows: jest.fn(),
    };
    const paymentReportingService = { getDailyPaymentRows: jest.fn() };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    await expect(service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      groupBy: 'week' as any,
    })).rejects.toThrow('Only groupBy=day is supported right now');

    expect(reportingService.getDailySpendRows).not.toHaveBeenCalled();
    expect(socialAudienceService.getSelectedSourceMetadata).not.toHaveBeenCalled();
    expect(telegramTrackingService.getAudienceSourceMetadata).not.toHaveBeenCalled();
    expect(paymentReportingService.getDailyPaymentRows).not.toHaveBeenCalled();
  });

  it('auto-selects an instagram audience source linked to the selected campaign over a fresher unmapped source', async () => {
    const spendSelectionId = '11111111-1111-4111-8111-111111111111';
    const campaignSelectionId = buildSpendCampaignSelectionId(spendSelectionId, 'cmp/1');
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [
          {
            selectionId: spendSelectionId,
            provider: 'meta_ads',
            providerLabel: 'Meta Ads',
            sourceId: 'ad-account-1',
            sourceName: 'Meta Main',
            campaigns: [{ campaignSelectionId, campaignId: 'cmp/1', campaignName: 'Launch' }],
          },
        ],
        warnings: [],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'audience-newer',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-new',
          sourceName: '@newer',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-04T08:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'audience-mapped',
          provider: 'instagram',
          providerLabel: 'Instagram',
          sourceId: 'ig-mapped',
          sourceName: '@mapped',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-01T08:00:00.000Z',
          metadata: { campaignIds: ['cmp/1'] },
        },
      ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'instagram',
          sourceId: 'ig-mapped',
          sourceName: '@mapped',
          audienceCountEndOfDay: 900,
          netNewAudience: 15,
        },
      ]),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn().mockResolvedValue([]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([]),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      campaignIds: [campaignSelectionId],
      audienceScopeMode: 'auto',
      aggregateSpend: true,
      aggregateAudience: true,
    });

    expect(result.sources.selectedAudience).toEqual([
      expect.objectContaining({
        selectionId: 'audience-mapped',
        sourceId: 'ig-mapped',
      }),
    ]);
    expect(socialAudienceService.getDailyAudienceRows).toHaveBeenCalledWith(testScope, {
      dateFrom: '2026-03-31',
      dateTo: '2026-04-01',
      providers: undefined,
      sourceConnectionIds: ['audience-mapped'],
    });
    expect(result.series).toEqual([
      {
        key: 'spend_total',
        label: 'Ad spend',
        type: 'spend',
        data: [{ date: '2026-04-01', value: 0 }],
      },
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        provider: 'instagram',
        sourceId: 'ig-mapped',
        sourceName: '@mapped',
        sourceUsername: 'mapped',
        data: [{ date: '2026-04-01', value: 15, newAudience: 15, audienceLoss: 0, audienceGrowth: 15, audienceSize: 900, movementStatus: 'inferred' }],
      },
    ]);
  });

  it('honors custom audience source selection and only queries the explicitly selected social sources', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
        warnings: [],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'explicit-page',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'page-1',
          sourceName: 'Brand Page',
          isSelected: false,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-01T08:00:00.000Z',
          metadata: null,
        },
        {
          selectionId: 'unselected-page',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'page-2',
          sourceName: 'Other Page',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: '2026-04-02T08:00:00.000Z',
          metadata: null,
        },
      ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'facebook_page',
          sourceId: 'page-1',
          sourceName: 'Brand Page',
          audienceCountEndOfDay: 320,
          netNewAudience: 9,
        },
      ]),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn(),
      getDailyAudienceRows: jest.fn(),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceProviders: ['facebook_page'],
      audienceScopeMode: 'custom',
      audienceSourceIds: ['explicit-page'],
    });

    expect(socialAudienceService.getSelectedSourceMetadata).toHaveBeenCalledWith(testScope, {
      providers: ['facebook_page'],
      includeUnselected: true,
    });
    expect(telegramTrackingService.getAudienceSourceMetadata).not.toHaveBeenCalled();
    expect(telegramTrackingService.getDailyAudienceRows).not.toHaveBeenCalled();
    expect(socialAudienceService.getDailyAudienceRows).toHaveBeenCalledWith(testScope, {
      dateFrom: '2026-03-31',
      dateTo: '2026-04-01',
      providers: ['facebook_page'],
      sourceConnectionIds: ['explicit-page'],
    });
    expect(result.sources.selectedAudience).toEqual([
      expect.objectContaining({ selectionId: 'explicit-page', sourceId: 'page-1' }),
    ]);
    expect(result.series).toEqual([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        provider: 'facebook_page',
        sourceId: 'page-1',
        sourceName: 'Brand Page',
        data: [{ date: '2026-04-01', value: 9, newAudience: 9, audienceLoss: 0, audienceGrowth: 9, audienceSize: 320, movementStatus: 'inferred' }],
      },
    ]);
  });

  it('does not honor custom social audience selections for reconnect-required sources', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
        warnings: [],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'stale-page',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          sourceId: 'old-page',
          sourceName: 'Old Page',
          isSelected: true,
          status: 'RECONNECT_REQUIRED',
          lastSyncedAt: '2026-03-01T08:00:00.000Z',
          metadata: null,
        },
      ]),
      getDailyAudienceRows: jest.fn(),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn(),
      getDailyAudienceRows: jest.fn(),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceProviders: ['facebook_page'],
      audienceScopeMode: 'custom',
      audienceSourceIds: ['stale-page'],
    });

    expect(socialAudienceService.getDailyAudienceRows).not.toHaveBeenCalled();
    expect(result.sources.selectedAudience).toEqual([]);
    expect(result.series).toEqual([]);
  });

  it('only queries telegram audience sources when the audience provider filter is telegram', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
        warnings: [],
      }),
    };
    const socialAudienceService = {
      getSelectedSourceMetadata: jest.fn(),
      getDailyAudienceRows: jest.fn(),
    };
    const telegramTrackingService = {
      getAudienceSourceMetadata: jest.fn().mockResolvedValue([
        {
          selectionId: 'chat-1',
          provider: 'telegram',
          providerLabel: 'Telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          isSelected: true,
          status: 'CONNECTED',
          lastSyncedAt: null,
          metadata: null,
        },
      ]),
      getDailyAudienceRows: jest.fn().mockResolvedValue([
        {
          date: '2026-04-01',
          provider: 'telegram',
          sourceId: '-1001',
          sourceName: 'Growth Channel',
          audienceCountEndOfDay: 1200,
          netNewAudience: 20,
        },
      ]),
    };
    const paymentReportingService = {
      getDailyPaymentRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [],
        sources: [],
      }),
    };
    const service = new AudienceGrowthVsSpendService(
      reportingService as any,
      socialAudienceService as any,
      telegramTrackingService as any,
      paymentReportingService as any,
    );

    const result = await service.getComparison(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      audienceProviders: ['telegram'],
      audienceScopeMode: 'auto',
    });

    expect(socialAudienceService.getSelectedSourceMetadata).not.toHaveBeenCalled();
    expect(socialAudienceService.getDailyAudienceRows).not.toHaveBeenCalled();
    expect(telegramTrackingService.getDailyAudienceRows).toHaveBeenCalledWith(testScope, {
      dateFrom: '2026-03-31',
      dateTo: '2026-04-01',
      chatConnectionIds: ['chat-1'],
    });
    expect(result.sources.audience).toEqual([
      expect.objectContaining({ provider: 'telegram', selectionId: 'chat-1' }),
    ]);
    expect(result.sources.selectedAudience).toEqual([
      expect.objectContaining({ provider: 'telegram', selectionId: 'chat-1' }),
    ]);
    expect(result.series).toEqual([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        provider: 'telegram',
        sourceId: '-1001',
        sourceName: 'Growth Channel',
        data: [{ date: '2026-04-01', value: 20, newAudience: 20, audienceLoss: 0, audienceGrowth: 20, audienceSize: 1200, movementStatus: 'inferred' }],
      },
    ]);
  });
});
