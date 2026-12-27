import {
  AttributionMatchingService,
  type AttributionEventMetricInput,
} from '../../../modules/adPulse/mobileAttribution/attributionMatchingService';
import type { DailySpendRow } from '../../../modules/adPulse/socialAudienceTypes';

const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function spendRow(overrides: Partial<DailySpendRow>): DailySpendRow {
  return {
    date: '2026-04-10',
    provider: 'meta_ads',
    sourceId: 'acc-1',
    sourceName: 'Meta',
    campaignId: 'cmp-1',
    campaignName: 'Scale',
    amount: 100,
    currency: 'EUR',
    ...overrides,
  };
}

function attributionEvent(overrides: Partial<AttributionEventMetricInput>): AttributionEventMetricInput {
  return {
    provider: 'appsflyer',
    occurredAt: new Date('2026-04-10T10:00:00.000Z'),
    mediaSource: 'Facebook Ads',
    campaignId: 'cmp-1',
    campaignName: 'Scale',
    eventType: 'install',
    revenue: 0,
    identityKey: 'install-1',
    ...overrides,
  };
}

function createService(rows: DailySpendRow[], currency = 'EUR') {
  return new AttributionMatchingService({
    getDailySpendRows: jest.fn().mockResolvedValue({
      currency,
      rows,
      sources: [],
    }),
  } as any);
}

describe('AttributionMatchingService', () => {
  it('allocates direct matches before weak matches and aggregates campaign rows across days', async () => {
    const service = new AttributionMatchingService({
      getDailySpendRows: jest.fn().mockResolvedValue({
        currency: 'EUR',
        rows: [
          { date: '2026-04-10', provider: 'meta_ads', sourceId: 'acc-1', sourceName: 'Meta', campaignId: 'cmp-1', campaignName: 'Scale', amount: 100, currency: 'EUR' },
          { date: '2026-04-11', provider: 'meta_ads', sourceId: 'acc-1', sourceName: 'Meta', campaignId: 'cmp-1', campaignName: 'Scale', amount: 80, currency: 'EUR' },
          { date: '2026-04-10', provider: 'meta_ads', sourceId: 'acc-1', sourceName: 'Meta', campaignId: 'cmp-2', campaignName: 'Prospecting', amount: 50, currency: 'EUR' },
        ],
        sources: [],
      }),
    } as any);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-11',
      events: [
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T10:00:00.000Z'), mediaSource: 'Facebook Ads', campaignId: 'cmp-1', campaignName: 'Scale', eventType: 'install', revenue: 0, identityKey: 'install-1' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T10:00:00.000Z'), mediaSource: 'Facebook Ads', campaignId: 'cmp-1', campaignName: 'Scale', eventType: 'install', revenue: 0, identityKey: 'install-4' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T11:00:00.000Z'), mediaSource: 'Facebook Ads', campaignId: 'cmp-unknown', campaignName: 'Unknown', eventType: 'install', revenue: 0, identityKey: 'install-2' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T12:00:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'install-3' },
      ],
    });

    expect(result.campaigns).toHaveLength(3);
    expect(result.campaigns).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'appsflyer', campaignId: 'cmp-1', installs: 2, matchedSpend: 180, matchStrength: 'direct' }),
      expect.objectContaining({ campaignId: 'cmp-unknown', matchedSpend: 50, matchStrength: 'weak' }),
      expect.objectContaining({ campaignId: null, matchedSpend: 0, matchStrength: 'unmatched' }),
    ]));
    expect(result.directMatchedInstalls).toBe(2);
    expect(result.weakMatchedInstalls).toBe(1);
    expect(result.unmatchedInstalls).toBe(1);
  });

  it('falls back to campaign name matching when attribution campaign ids are stale', async () => {
    const service = createService([
      spendRow({ campaignId: 'real-cmp-1', campaignName: 'Spring Sale', amount: 120 }),
    ]);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      events: [
        attributionEvent({ mediaSource: null, campaignId: 'stale-campaign-id', campaignName: '  Spring   Sale ', identityKey: 'user-1' }),
        attributionEvent({ mediaSource: null, campaignId: 'stale-campaign-id', campaignName: 'Spring Sale', eventType: 'purchase', revenue: 60, identityKey: 'user-1' }),
      ],
    });

    expect(result.campaigns).toEqual([
      expect.objectContaining({
        campaignId: 'stale-campaign-id',
        campaignName: '  Spring   Sale ',
        installs: 1,
        purchases: 1,
        revenue: 60,
        matchedSpend: 120,
        roas: 0.5,
        installToPurchaseRate: 1,
        matchStrength: 'direct',
      }),
    ]);
    expect(result.timeline).toEqual([
      { date: '2026-04-10', spend: 120, installs: 1, revenue: 60 },
    ]);
    expect(result.directMatchedInstalls).toBe(1);
  });

  it('does not infer direct matches from ambiguous campaign names across spend providers', async () => {
    const service = createService([
      spendRow({ provider: 'meta_ads', campaignId: null, campaignName: 'Launch', amount: 100 }),
      spendRow({ provider: 'google_ads', campaignId: null, campaignName: 'Launch', amount: 200 }),
    ]);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      events: [
        attributionEvent({ mediaSource: null, campaignId: null, campaignName: 'Launch', identityKey: 'user-1' }),
      ],
    });

    expect(result.campaigns).toEqual([
      expect.objectContaining({
        campaignName: 'Launch',
        matchedSpend: 0,
        matchStrength: 'unmatched',
      }),
    ]);
    expect(result.directMatchedInstalls).toBe(0);
    expect(result.unmatchedInstalls).toBe(1);
  });

  it('does not weak-match spend that has already been allocated directly', async () => {
    const service = createService([
      spendRow({ campaignId: 'cmp-1', campaignName: 'Scale', amount: 100 }),
    ]);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      events: [
        attributionEvent({ campaignId: 'cmp-1', campaignName: 'Scale', identityKey: 'direct-user' }),
        attributionEvent({ campaignId: 'unknown-campaign', campaignName: 'Unknown', identityKey: 'weak-user' }),
      ],
    });

    expect(result.campaigns).toEqual(expect.arrayContaining([
      expect.objectContaining({ campaignId: 'cmp-1', matchedSpend: 100, matchStrength: 'direct' }),
      expect.objectContaining({ campaignId: 'unknown-campaign', matchedSpend: 0, matchStrength: 'unmatched' }),
    ]));
    expect(result.timeline).toEqual([
      { date: '2026-04-10', spend: 100, installs: 2, revenue: 0 },
    ]);
    expect(result.directMatchedInstalls).toBe(1);
    expect(result.weakMatchedInstalls).toBe(0);
    expect(result.unmatchedInstalls).toBe(1);
  });

  it('allocates weak provider spend by revenue and then equal share when outcome weights are absent', async () => {
    const service = createService([
      spendRow({ provider: 'google_ads', campaignId: null, campaignName: null, amount: 90 }),
      spendRow({ date: '2026-04-11', provider: 'tiktok_ads', campaignId: null, campaignName: null, amount: 50 }),
    ]);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-11',
      events: [
        attributionEvent({ mediaSource: 'YouTube Ads', campaignId: null, campaignName: 'Revenue A', eventType: 'purchase', revenue: 30, identityKey: 'buyer-a' }),
        attributionEvent({ mediaSource: 'YouTube Ads', campaignId: null, campaignName: 'Revenue B', eventType: 'purchase', revenue: 60, identityKey: 'buyer-b' }),
        attributionEvent({ occurredAt: new Date('2026-04-11T10:00:00.000Z'), mediaSource: 'TikTok', campaignId: null, campaignName: 'Session A', eventType: 'session', identityKey: null }),
        attributionEvent({ occurredAt: new Date('2026-04-11T11:00:00.000Z'), mediaSource: 'TikTok', campaignId: null, campaignName: 'Session B', eventType: 'session', identityKey: null }),
      ],
    });

    expect(result.campaigns).toEqual(expect.arrayContaining([
      expect.objectContaining({ campaignName: 'Revenue A', installs: 0, purchases: 1, revenue: 30, matchedSpend: 30, cpi: null, installToPurchaseRate: null, matchStrength: 'weak' }),
      expect.objectContaining({ campaignName: 'Revenue B', installs: 0, purchases: 1, revenue: 60, matchedSpend: 60, cpi: null, installToPurchaseRate: null, matchStrength: 'weak' }),
      expect.objectContaining({ campaignName: 'Session A', sessions: 1, matchedSpend: 25, matchStrength: 'weak' }),
      expect.objectContaining({ campaignName: 'Session B', sessions: 1, matchedSpend: 25, matchStrength: 'weak' }),
    ]));
    expect(result.timeline).toEqual([
      { date: '2026-04-10', spend: 90, installs: 0, revenue: 90 },
      { date: '2026-04-11', spend: 50, installs: 0, revenue: 0 },
    ]);
  });

  it('uses unique identities for install-to-purchase rate and counts subscriptions as purchases', async () => {
    const service = createService([
      spendRow({ campaignId: 'cmp-1', campaignName: 'Scale', amount: 100 }),
    ]);

    const result = await service.buildMatchedReport({
      scope,
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      events: [
        attributionEvent({ eventType: 'install', identityKey: 'user-1' }),
        attributionEvent({ eventType: 'install', identityKey: 'user-2' }),
        attributionEvent({ eventType: 'purchase', revenue: 20, identityKey: 'user-1' }),
        attributionEvent({ eventType: 'purchase', revenue: 10, identityKey: 'user-1' }),
        attributionEvent({ eventType: 'subscribe', revenue: 30, identityKey: 'user-2' }),
      ],
    });

    expect(result.campaigns).toEqual([
      expect.objectContaining({
        installs: 2,
        purchases: 2,
        subscriptions: 1,
        revenue: 60,
        matchedSpend: 100,
        cpi: 50,
        roas: 0.6,
        installToPurchaseRate: 1,
        matchStrength: 'direct',
      }),
    ]);
  });

  it('reads spend from the selected workspace scope', async () => {
    const reportingService = {
      getDailySpendRows: jest.fn().mockResolvedValue({ currency: 'EUR', rows: [], sources: [] }),
    };
    const service = new AttributionMatchingService(reportingService as any);
    const selectedScope = { userId: 'user-1', workspaceId: 'workspace-2' };

    await service.buildMatchedReport({
      scope: selectedScope,
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      events: [],
    });

    expect(reportingService.getDailySpendRows).toHaveBeenCalledWith(selectedScope, {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      spendProviders: undefined,
      campaignIds: undefined,
    });
  });
});
