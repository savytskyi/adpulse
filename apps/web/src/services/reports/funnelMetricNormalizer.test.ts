import { describe, expect, it } from 'vitest';
import type { AudienceGrowthVsSpendResponse, PaymentsReportResponse } from '../../lib/types';
import { buildFunnelDailyRows, countOverlappingFunnelDays, safeDivide } from './funnelMetricNormalizer';

function createSignalsResponse(overrides: Partial<AudienceGrowthVsSpendResponse> = {}): AudienceGrowthVsSpendResponse {
  return {
    dateFrom: '2026-04-01',
    dateTo: '2026-04-03',
    audienceMetric: 'growth',
    currency: 'USD',
    series: [],
    sources: {
      spend: [],
      audience: [],
      selectedAudience: [],
      payments: [],
    },
    ...overrides,
  };
}

function createPaymentsResponse(overrides: Partial<PaymentsReportResponse> = {}): PaymentsReportResponse {
  return {
    startDate: '2026-04-01',
    endDate: '2026-04-03',
    currency: 'GBP',
    summary: {
      grossReceived: 0,
      refunds: 0,
      netReceived: 0,
      paymentCount: 0,
      refundCount: 0,
    },
    points: [],
    providerBreakdown: [],
    sourceBreakdown: [],
    insights: [],
    comparison: null,
    ...overrides,
  };
}

describe('funnelMetricNormalizer', () => {
  it('normalizes spend, audience movement, and payments onto the requested date range', () => {
    const rows = buildFunnelDailyRows({
      startDate: '2026-04-01',
      endDate: '2026-04-03',
      fallbackCurrency: 'EUR',
      signalsResponse: createSignalsResponse({
        currency: 'GBP',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            provider: 'google',
            data: [
              { date: '2026-04-01', value: 100 },
              { date: '2026-04-02', value: null },
              { date: '2026-04-04', value: 999 },
            ],
          },
          {
            key: 'audience_total',
            label: 'Audience',
            type: 'audience_growth',
            sourceId: 'ig-1',
            data: [
              { date: '2026-04-01', value: 5, audienceGrowth: 5, audienceSize: 105 },
              { date: '2026-04-02', value: -3, newAudience: 2, audienceGrowth: -3 },
              { date: '2026-04-04', value: 50, newAudience: 50, audienceGrowth: 50 },
            ],
          },
        ],
      }),
      paymentsResponse: createPaymentsResponse({
        points: [
          { date: '2026-04-01', grossReceived: 80, refunds: 5, netReceived: 75, paymentCount: 3, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 1 },
          { date: '2026-04-04', grossReceived: 999, refunds: 0, netReceived: 999, paymentCount: 9, uniquePayerCount: 9, unidentifiedPaymentCount: 0, refundCount: 0 },
        ],
      }),
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(expect.objectContaining({
      date: '2026-04-01',
      currency: 'GBP',
      spend: 100,
      spendByProvider: { google: 100 },
      newAudience: 5,
      audienceLoss: 0,
      netAudienceChange: 5,
      audienceTotal: 105,
      paymentsCount: 3,
      uniquePayers: 2,
      grossRevenue: 80,
      refunds: 5,
      netRevenue: 75,
    }));
    expect(rows[1]).toEqual(expect.objectContaining({
      date: '2026-04-02',
      spend: null,
      newAudience: 2,
      audienceLoss: 5,
      netAudienceChange: -3,
      paymentsCount: 0,
    }));
    expect(rows[1]).not.toHaveProperty('spendByProvider');
    expect(rows[2]).toEqual(expect.objectContaining({
      date: '2026-04-03',
      spend: null,
      newAudience: 0,
      audienceLoss: 0,
      netAudienceChange: 0,
      paymentsCount: 0,
    }));
  });

  it('treats total audience values as audience size instead of acquisition growth', () => {
    const rows = buildFunnelDailyRows({
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      signalsResponse: createSignalsResponse({
        audienceMetric: 'total',
        series: [
          {
            key: 'audience_total',
            label: 'Audience size',
            type: 'audience_growth',
            sourceName: '@brand',
            data: [{ date: '2026-04-01', value: 120 }],
          },
        ],
      }),
      paymentsResponse: null,
      fallbackCurrency: 'CAD',
    });

    expect(rows).toEqual([
      expect.objectContaining({
        currency: 'USD',
        audienceTotal: 120,
        newAudience: 0,
        audienceLoss: 0,
        netAudienceChange: 0,
      }),
    ]);
  });

  it('counts only dates where spend, payments, and real audience data overlap', () => {
    const overlappingDays = countOverlappingFunnelDays({
      signalsResponse: createSignalsResponse({
        series: [
          {
            key: 'google_spend',
            label: 'Google spend',
            type: 'spend',
            data: [
              { date: '2026-04-01', value: 50 },
              { date: '2026-04-02', value: 60 },
              { date: '2026-04-03', value: 70 },
            ],
          },
          {
            key: 'audience_total',
            label: 'Audience',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
              { date: '2026-04-02', value: null, audienceGrowth: 4 },
              { date: '2026-04-03', value: 7, audienceGrowth: null },
            ],
          },
        ],
      }),
      paymentsResponse: createPaymentsResponse({
        points: [
          { date: '2026-04-01', grossReceived: 20, refunds: 0, netReceived: 20, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-02', grossReceived: 30, refunds: 0, netReceived: 30, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-03', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, refundCount: 0 },
        ],
      }),
    });

    expect(overlappingDays).toBe(1);
  });

  it('returns no rows for invalid or reversed date ranges', () => {
    expect(buildFunnelDailyRows({
      startDate: '2026-04-03',
      endDate: '2026-04-01',
      signalsResponse: null,
      paymentsResponse: null,
    })).toEqual([]);
    expect(buildFunnelDailyRows({
      startDate: 'not-a-date',
      endDate: '2026-04-01',
      signalsResponse: null,
      paymentsResponse: null,
    })).toEqual([]);
  });

  it('does not manufacture ratios for missing or zero denominators', () => {
    expect(safeDivide(10, 2)).toBe(5);
    expect(safeDivide(10, 0)).toBeNull();
    expect(safeDivide(10, null)).toBeNull();
    expect(safeDivide(10, undefined)).toBeNull();
  });
});
