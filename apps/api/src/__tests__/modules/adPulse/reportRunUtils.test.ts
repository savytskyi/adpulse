import { runAtOnce } from '../../../lib/eventLoopTurns';
import {
  collectScopedCampaignAccountKeys,
  mergeStoredReportRows,
  reportRunNeedsMetricBackfill,
  selectLatestScopedDailyRuns,
  shouldPreferScopedReportRun,
} from '../../../modules/adPulse/insights/reportRunUtils';
import { fallbackCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRows';

function buildCampaignRow(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'META' as const,
    accountId: 'ext-meta-current',
    accountName: 'Meta Current',
    campaignId: 'campaign-a',
    campaignName: 'Campaign A',
    status: 'ACTIVE',
    spend: 50,
    impressions: 5000,
    clicks: 30,
    conversions: 2,
    revenue: 100,
    ...overrides,
  };
}

function buildMetricRow(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'META' as const,
    accountId: 'ext-meta-current',
    accountName: 'Meta Current',
    entityLevel: 'CAMPAIGN' as const,
    entityId: 'campaign-a',
    entityName: 'Campaign A',
    entityType: 'campaign',
    campaignId: 'campaign-a',
    campaignName: 'Campaign A',
    status: 'ACTIVE',
    spend: 50,
    impressions: 5000,
    clicks: 30,
    conversions: 2,
    revenue: 100,
    ...overrides,
  };
}

describe('reportRunUtils', () => {
  const reportRuns = [
    {
      campaignRows: [
        {
          platform: 'META' as const,
          accountId: 'ext-meta-current',
          accountName: 'Meta Current',
          campaignId: 'campaign-a',
          campaignName: 'Campaign A',
          status: 'ACTIVE',
          spend: 50,
          impressions: 5000,
          clicks: 30,
          conversions: 2,
          revenue: 100,
        },
        {
          platform: 'META' as const,
          accountId: 'ext-meta-old',
          accountName: 'Meta Old',
          campaignId: 'campaign-b',
          campaignName: 'Campaign B',
          status: 'ACTIVE',
          spend: 70,
          impressions: 7000,
          clicks: 40,
          conversions: 0,
          revenue: 0,
        },
        {
          platform: 'GOOGLE' as const,
          accountId: 'ext-google',
          accountName: 'Google Main',
          campaignId: 'campaign-c',
          campaignName: 'Campaign C',
          status: 'ENABLED',
          spend: 80,
          impressions: 8000,
          clicks: 45,
          conversions: 4,
          revenue: 160,
        },
      ],
    },
    {
      campaignRows: [
        {
          platform: 'META' as const,
          accountId: 'ext-meta-old',
          accountName: 'Meta Old',
          campaignId: 'campaign-d',
          campaignName: 'Campaign D',
          status: 'ACTIVE',
          spend: 65,
          impressions: 6500,
          clicks: 38,
          conversions: 1,
          revenue: 40,
        },
      ],
    },
  ];

  it('returns undefined when no scope is provided', () => {
    expect(collectScopedCampaignAccountKeys(reportRuns as any, { accountKeys: null, platforms: null })).toBeUndefined();
  });

  it('collects unique account keys for the requested platform across historical runs', () => {
    expect(collectScopedCampaignAccountKeys(reportRuns as any, { platforms: ['meta'] })).toEqual([
      'META:ext-meta-current',
      'META:ext-meta-old',
    ]);
  });

  it('prefers the explicit account scope when one is selected', () => {
    expect(collectScopedCampaignAccountKeys(reportRuns as any, { accountKeys: ['META:ext-meta-current'], platforms: ['meta'] })).toEqual([
      'META:ext-meta-current',
    ]);
  });

  it('prefers the run with scoped lower-level metric rows over a newer fallback run', () => {
    expect(shouldPreferScopedReportRun(
      {
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        })],
      } as any,
      {
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({ entityType: fallbackCampaignMetricEntityType })],
      } as any,
      { accountKeys: ['META:ext-meta-current'], platforms: ['meta'] },
    )).toBe(false);
  });

  it('prefers a non-fallback run when lower-level coverage is tied', () => {
    expect(shouldPreferScopedReportRun(
      {
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow()],
      } as any,
      {
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({ entityType: fallbackCampaignMetricEntityType })],
      } as any,
      { accountKeys: ['META:ext-meta-current'], platforms: ['meta'] },
    )).toBe(false);
  });

  it('uses campaign-row status when metric rows cover the same campaign', () => {
    const rows = mergeStoredReportRows({
      campaignRows: [buildCampaignRow({ status: 'PAUSED' })],
      metricRows: [buildMetricRow({ status: 'ACTIVE' })],
    } as any);

    expect(rows).toEqual([
      expect.objectContaining({
        campaignId: 'campaign-a',
        entityId: 'campaign-a',
        status: 'PAUSED',
      }),
    ]);
  });

  it('prefers the newer run when scoped fidelity is the same', () => {
    expect(shouldPreferScopedReportRun(
      {
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        })],
      } as any,
      {
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-2',
          entityName: 'Ad Set 2',
          entityType: 'meta_ad_set',
        })],
      } as any,
      { accountKeys: ['META:ext-meta-current'], platforms: ['meta'] },
    )).toBe(true);
  });

  it('keeps the run with broader campaign coverage when lower-level fidelity is tied', () => {
    expect(shouldPreferScopedReportRun(
      {
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [
          buildCampaignRow(),
          buildCampaignRow({
            campaignId: 'campaign-b',
            campaignName: 'Campaign B',
          }),
        ],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        })],
      } as any,
      {
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        })],
      } as any,
      { accountKeys: ['META:ext-meta-current'], platforms: ['meta'] },
    )).toBe(false);
  });

  it('backfills daily runs that only contain campaign rows', () => {
    expect(reportRunNeedsMetricBackfill({
      periodStart: new Date('2026-04-08T00:00:00.000Z'),
      periodEnd: new Date('2026-04-08T00:00:00.000Z'),
      campaignRows: [buildCampaignRow()],
      metricRows: [],
    }, null)).toBe(true);
  });

  it('selects the best same-day scoped run before any backfill work', () => {
    const selectedRuns = runAtOnce(selectLatestScopedDailyRuns([
      {
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T00:00:00.000Z'),
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [
          buildCampaignRow(),
          buildCampaignRow({
            campaignId: 'campaign-b',
            campaignName: 'Campaign B',
          }),
        ],
        metricRows: [buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        })],
      } as any,
      {
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T00:00:00.000Z'),
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [buildCampaignRow()],
        metricRows: [],
      } as any,
    ] as any, {
      accountKeys: ['META:ext-meta-current'],
      platforms: ['meta'],
    }));

    expect(selectedRuns.get('2026-04-08')?.reportRun.createdAt.toISOString()).toBe('2026-04-08T08:00:00.000Z');
  });

  it('prefers the same-day run with broader scoped account coverage for multi-account scopes', () => {
    const selectedRuns = runAtOnce(selectLatestScopedDailyRuns([
      {
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T00:00:00.000Z'),
        isMock: false,
        createdAt: new Date('2026-04-08T08:00:00.000Z'),
        campaignRows: [
          buildCampaignRow(),
          buildCampaignRow({
            platform: 'GOOGLE',
            accountId: 'ext-google',
            accountName: 'Google Main',
            campaignId: 'campaign-c',
            campaignName: 'Campaign C',
          }),
        ],
        metricRows: [],
      } as any,
      {
        periodStart: new Date('2026-04-08T00:00:00.000Z'),
        periodEnd: new Date('2026-04-08T00:00:00.000Z'),
        isMock: false,
        createdAt: new Date('2026-04-08T12:00:00.000Z'),
        campaignRows: [
          buildCampaignRow(),
        ],
        metricRows: [],
      } as any,
    ] as any, {
      accountKeys: ['META:ext-meta-current', 'GOOGLE:ext-google'],
      platforms: null,
    }));

    expect(selectedRuns.get('2026-04-08')?.reportRun.createdAt.toISOString()).toBe('2026-04-08T08:00:00.000Z');
  });
});
