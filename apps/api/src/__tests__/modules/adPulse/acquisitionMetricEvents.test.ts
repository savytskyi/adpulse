import { buildDailyAcquisitionMetricEvents } from '../../../modules/adPulse/reportData/acquisitionMetricEvents';

describe('buildDailyAcquisitionMetricEvents', () => {
  it('builds normalized ad metric events with deterministic dedupe keys', () => {
    const events = buildDailyAcquisitionMetricEvents({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      sourceCurrency: 'EUR',
      points: [
        {
          date: '2026-04-11',
          rows: [
            {
              platform: 'meta',
              accountId: 'act_123',
              accountName: 'Meta Main',
              campaignId: 'camp-1',
              campaignName: 'Retargeting',
              status: 'ACTIVE',
              spend: 42.5,
              impressions: 1200,
              clicks: 45,
              ctr: 3.75,
              cpc: 0.94,
              cpm: 35.42,
              conversions: 3,
              cpa: 14.17,
              instagramFollows: null,
              costPerInstagramFollow: null,
              instagramProfileVisits: null,
              costPerInstagramProfileVisit: null,
              revenue: 140,
              roas: 3.29,
              rawPayload: { campaign_id: 'camp-1', spend: '42.5' },
              deltas: {},
            },
          ],
        },
      ],
    });

    expect(events).toEqual([
      expect.objectContaining({
        userId: 'user-1',
        type: 'ad_metrics_daily',
        domain: 'acquisition',
        sourceApp: 'express',
        sourcePlatform: 'meta',
        externalSourceId: 'camp-1',
        workspaceId: 'workspace-1',
        dedupeKey: 'ad-metrics-daily:user-1:workspace-1:meta:123:camp-1:2026-04-11',
        rawPayload: { campaign_id: 'camp-1', spend: '42.5' },
        metadata: expect.objectContaining({
          date: '2026-04-11',
          sourceCurrency: 'EUR',
          entity: expect.objectContaining({
            accountId: '123',
            campaignId: 'camp-1',
          }),
          metrics: expect.objectContaining({
            spend: 42.5,
            impressions: 1200,
            conversions: 3,
            revenue: 140,
          }),
        }),
      }),
    ]);
  });

  it('falls back to campaign name when a campaign id is unavailable', () => {
    const [event] = buildDailyAcquisitionMetricEvents({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      sourceCurrency: 'USD',
      points: [
        {
          date: '2026-04-12',
          rows: [
            {
              platform: 'google',
              accountId: '1234567890',
              accountName: 'Search',
              campaignId: '',
              campaignName: 'Brand Search',
              status: 'ENABLED',
              spend: 18,
              impressions: 900,
              clicks: 40,
              ctr: 4.44,
              cpc: 0.45,
              cpm: 20,
              conversions: null,
              cpa: null,
              instagramFollows: null,
              costPerInstagramFollow: null,
              instagramProfileVisits: null,
              costPerInstagramProfileVisit: null,
              revenue: null,
              roas: null,
              deltas: {},
            },
          ],
        },
      ],
    });

    expect(event.dedupeKey).toBe('ad-metrics-daily:user-1:workspace-1:google:1234567890:brand-search:2026-04-12');
    expect(event.externalSourceId).toBeNull();
    expect(event.rawPayload).toBeNull();
  });
});
