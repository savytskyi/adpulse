import {
  buildTargetMetricBackfillAccountKeySet,
  storedAccountNeedsMetricBackfill,
} from '../../../modules/adPulse/adMetrics/metricRowCoverage';
import { degradedCampaignMetricEntityType, fallbackCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRows';
import { linkedInCampaignMetricEntityType } from '../../../modules/adPulse/adMetrics/metricRowSemantics';

function buildCampaignRow(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'META' as const,
    accountId: 'ext-meta',
    accountName: 'Meta Account',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    ...overrides,
  };
}

function buildMetricRow(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'META' as const,
    accountId: 'ext-meta',
    accountName: 'Meta Account',
    entityLevel: 'CAMPAIGN' as const,
    entityId: 'campaign-1',
    entityName: 'Campaign 1',
    entityType: 'campaign',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    ...overrides,
  };
}

describe('metricRowCoverage', () => {
  it('treats Meta campaign-only metric rows as needing a backfill', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow()],
      metricRows: [buildMetricRow()],
    }, 'META:ext-meta')).toBe(true);
  });

  it('treats Meta subcampaign metric rows as complete', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow()],
      metricRows: [buildMetricRow({
        entityLevel: 'SUBCAMPAIGN',
        entityId: 'adset-1',
        entityName: 'Ad Set 1',
        entityType: 'meta_ad_set',
      })],
    }, 'META:ext-meta')).toBe(false);
  });

  it('treats explicit fallback metric rows as incomplete even on LinkedIn', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow({ platform: 'LINKEDIN', accountId: 'ext-linkedin' })],
      metricRows: [buildMetricRow({
        platform: 'LINKEDIN',
        accountId: 'ext-linkedin',
        entityType: fallbackCampaignMetricEntityType,
      })],
    }, 'LINKEDIN:ext-linkedin')).toBe(true);
  });

  it('treats LinkedIn campaign-only metric rows as needing a backfill', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow({ platform: 'LINKEDIN', accountId: 'ext-linkedin' })],
      metricRows: [buildMetricRow({
        platform: 'LINKEDIN',
        accountId: 'ext-linkedin',
      })],
    }, 'LINKEDIN:ext-linkedin')).toBe(true);
  });

  it('treats Reddit campaign-only metric rows as needing a backfill', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow({ platform: 'REDDIT', accountId: 'ext-reddit' })],
      metricRows: [buildMetricRow({
        platform: 'REDDIT',
        accountId: 'ext-reddit',
      })],
    }, 'REDDIT:ext-reddit')).toBe(true);
  });

  it('treats LinkedIn degraded campaign rows as complete best-effort rows', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow({ platform: 'LINKEDIN', accountId: 'ext-linkedin' })],
      metricRows: [buildMetricRow({
        platform: 'LINKEDIN',
        accountId: 'ext-linkedin',
        entityType: linkedInCampaignMetricEntityType,
      })],
    }, 'LINKEDIN:ext-linkedin')).toBe(false);
  });

  it('treats degraded Meta campaign rows as complete best-effort rows', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow()],
      metricRows: [buildMetricRow({ entityType: degradedCampaignMetricEntityType })],
    }, 'META:ext-meta')).toBe(false);
  });

  it('treats TikTok campaign-only metric rows as needing a backfill', () => {
    expect(storedAccountNeedsMetricBackfill({
      campaignRows: [buildCampaignRow({ platform: 'TIKTOK', accountId: 'ext-tiktok' })],
      metricRows: [buildMetricRow({
        platform: 'TIKTOK',
        accountId: 'ext-tiktok',
      })],
    }, 'TIKTOK:ext-tiktok')).toBe(true);
  });

  it('targets only incomplete requested accounts unless forced', () => {
    expect(buildTargetMetricBackfillAccountKeySet({
      campaignRows: [
        buildCampaignRow(),
        buildCampaignRow({ platform: 'GOOGLE', accountId: 'ext-google', campaignId: 'campaign-2', campaignName: 'Campaign 2' }),
      ],
      metricRows: [
        buildMetricRow({
          entityLevel: 'SUBCAMPAIGN',
          entityId: 'adset-1',
          entityName: 'Ad Set 1',
          entityType: 'meta_ad_set',
        }),
        buildMetricRow({
          platform: 'GOOGLE',
          accountId: 'ext-google',
          campaignId: 'campaign-2',
          campaignName: 'Campaign 2',
          entityId: 'campaign-2',
          entityName: 'Campaign 2',
        }),
      ],
    }, {
      accountKeys: ['META:ext-meta', 'GOOGLE:ext-google'],
    })).toEqual(new Set(['GOOGLE:ext-google']));
  });

  it('includes already-complete requested accounts when forced', () => {
    expect(buildTargetMetricBackfillAccountKeySet({
      campaignRows: [buildCampaignRow()],
      metricRows: [buildMetricRow({
        entityLevel: 'SUBCAMPAIGN',
        entityId: 'adset-1',
        entityName: 'Ad Set 1',
        entityType: 'meta_ad_set',
      })],
    }, {
      accountKeys: ['META:ext-meta'],
      force: true,
    })).toEqual(new Set(['META:ext-meta']));
  });

  it('does not target degraded best-effort rows unless forced', () => {
    expect(buildTargetMetricBackfillAccountKeySet({
      campaignRows: [buildCampaignRow()],
      metricRows: [buildMetricRow({ entityType: degradedCampaignMetricEntityType })],
    }, {
      accountKeys: ['META:ext-meta'],
    })).toEqual(new Set());
  });
});
