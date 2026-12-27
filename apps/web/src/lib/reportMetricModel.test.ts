import { describe, expect, it } from 'vitest';
import type { AudienceGrowthMetricSummary } from './audienceGrowthMetrics';
import type { CampaignRow } from './types';
import {
  getCostOutcomeDelta,
  getCostOutcomeValue,
  getPrimaryOutcomeDelta,
  getPrimaryOutcomeValue,
  resolveReportOutcomeMetricSelection,
} from './reportMetricModel';

function createAudienceGrowthMetric(overrides: Partial<AudienceGrowthMetricSummary> = {}): AudienceGrowthMetricSummary {
  return {
    kind: 'exact',
    family: 'followers',
    resultSingular: 'follower',
    resultPlural: 'followers',
    costMetricLabel: 'cost per follower',
    sourceSummary: 'Exact metric from Profile Follow',
    explanation: 'Using exact followers reported by Profile Follow.',
    selectedEventLabels: ['Profile Follow'],
    count: 4,
    costPerResult: 5,
    ...overrides,
  };
}

describe('reportMetricModel', () => {
  it('uses exact Instagram follower metrics as the primary report outcome when available', () => {
    const selection = resolveReportOutcomeMetricSelection({
      audienceGrowthMetric: createAudienceGrowthMetric(),
    });

    expect(selection).toEqual({
      primaryMetric: 'instagramFollows',
      costMetric: 'costPerInstagramFollow',
      primaryLabel: 'Instagram follows',
      costLabel: 'Cost per Instagram follow',
      usesInstagramFollows: true,
      usesInstagramProfileVisits: false,
    });
    expect(getPrimaryOutcomeValue({ conversions: 10, instagramFollows: 4 }, selection)).toBe(4);
    expect(getCostOutcomeValue({ cpa: 12, costPerInstagramFollow: 5 }, selection)).toBe(5);
    expect(getPrimaryOutcomeDelta({ conversions: 20, instagramFollows: -25 }, selection)).toBe(-25);
    expect(getCostOutcomeDelta({ cpa: 15, costPerInstagramFollow: -10 }, selection)).toBe(-10);
  });

  it('uses synced follow rows for cost-per-follower accounts even when the breakdown summary is missing', () => {
    const rows: Array<Pick<CampaignRow, 'conversions' | 'instagramFollows' | 'cpa' | 'costPerInstagramFollow'>> = [
      {
        conversions: null,
        instagramFollows: 0,
        cpa: null,
        costPerInstagramFollow: null,
      },
    ];

    const selection = resolveReportOutcomeMetricSelection({
      interpretationInput: { funnelType: 'audienceGrowth', primaryKpi: 'costPerFollower' },
      rows,
    });

    expect(selection).toEqual(expect.objectContaining({
      primaryMetric: 'instagramFollows',
      costMetric: 'costPerInstagramFollow',
      usesInstagramFollows: true,
      usesInstagramProfileVisits: false,
    }));
  });

  it('uses profile visits as the fallback audience-growth metric when follows are unavailable', () => {
    const rows: Array<Pick<CampaignRow, 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit'>> = [
      {
        conversions: 0,
        instagramFollows: null,
        instagramProfileVisits: 14,
        cpa: null,
        costPerInstagramFollow: null,
        costPerInstagramProfileVisit: 2,
      },
    ];

    const selection = resolveReportOutcomeMetricSelection({
      interpretationInput: { funnelType: 'audienceGrowth', primaryKpi: 'audienceGrowth' },
      rows,
    });

    expect(selection).toEqual(expect.objectContaining({
      primaryMetric: 'instagramProfileVisits',
      costMetric: 'costPerInstagramProfileVisit',
      usesInstagramFollows: false,
      usesInstagramProfileVisits: true,
    }));
    expect(getPrimaryOutcomeValue(rows[0], selection)).toBe(14);
    expect(getCostOutcomeValue(rows[0], selection)).toBe(2);
  });

  it('keeps proxy engagement metrics on the conversion model instead of treating them as exact follows', () => {
    const selection = resolveReportOutcomeMetricSelection({
      audienceGrowthMetric: createAudienceGrowthMetric({
        kind: 'proxy',
        family: 'engagedUsers',
        resultSingular: 'engaged user',
        resultPlural: 'engaged users',
        costMetricLabel: 'cost per engaged user (proxy)',
        sourceSummary: 'Proxy metric from Page Engagement',
        explanation: 'Using Page Engagement as the closest engagement proxy.',
        selectedEventLabels: ['Page Engagement'],
      }),
      interpretationInput: { funnelType: 'audienceGrowth', primaryKpi: 'engagement' },
      rows: [{ instagramFollows: 8, costPerInstagramFollow: 3 }],
    });

    expect(selection).toEqual(expect.objectContaining({
      primaryMetric: 'conversions',
      costMetric: 'cpa',
      usesInstagramFollows: false,
      usesInstagramProfileVisits: false,
    }));
    expect(getPrimaryOutcomeValue({ conversions: null, instagramFollows: 8 }, selection)).toBeNull();
    expect(getCostOutcomeValue({ cpa: null, costPerInstagramFollow: 3 }, selection)).toBeNull();
  });
});
