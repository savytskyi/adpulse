import { describe, expect, it } from 'vitest';
import { buildFunnelLagAnalysis, selectBestLagResult } from './funnelLagService';
import type { FunnelDailyRow, FunnelLagResult } from './funnelImpactModels';

function createDailyRow(index: number, overrides: Partial<FunnelDailyRow> = {}): FunnelDailyRow {
  return {
    date: `2026-04-${String(index + 1).padStart(2, '0')}`,
    spend: index + 1,
    newAudience: index + 1,
    audienceLoss: 0,
    netAudienceChange: index + 1,
    paymentsCount: 0,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
    currency: 'USD',
    ...overrides,
  };
}

function getLagResult(
  results: FunnelLagResult[],
  sourceMetric: FunnelLagResult['sourceMetric'],
  targetMetric: FunnelLagResult['targetMetric'],
  lagDays: number,
) {
  const result = results.find((entry) => entry.sourceMetric === sourceMetric
    && entry.targetMetric === targetMetric
    && entry.lagDays === lagDays);

  expect(result).toBeDefined();
  return result as FunnelLagResult;
}

function createLagResult(overrides: Partial<FunnelLagResult>): FunnelLagResult {
  return {
    sourceMetric: 'spend',
    targetMetric: 'netRevenue',
    lagDays: 0,
    correlation: 0.5,
    sampleSize: 21,
    sourceNonZeroDays: 12,
    targetNonZeroDays: 12,
    confidence: 'high',
    ...overrides,
  };
}

describe('buildFunnelLagAnalysis', () => {
  it('measures lagged relationships across spend, audience, payment, and revenue signals', () => {
    const rows = Array.from({ length: 25 }, (_, index) => createDailyRow(index, {
      paymentsCount: index >= 3 ? index - 2 : 0,
      grossRevenue: index >= 3 ? (index - 2) * 10 : 0,
      netRevenue: index >= 3 ? (index - 2) * 10 : 0,
    }));

    const results = buildFunnelLagAnalysis(rows);
    const spendToRevenueAfterThreeDays = getLagResult(results, 'spend', 'netRevenue', 3);

    expect(results).toHaveLength(20);
    expect(spendToRevenueAfterThreeDays).toEqual(expect.objectContaining({
      sampleSize: 22,
      sourceNonZeroDays: 22,
      targetNonZeroDays: 22,
      confidence: 'high',
    }));
    expect(spendToRevenueAfterThreeDays.correlation).toBeCloseTo(1, 6);
  });

  it('skips invalid daily values instead of turning one bad point into a false lag signal', () => {
    const rows = [
      createDailyRow(0, { spend: 10, netRevenue: 2 }),
      createDailyRow(1, { spend: Number.NaN, netRevenue: 4 }),
      createDailyRow(2, { spend: 20, netRevenue: Number.POSITIVE_INFINITY }),
      createDailyRow(3, { spend: 30, netRevenue: 8 }),
    ];

    const result = getLagResult(buildFunnelLagAnalysis(rows), 'spend', 'netRevenue', 0);

    expect(result).toEqual(expect.objectContaining({
      sampleSize: 2,
      sourceNonZeroDays: 2,
      targetNonZeroDays: 2,
      correlation: null,
      confidence: 'low',
    }));
  });

  it('keeps flat metric series low confidence because they cannot produce a real correlation', () => {
    const rows = Array.from({ length: 21 }, (_, index) => createDailyRow(index, {
      spend: 50,
      grossRevenue: (index + 1) * 10,
      netRevenue: (index + 1) * 10,
    }));

    const result = getLagResult(buildFunnelLagAnalysis(rows), 'spend', 'netRevenue', 0);

    expect(result).toEqual(expect.objectContaining({
      sampleSize: 21,
      correlation: null,
      confidence: 'low',
    }));
  });
});

describe('selectBestLagResult', () => {
  it('does not treat a negative correlation as a useful lag insight', () => {
    const result = selectBestLagResult([
      {
        sourceMetric: 'netAudienceChange',
        targetMetric: 'paymentsCount',
        lagDays: 3,
        correlation: -0.82,
        sampleSize: 21,
        sourceNonZeroDays: 10,
        targetNonZeroDays: 11,
        confidence: 'high',
      },
      {
        sourceMetric: 'spend',
        targetMetric: 'netRevenue',
        lagDays: 7,
        correlation: 0.24,
        sampleSize: 21,
        sourceNonZeroDays: 14,
        targetNonZeroDays: 9,
        confidence: 'low',
      },
    ]);

    expect(result).toBeUndefined();
  });

  it('requires enough non-zero data points before surfacing a lag insight', () => {
    const result = selectBestLagResult([
      {
        sourceMetric: 'spend',
        targetMetric: 'netRevenue',
        lagDays: 7,
        correlation: 0.61,
        sampleSize: 21,
        sourceNonZeroDays: 3,
        targetNonZeroDays: 4,
        confidence: 'high',
      },
    ]);

    expect(result).toBeUndefined();
  });

  it('returns the strongest reliable positive lag when it meets the gating rules', () => {
    const result = selectBestLagResult([
      {
        sourceMetric: 'spend',
        targetMetric: 'netRevenue',
        lagDays: 7,
        correlation: 0.41,
        sampleSize: 14,
        sourceNonZeroDays: 10,
        targetNonZeroDays: 8,
        confidence: 'medium',
      },
      {
        sourceMetric: 'netAudienceChange',
        targetMetric: 'paymentsCount',
        lagDays: 3,
        correlation: 0.36,
        sampleSize: 14,
        sourceNonZeroDays: 9,
        targetNonZeroDays: 7,
        confidence: 'medium',
      },
    ]);

    expect(result).toMatchObject({
      sourceMetric: 'spend',
      targetMetric: 'netRevenue',
      lagDays: 7,
      correlation: 0.41,
    });
  });

  it('uses sample size and then the shorter lag when reliable correlations tie', () => {
    const result = selectBestLagResult([
      createLagResult({ lagDays: 0, sampleSize: 18, correlation: 0.5, confidence: 'medium' }),
      createLagResult({ lagDays: 7, sampleSize: 21, correlation: 0.5, confidence: 'high' }),
      createLagResult({ lagDays: 3, sampleSize: 21, correlation: 0.5, confidence: 'high' }),
    ]);

    expect(result).toMatchObject({
      lagDays: 3,
      sampleSize: 21,
      correlation: 0.5,
    });
  });
});
