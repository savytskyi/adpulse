import { AttributionInsightsService } from '../../../modules/adPulse/mobileAttribution/attributionInsightsService';
import type { AttributionEventMetricInput } from '../../../modules/adPulse/mobileAttribution/attributionMatchingService';
import type { MobileAttributionCampaignRow, MobileAttributionTimelinePoint } from '../../../modules/adPulse/mobileAttribution/types';

function buildCampaign(overrides: Partial<MobileAttributionCampaignRow> = {}): MobileAttributionCampaignRow {
  return {
    provider: 'appsflyer',
    mediaSource: 'Google Ads',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    installs: 0,
    sessions: 0,
    purchases: 0,
    subscriptions: 0,
    revenue: 0,
    matchedSpend: 0,
    cpi: null,
    roas: null,
    installToPurchaseRate: null,
    matchStrength: 'direct',
    ...overrides,
  };
}

function buildEvent(overrides: Partial<AttributionEventMetricInput>): AttributionEventMetricInput {
  return {
    provider: 'appsflyer',
    occurredAt: new Date('2026-04-10T00:00:00.000Z'),
    mediaSource: 'Google Ads',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    eventType: 'install',
    revenue: 0,
    identityKey: 'user-1',
    ...overrides,
  };
}

function buildOrganicInstalls(date: string, count: number): AttributionEventMetricInput[] {
  return Array.from({ length: count }, (_, index) => buildEvent({
    occurredAt: new Date(`${date}T12:${String(index).padStart(2, '0')}:00.000Z`),
    mediaSource: 'organic',
    campaignId: null,
    campaignName: null,
    identityKey: `organic-${date}-${index}`,
  }));
}

describe('AttributionInsightsService', () => {
  it('emits the initial mobile attribution insight rules', () => {
    const service = new AttributionInsightsService();
    const insights = service.buildInsights({
      currency: 'EUR',
      campaigns: [
        {
          provider: 'appsflyer',
          mediaSource: 'Facebook Ads',
          campaignId: 'cmp-low',
          campaignName: 'Cheap Traffic',
          installs: 40,
          sessions: 20,
          purchases: 1,
          subscriptions: 0,
          revenue: 20,
          matchedSpend: 40,
          cpi: 1,
          roas: 0.5,
          installToPurchaseRate: 0.025,
          matchStrength: 'direct',
        },
        {
          provider: 'appsflyer',
          mediaSource: 'Google Ads',
          campaignId: 'cmp-scale',
          campaignName: 'High ROAS',
          installs: 15,
          sessions: 10,
          purchases: 5,
          subscriptions: 0,
          revenue: 180,
          matchedSpend: 60,
          cpi: 4,
          roas: 3,
          installToPurchaseRate: 0.33,
          matchStrength: 'direct',
        },
      ],
      timeline: [
        { date: '2026-04-10', spend: 60, installs: 15, revenue: 180 },
        { date: '2026-04-11', spend: 0, installs: 8, revenue: 40 },
      ],
      events: [
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T09:00:00.000Z'), mediaSource: 'Facebook Ads', campaignId: 'cmp-low', campaignName: 'Cheap Traffic', eventType: 'install', revenue: 0, identityKey: 'user-a' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-13T09:00:00.000Z'), mediaSource: 'Facebook Ads', campaignId: 'cmp-low', campaignName: 'Cheap Traffic', eventType: 'purchase', revenue: 20, identityKey: 'user-a' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T10:00:00.000Z'), mediaSource: 'Google Ads', campaignId: 'cmp-scale', campaignName: 'High ROAS', eventType: 'install', revenue: 0, identityKey: 'user-b' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-12T10:00:00.000Z'), mediaSource: 'Google Ads', campaignId: 'cmp-scale', campaignName: 'High ROAS', eventType: 'purchase', revenue: 60, identityKey: 'user-b' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T11:00:00.000Z'), mediaSource: 'Google Ads', campaignId: 'cmp-scale', campaignName: 'High ROAS', eventType: 'install', revenue: 0, identityKey: 'user-c' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-12T11:00:00.000Z'), mediaSource: 'Google Ads', campaignId: 'cmp-scale', campaignName: 'High ROAS', eventType: 'subscribe', revenue: 120, identityKey: 'user-c' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-10T12:00:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-1' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T12:00:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-2' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T12:30:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-3' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T13:00:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-4' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T13:30:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-5' },
        { provider: 'appsflyer', occurredAt: new Date('2026-04-11T14:00:00.000Z'), mediaSource: 'organic', campaignId: null, campaignName: null, eventType: 'install', revenue: 0, identityKey: 'organic-6' },
      ],
    });

    expect(insights.map((insight) => insight.type)).toEqual(expect.arrayContaining([
      'low_quality_traffic',
      'scale_candidate',
      'delayed_conversions',
      'organic_brand_lift',
    ]));
  });

  it('selects the strongest campaign candidates instead of the first eligible row', () => {
    const service = new AttributionInsightsService();
    const insights = service.buildInsights({
      currency: 'EUR',
      campaigns: [
        buildCampaign({
          campaignId: 'low-smaller',
          campaignName: 'Smaller Cheap Installs',
          installs: 20,
          cpi: 0.2,
          installToPurchaseRate: 0.04,
        }),
        buildCampaign({
          campaignId: 'low-best',
          campaignName: null,
          mediaSource: 'Meta Ads',
          installs: 40,
          cpi: 0.7,
          installToPurchaseRate: 0.03,
        }),
        buildCampaign({
          campaignId: 'low-higher-cpi',
          campaignName: 'Higher CPI Cheap Installs',
          installs: 40,
          cpi: 1.1,
          installToPurchaseRate: 0.02,
        }),
        buildCampaign({
          campaignId: 'scale-lower-roas',
          campaignName: 'Lower ROAS',
          matchedSpend: 40,
          revenue: 200,
          roas: 2.5,
        }),
        buildCampaign({
          campaignId: 'scale-lower-revenue',
          campaignName: 'Lower Revenue Tie',
          matchedSpend: 40,
          revenue: 90,
          roas: 3,
        }),
        buildCampaign({
          campaignId: 'scale-best',
          campaignName: 'Best Scale Candidate',
          matchedSpend: 60,
          revenue: 120,
          roas: 3,
        }),
      ],
      timeline: [],
      events: [],
    });

    expect(insights.map((insight) => insight.type)).toEqual(['low_quality_traffic', 'scale_candidate']);
    expect(insights.find((insight) => insight.type === 'low_quality_traffic')).toEqual(expect.objectContaining({
      description: expect.stringContaining('Meta Ads'),
      evidence: expect.objectContaining({ campaignId: 'low-best', installs: 40, cpi: 0.7 }),
    }));
    expect(insights.find((insight) => insight.type === 'scale_candidate')).toEqual(expect.objectContaining({
      evidence: expect.objectContaining({ campaignId: 'scale-best', revenue: 120, roas: 3 }),
    }));
  });

  it('suppresses insights when thresholds and causal ordering are not met', () => {
    const service = new AttributionInsightsService();
    const timeline: MobileAttributionTimelinePoint[] = [
      { date: '2026-04-10', spend: 0, installs: 1, revenue: 0 },
      { date: '2026-04-11', spend: 25, installs: 6, revenue: 0 },
    ];

    const insights = service.buildInsights({
      currency: 'EUR',
      campaigns: [
        buildCampaign({ campaignId: 'too-few-installs', installs: 9, cpi: 0.5, installToPurchaseRate: 0.01 }),
        buildCampaign({ campaignId: 'missing-cpi', installs: 30, cpi: null, installToPurchaseRate: 0.01 }),
        buildCampaign({ campaignId: 'weak-roas', matchedSpend: 100, revenue: 149, roas: 1.49 }),
      ],
      timeline,
      events: [
        buildEvent({
          occurredAt: new Date('2026-04-10T08:00:00.000Z'),
          eventType: 'purchase',
          identityKey: 'purchase-before-install',
        }),
        buildEvent({
          occurredAt: new Date('2026-04-10T09:00:00.000Z'),
          identityKey: 'purchase-before-install',
        }),
        buildEvent({
          occurredAt: new Date('2026-04-10T10:00:00.000Z'),
          eventType: 'session',
          identityKey: 'session-only',
        }),
        buildEvent({
          occurredAt: new Date('2026-04-10T11:00:00.000Z'),
          identityKey: null,
        }),
        buildEvent({
          occurredAt: new Date('2026-04-10T12:00:00.000Z'),
          identityKey: 'single-delayed-journey',
        }),
        buildEvent({
          occurredAt: new Date('2026-04-13T12:00:00.000Z'),
          eventType: 'purchase',
          identityKey: 'single-delayed-journey',
        }),
        ...buildOrganicInstalls('2026-04-10', 1),
        ...buildOrganicInstalls('2026-04-11', 6),
      ],
    });

    expect(insights).toEqual([]);
  });

  it('does not flag delayed conversions when matched journeys convert quickly', () => {
    const service = new AttributionInsightsService();
    const events = ['a', 'b', 'c'].flatMap((identityKey, index) => [
      buildEvent({
        occurredAt: new Date(`2026-04-10T0${index}:00:00.000Z`),
        identityKey,
      }),
      buildEvent({
        occurredAt: new Date(`2026-04-11T0${index}:00:00.000Z`),
        eventType: 'purchase',
        identityKey,
      }),
    ]);

    expect(service.buildInsights({
      currency: 'EUR',
      campaigns: [],
      timeline: [],
      events,
    })).toEqual([]);
  });
});
