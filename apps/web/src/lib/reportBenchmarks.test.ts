import { describe, expect, it } from 'vitest';
import {
  buildReportBenchmarks,
  getCampaignEfficiencySignals,
  hasMixedEfficiencySpread,
  isZeroConversionRisk,
} from './reportBenchmarks';
import type { CampaignRow } from './types';

function createRow(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    platform: 'google',
    accountId: '1',
    accountName: 'Main account',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    status: 'ACTIVE',
    spend: 25,
    impressions: 1000,
    clicks: 50,
    ctr: 5,
    cpc: 0.5,
    cpm: 25,
    conversions: 3,
    cpa: 8.33,
    revenue: 80,
    roas: 3.2,
    deltas: {},
    ...overrides,
  };
}

describe('reportBenchmarks', () => {
  it('builds material-spend thresholds from the visible rows instead of fixed currency values', () => {
    const benchmarks = buildReportBenchmarks([
      createRow({ spend: 14, conversions: 0, roas: 0, revenue: 0, cpa: null }),
      createRow({ spend: 10, conversions: 2, roas: 2.4, revenue: 24, cpa: 5 }),
      createRow({ spend: 8, conversions: 1, roas: 1.5, revenue: 12, cpa: 8 }),
    ]);

    expect(benchmarks.materialSpend).toBeGreaterThan(7);
    expect(benchmarks.materialSpend).toBeLessThan(11);
  });

  it('uses unrounded spend and cost benchmarks to classify small campaigns', () => {
    const benchmarks = buildReportBenchmarks([
      createRow({ spend: 0.003, conversions: 1, cpa: 0.003 }),
      createRow({ spend: 0.009, conversions: 1, cpa: 0.009 }),
    ]);

    expect(benchmarks).toMatchObject({ averageSpend: 0.006, medianCpa: 0.006 });
    expect(benchmarks.materialSpend).toBeGreaterThan(0);
  });

  it('compares efficiency to the visible benchmark set', () => {
    const rows = [
      createRow({ campaignId: 'strong', campaignName: 'Strong', spend: 70, conversions: 8, cpa: 6, revenue: 280, roas: 4 }),
      createRow({ campaignId: 'mid', campaignName: 'Mid', spend: 60, conversions: 4, cpa: 15, revenue: 126, roas: 2.1 }),
      createRow({ campaignId: 'weak', campaignName: 'Weak', spend: 55, conversions: 2, cpa: 30, revenue: 49.5, roas: 0.9 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignEfficiencySignals(rows[0], benchmarks)).toMatchObject({ strongEfficiency: true, weakEfficiency: false });
    expect(getCampaignEfficiencySignals(rows[2], benchmarks)).toMatchObject({ strongEfficiency: false, weakEfficiency: true });
  });

  it('uses the same benchmark set for zero-conversion risk and mixed-efficiency spread checks', () => {
    const rows = [
      createRow({ campaignId: 'waste', campaignName: 'Waste', spend: 90, conversions: 0, clicks: 60, cpa: null, roas: 0, revenue: 0 }),
      createRow({ campaignId: 'scale', campaignName: 'Scale', spend: 70, conversions: 8, cpa: 6, revenue: 280, roas: 4 }),
      createRow({ campaignId: 'risk', campaignName: 'Risk', spend: 55, conversions: 2, cpa: 30, revenue: 49.5, roas: 0.9 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(isZeroConversionRisk(rows[0], benchmarks)).toBe(true);
    expect(hasMixedEfficiencySpread(rows[1], rows[2])).toBe(true);
  });

  it('does not treat unavailable conversion data as a zero-conversion risk', () => {
    const rows = [
      createRow({ campaignId: 'traffic-only', campaignName: 'Traffic Only', spend: 90, conversions: null, cpa: null, revenue: null, roas: null }),
      createRow({ campaignId: 'scale', campaignName: 'Scale', spend: 70, conversions: 8, cpa: 6, revenue: 280, roas: 4 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(isZeroConversionRisk(rows[0], benchmarks)).toBe(false);
  });
});
