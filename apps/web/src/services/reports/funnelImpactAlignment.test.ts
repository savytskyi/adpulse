import { describe, expect, it } from 'vitest';
import type { CoreFunnelDashboardResponse, PaymentCoverage } from '../../lib/types';
import { alignBusinessMetricDeltasWithCoreFunnel, alignFunnelImpactResponseWithCoreFunnel } from './funnelImpactAlignment';
import type { FunnelDailyRow, FunnelImpactResponse, FunnelImpactTotals } from './funnelImpactModels';

function buildTotals(overrides: Partial<FunnelImpactTotals> = {}): FunnelImpactTotals {
  return {
    spend: 0,
    newAudience: 0,
    audienceLoss: 0,
    netAudienceChange: 0,
    paymentsCount: 0,
    uniquePayers: 0,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
    cashToSpend: null,
    costPerAudienceMember: null,
    costPerPayer: null,
    ...overrides,
  };
}

function buildDailyRow(date: string, overrides: Partial<FunnelDailyRow> = {}): FunnelDailyRow {
  return {
    date,
    spend: 0,
    newAudience: 0,
    audienceLoss: 0,
    netAudienceChange: 0,
    paymentsCount: 0,
    uniquePayers: 0,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
    currency: 'EUR',
    ...overrides,
  };
}

describe('funnelImpactAlignment', () => {
  it('aligns spend and preserves ledger cash and audience movement rows', () => {
    const response: FunnelImpactResponse = {
      dateRange: { start: '2026-04-01', end: '2026-04-02' },
      totals: buildTotals({ spend: 999, netRevenue: 999, newAudience: 5, audienceLoss: 1, netAudienceChange: 4 }),
      comparison: {
        dateRange: { start: '2026-03-30', end: '2026-03-31' },
        totals: buildTotals({ spend: 111, netRevenue: 111, newAudience: 7, audienceLoss: 2, netAudienceChange: 5 }),
      },
      daily: [
        buildDailyRow('2026-04-01', { spend: 1, netRevenue: 1, newAudience: 31, audienceLoss: 0, netAudienceChange: 31 }),
        buildDailyRow('2026-04-02', { spend: 2, netRevenue: 2, newAudience: 1, audienceLoss: 10, netAudienceChange: -9 }),
      ],
      trendDaily: [
        buildDailyRow('2026-03-30', { spend: 3, netRevenue: 3, netAudienceChange: 3 }),
        buildDailyRow('2026-03-31', { spend: 4, netRevenue: 4, netAudienceChange: 4 }),
        buildDailyRow('2026-04-01', { spend: 1, netRevenue: 1, netAudienceChange: 1 }),
        buildDailyRow('2026-04-02', { spend: 2, netRevenue: 2, netAudienceChange: 2 }),
      ],
      lagAnalysis: [],
      dataQuality: { hasSpend: true, hasAudience: true, hasPayments: true, overlappingDays: 2, confidence: 'low', attributionConfidence: 'directional', notes: [] },
    };
    const coreFunnelResponse: CoreFunnelDashboardResponse = {
      currency: 'EUR',
      dateRange: { start: '2026-04-01', end: '2026-04-02' },
      comparisonRange: { start: '2026-03-30', end: '2026-03-31' },
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 30, previousValue: 20, changePercent: 50, hasData: true, breakdown: [] },
        { key: 'audience', label: 'Audience', type: 'count', value: 6, previousValue: 4, changePercent: 50, hasData: true, breakdown: [] },
        { key: 'payments', label: 'Payments', type: 'money', value: 90, previousValue: 40, changePercent: 125, hasData: true, breakdown: [] },
      ],
      comparisonTimeseries: [
        { date: '2026-03-30', spend: 5, intentSignals: 0, audience: 2, payments: 10 },
        { date: '2026-03-31', spend: 15, intentSignals: 0, audience: 2, payments: 30 },
      ],
      timeseries: [
        { date: '2026-04-01', spend: 10, intentSignals: 0, audience: 3, payments: 30 },
        { date: '2026-04-02', spend: 20, intentSignals: 0, audience: 3, payments: 60 },
      ],
      ratios: { cashToSpend: 3 },
      comparisonRatios: { cashToSpend: 2 },
      insights: [],
    };

    const aligned = alignFunnelImpactResponseWithCoreFunnel(response, coreFunnelResponse);

    expect(aligned?.totals).toEqual(expect.objectContaining({
      spend: 30,
      netRevenue: 999,
      newAudience: 5,
      audienceLoss: 1,
      netAudienceChange: 4,
      cashToSpend: 3,
    }));
    expect(aligned?.comparison?.totals).toEqual(expect.objectContaining({
      spend: 20,
      netRevenue: 111,
      newAudience: 7,
      audienceLoss: 2,
      netAudienceChange: 5,
      cashToSpend: 2,
    }));
    expect(aligned?.daily.map((row) => row.spend)).toEqual([10, 20]);
    expect(aligned?.daily.map((row) => row.netRevenue)).toEqual([1, 2]);
    expect(aligned?.daily.map((row) => row.newAudience)).toEqual([31, 1]);
    expect(aligned?.daily.map((row) => row.audienceLoss)).toEqual([0, 10]);
    expect(aligned?.daily.map((row) => row.netAudienceChange)).toEqual([31, -9]);
    expect(aligned?.trendDaily?.map((row) => row.spend)).toEqual([5, 15, 10, 20]);
    expect(aligned?.trendDaily?.map((row) => row.netRevenue)).toEqual([3, 4, 1, 2]);
    expect(aligned?.trendDaily?.map((row) => row.netAudienceChange)).toEqual([3, 4, 1, 2]);
  });

  it('keeps cash comparisons apart from attributed revenue and attributed ROAS', () => {
    const coreFunnelResponse: CoreFunnelDashboardResponse = {
      currency: 'EUR',
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      comparisonRange: { start: '2026-03-31', end: '2026-03-31' },
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 10, previousValue: 10, changePercent: 0, hasData: true, breakdown: [] },
        { key: 'payments', label: 'Payments', type: 'money', value: 80, previousValue: 40, changePercent: 100, hasData: true, breakdown: [] },
      ],
      timeseries: [],
      ratios: { cashToSpend: 8 },
      comparisonRatios: { cashToSpend: 4 },
      insights: [],
    };

    expect(alignBusinessMetricDeltasWithCoreFunnel({ revenue: 20, roas: 20 }, coreFunnelResponse)).toEqual({
      revenue: 20, roas: 20, spend: 0, netCash: 100, cashToSpend: 100,
    });
    // An ad filter makes the ratio unavailable. It must not be recomputed from the stages.
    expect(alignBusinessMetricDeltasWithCoreFunnel({}, { ...coreFunnelResponse, ratios: { cashToSpend: null } })).toEqual({ spend: 0, netCash: 100 });
  });

  it('keeps partially measured comparisons out of cash-to-spend and cost per payer', () => {
    const complete: PaymentCoverage = {
      state: 'complete', data: 'available', configuredCount: 2, connectedCount: 2,
      measuredMovements: 10, excludedMovements: 0, uncoveredProviders: [],
    };
    const partial: PaymentCoverage = { ...complete, state: 'partial', data: 'partial', measuredMovements: 2, uncoveredProviders: ['shopify'] };
    const response: FunnelImpactResponse = {
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      totals: buildTotals({ spend: 60, netRevenue: 120, paymentsCount: 10, cashAvailability: complete }),
      comparison: {
        dateRange: { start: '2026-03-31', end: '2026-03-31' },
        totals: buildTotals({ spend: 40, netRevenue: 20, paymentsCount: 2, cashAvailability: partial }),
      },
      daily: [],
      lagAnalysis: [],
      dataQuality: { hasSpend: true, hasAudience: true, hasPayments: true, overlappingDays: 1, confidence: 'low', attributionConfidence: 'directional', notes: [] },
    };
    const core: CoreFunnelDashboardResponse = {
      currency: 'EUR',
      dateRange: response.dateRange,
      comparisonRange: response.comparison!.dateRange,
      cashAvailability: { current: complete, comparison: partial },
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 60, previousValue: 40, changePercent: 50, hasData: true, breakdown: [] },
        { key: 'payments', label: 'Payments', type: 'money', value: 120, previousValue: 20, changePercent: null, hasData: true, breakdown: [] },
      ],
      timeseries: [],
      ratios: { cashToSpend: 2 },
      insights: [],
    };
    const aligned = alignFunnelImpactResponseWithCoreFunnel(response, core);

    expect(aligned?.totals).toMatchObject({ cashToSpend: 2, costPerPayer: null });
    expect(aligned?.comparison?.totals).toMatchObject({ netRevenue: 20, cashToSpend: null, costPerPayer: null, cashAvailability: partial });
    expect(alignBusinessMetricDeltasWithCoreFunnel(undefined, core).cashToSpend).toBeUndefined();
  });

  it('accepts a disabled comparison without inventing previous values', () => {
    const response: FunnelImpactResponse = {
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      totals: buildTotals({ spend: 1, netRevenue: 1 }),
      daily: [buildDailyRow('2026-04-01', { spend: 1, netRevenue: 1 })],
      lagAnalysis: [],
      dataQuality: { hasSpend: true, hasAudience: false, hasPayments: true, overlappingDays: 1, confidence: 'low', attributionConfidence: 'unknown', notes: [] },
    };
    const coreFunnelResponse: CoreFunnelDashboardResponse = {
      currency: 'EUR',
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      comparisonRange: null,
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 10, previousValue: null, changePercent: null, hasData: true, breakdown: [] },
        { key: 'payments', label: 'Payments', type: 'money', value: 80, previousValue: null, changePercent: null, hasData: true, breakdown: [] },
      ],
      comparisonTimeseries: [],
      timeseries: [{ date: '2026-04-01', spend: 10, intentSignals: 0, audience: 0, payments: 80 }],
      ratios: { cashToSpend: 8 },
      insights: [],
    };

    const aligned = alignFunnelImpactResponseWithCoreFunnel(response, coreFunnelResponse);
    expect(aligned?.totals).toEqual(expect.objectContaining({ spend: 10, netRevenue: 1, cashToSpend: 8 }));
    expect(aligned?.daily[0]).toEqual(expect.objectContaining({ spend: 10, netRevenue: 1 }));
    expect(aligned?.comparison).toBeUndefined();
    expect(alignBusinessMetricDeltasWithCoreFunnel({}, coreFunnelResponse)).toEqual({ spend: undefined, netCash: undefined, cashToSpend: undefined });
  });

  it.each([
    ['unavailable', null, null],
    ['partial', 30, true],
  ] as const)('uses no %s ad spend in a ratio and does not fill it from another source', (status, value, isPartial) => {
    const response: FunnelImpactResponse = {
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      totals: buildTotals({ spend: 999, netRevenue: 90, newAudience: 5, paymentsCount: 3, costPerAudienceMember: 200, costPerPayer: 333, cashToSpend: 0.1 }),
      daily: [buildDailyRow('2026-04-01', { spend: 999, netRevenue: 90 })],
      lagAnalysis: [],
      dataQuality: { hasSpend: true, hasAudience: true, hasPayments: true, overlappingDays: 1, confidence: 'low', attributionConfidence: 'directional', notes: [] },
    };
    const core: CoreFunnelDashboardResponse = {
      currency: 'EUR',
      dateRange: { start: '2026-04-01', end: '2026-04-01' },
      comparisonRange: null,
      stages: [{ key: 'spend', label: 'Ad Spend', type: 'money', value, status, previousValue: null, changePercent: null, hasData: value !== null, breakdown: [] }],
      timeseries: [{ date: '2026-04-01', spend: value, intentSignals: null, audience: 0, payments: 90 }],
      adData: { current: status, comparison: null },
      ratios: { cashToSpend: null },
      insights: [],
    };

    const aligned = alignFunnelImpactResponseWithCoreFunnel(response, core)!;
    expect(aligned.totals).toMatchObject({ spend: value, netRevenue: 90, cashToSpend: null, costPerAudienceMember: null, costPerPayer: null });
    expect(Boolean(aligned.totals.isSpendPartial)).toBe(Boolean(isPartial));
    expect(aligned.daily[0].spend).toBe(value);
    expect(aligned.dataQuality.notes).toHaveLength(1);
  });
});
