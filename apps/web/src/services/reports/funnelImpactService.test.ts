import { describe, expect, it } from 'vitest';
import type { AudienceSourceMetadata } from '../../lib/types';
import { buildAudienceCalculationMetrics } from './funnelAudienceCalculation';
import { buildFunnelImpactResponse } from './funnelImpactService';

function createAudienceSource(overrides: Partial<AudienceSourceMetadata> = {}): AudienceSourceMetadata {
  return {
    selectionId: 'audience-1',
    provider: 'instagram',
    providerLabel: 'Instagram',
    sourceId: 'ig-1',
    sourceName: '@brand',
    isSelected: true,
    status: 'CONNECTED',
    lastSyncedAt: '2026-04-24T08:00:00.000Z',
    metadata: null,
    ...overrides,
  };
}

describe('buildFunnelImpactResponse', () => {
  it('does not combine spend and cash in different reporting currencies', () => {
    const date = '2026-04-01';
    const response = buildFunnelImpactResponse({
      startDate: date,
      endDate: date,
      signalsResponse: {
        dateFrom: date, dateTo: date, currency: 'USD', audienceMetric: 'growth', spendStatus: 'complete',
        sources: { spend: [], audience: [createAudienceSource()], payments: [] },
        series: [
          { key: 'spend_total', label: 'Ad spend', type: 'spend', data: [{ date, value: 100 }] },
          { key: 'audience_total', label: 'New audience', type: 'audience_growth',
            data: [{ date, value: 10, newAudience: 10, audienceLoss: 9, audienceGrowth: 1, movementStatus: 'exact' }] },
        ],
      },
      paymentsResponse: {
        startDate: date, endDate: date, currency: 'EUR',
        summary: { grossReceived: 20, refunds: 100, netReceived: -80, paymentCount: 1, refundCount: 1 },
        points: [], providerBreakdown: [], sourceBreakdown: [], insights: [], comparison: null,
      },
    });

    expect(response.currency).toBe('EUR');
    expect(response.totals).toMatchObject({
      spend: null, netRevenue: -80, paymentsCount: 1, newAudience: 10, audienceLoss: 9,
      cashToSpend: null, costPerAudienceMember: null, costPerPayer: null,
    });
    expect(response.daily[0].spend).toBeNull();
    expect(response.dataQuality.notes.join(' ')).toContain('different reporting currencies');
  });

  it('builds directional totals without overstating lag insights', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      fallbackCurrency: 'EUR',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-14',
        audienceMetric: 'growth',
        currency: 'EUR',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: Array.from({ length: 14 }, (_, index) => ({
              date: `2026-04-${String(index + 1).padStart(2, '0')}`,
              value: index % 2 === 0 ? 120 : 20,
            })),
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: 5, audienceGrowth: 5, audienceSize: 100 },
              { date: '2026-04-02', value: 0, audienceGrowth: 0, audienceSize: 100 },
              { date: '2026-04-03', value: 11, audienceGrowth: 11, audienceSize: 111 },
              { date: '2026-04-04', value: 1, audienceGrowth: 1, audienceSize: 112 },
              { date: '2026-04-05', value: 8, audienceGrowth: 8, audienceSize: 120 },
              { date: '2026-04-06', value: 0, audienceGrowth: 0, audienceSize: 120 },
              { date: '2026-04-07', value: 15, audienceGrowth: 15, audienceSize: 135 },
              { date: '2026-04-08', value: 2, audienceGrowth: 2, audienceSize: 137 },
              { date: '2026-04-09', value: 6, audienceGrowth: 6, audienceSize: 143 },
              { date: '2026-04-10', value: 3, audienceGrowth: 3, audienceSize: 146 },
              { date: '2026-04-11', value: 14, audienceGrowth: 14, audienceSize: 160 },
              { date: '2026-04-12', value: 1, audienceGrowth: 1, audienceSize: 161 },
              { date: '2026-04-13', value: 4, audienceGrowth: 4, audienceSize: 165 },
              { date: '2026-04-14', value: 0, audienceGrowth: 0, audienceSize: 165 },
            ],
          },
        ],
        sources: {
          spend: [],
          audience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-14T08:00:00.000Z',
              metadata: null,
            },
          ],
          selectedAudience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-14T08:00:00.000Z',
              metadata: null,
            },
          ],
          payments: [],
        },
      },
      paymentsResponse: {
        startDate: '2026-04-01',
        endDate: '2026-04-14',
        currency: 'EUR',
        summary: {
          grossReceived: 1140,
          refunds: 40,
          netReceived: 1100,
          paymentCount: 67,
          uniquePayerCount: 22, unidentifiedPaymentCount: 0,
          refundCount: 1,
        },
        points: [
          { date: '2026-04-01', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-02', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-03', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-04', grossReceived: 50, refunds: 0, netReceived: 50, paymentCount: 5, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-05', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-06', grossReceived: 110, refunds: 0, netReceived: 110, paymentCount: 11, uniquePayerCount: 4, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-07', grossReceived: 10, refunds: 0, netReceived: 10, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-08', grossReceived: 80, refunds: 0, netReceived: 80, paymentCount: 8, uniquePayerCount: 3, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-09', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-10', grossReceived: 150, refunds: 0, netReceived: 150, paymentCount: 15, uniquePayerCount: 5, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-11', grossReceived: 20, refunds: 0, netReceived: 20, paymentCount: 2, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-12', grossReceived: 60, refunds: 0, netReceived: 60, paymentCount: 6, uniquePayerCount: 2, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-13', grossReceived: 30, refunds: 0, netReceived: 30, paymentCount: 3, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-14', grossReceived: 140, refunds: 40, netReceived: 100, paymentCount: 14, uniquePayerCount: 4, unidentifiedPaymentCount: 0, refundCount: 1 },
        ],
        providerBreakdown: [],
        sourceBreakdown: [],
        insights: [],
        comparison: null,
      },
    });

    expect(response.totals.spend).toBe(980);
    expect(response.totals.newAudience).toBe(70);
    expect(response.totals.audienceLoss).toBe(0);
    expect(response.totals.netAudienceChange).toBe(70);
    expect(response.totals.cashToSpend).toBeCloseTo(1.12, 2);
    expect(response.totals.costPerAudienceMember).toBe(14);
    expect(response.totals.costPerPayer).toBeCloseTo(44.55, 2);
    expect(response.bestLag).toBeUndefined();
  });

  it('adds clear data quality notes when a layer is missing', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      fallbackCurrency: 'USD',
      signalsResponse: null,
      paymentsResponse: {
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        currency: 'USD',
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
      },
    });

    expect(response.dataQuality.notes).toContain('Audience data is not available for this period. Connect Audience or wait for daily syncs.');
    expect(response.dataQuality.notes).toContain('Ad spend could not be read for this period, so spend and spend ratios are not available.');
    expect(response.dataQuality.notes).toContain('No payments were recorded in this period.');
    expect(response.totals.costPerAudienceMember).toBeNull();
    expect(response.totals.costPerPayer).toBeNull();
  });

  it('preserves backend payback signal for the audience report card', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-02',
      fallbackCurrency: 'EUR',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-02',
        audienceMetric: 'growth',
        currency: 'EUR',
        paybackSignal: {
          paybackStatus: 'visible_after_growth',
          explanation: 'Audience growth was followed by stronger payment activity 7 days later.',
          confidence: 'directional',
          directionalOnly: true,
          metrics: {
            totalSpend: 100,
            newAudience: 10,
            audienceLoss: 0,
            netAudienceChange: 10,
            paymentsCount: 0,
            netRevenue: 0,
            costPerProfileVisit: null,
            costPerNewAudienceMember: 10,
            audienceChurnRate: 0,
            directionalRevenuePerAudienceMember: null,
            paybackRatio: null,
            delayedPaymentSignal: null,
          },
          missingData: [],
          supportingSignals: ['Cost per new audience member: €10.'],
          caveats: ['Payback signal is directional because campaign-level attribution is weak.'],
        },
        series: [
          { key: 'spend_total', label: 'Ad spend', type: 'spend', data: [{ date: '2026-04-01', value: 100 }, { date: '2026-04-02', value: 0 }] },
          { key: 'audience_total', label: 'New audience', type: 'audience_growth', data: [{ date: '2026-04-01', value: 10, newAudience: 10, audienceLoss: 0, audienceGrowth: 10 }, { date: '2026-04-02', value: 0, newAudience: 0, audienceLoss: 0, audienceGrowth: 0 }] },
        ],
        sources: {
          spend: [],
          audience: [createAudienceSource()],
          selectedAudience: [createAudienceSource()],
          payments: [],
        },
      },
      paymentsResponse: null,
    });

    expect(response.paybackSignal).toEqual(expect.objectContaining({
      paybackStatus: 'visible_after_growth',
      confidence: 'directional',
    }));
    expect(buildAudienceCalculationMetrics(response.totals, 'new_audience')).toMatchObject({
      costPerAudienceMember: 10,
      paymentsPer100Audience: null,
      revenuePer100Audience: null,
    });
  });

  it('treats selected audience sources with null-only history as unavailable audience data', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-03',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-03',
        audienceMetric: 'growth',
        currency: 'USD',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: [
              { date: '2026-04-01', value: 20 },
              { date: '2026-04-02', value: 0 },
              { date: '2026-04-03', value: 10 },
            ],
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
              { date: '2026-04-02', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
              { date: '2026-04-03', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
            ],
          },
        ],
        sources: {
          spend: [],
          audience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-03T08:00:00.000Z',
              metadata: null,
            },
          ],
          selectedAudience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-03T08:00:00.000Z',
              metadata: null,
            },
          ],
          payments: [],
        },
      },
      paymentsResponse: null,
    });

    expect(response.dataQuality.hasAudience).toBe(false);
    expect(response.dataQuality.notes).toContain('Audience data is not available for this period. Connect Audience or wait for daily syncs.');
    expect(response.totals.newAudience).toBe(0);
    expect(response.totals.costPerAudienceMember).toBeNull();
  });

  it('counts only dates with actual audience data when measuring overlap confidence', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-10',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-10',
        audienceMetric: 'growth',
        currency: 'USD',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: Array.from({ length: 10 }, (_, index) => ({
              date: `2026-04-${String(index + 1).padStart(2, '0')}`,
              value: index === 0 ? 50 : 0,
            })),
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: Array.from({ length: 10 }, (_, index) => ({
              date: `2026-04-${String(index + 1).padStart(2, '0')}`,
              value: index === 1 ? 10 : null,
              newAudience: index === 1 ? 10 : null,
              audienceLoss: index === 1 ? 0 : null,
              audienceGrowth: index === 1 ? 10 : null,
              audienceSize: index === 1 ? 100 : null,
            })),
          },
        ],
        sources: {
          spend: [],
          audience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-02T08:00:00.000Z',
              metadata: null,
            },
          ],
          selectedAudience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-02T08:00:00.000Z',
              metadata: null,
            },
          ],
          payments: [],
        },
      },
      paymentsResponse: {
        startDate: '2026-04-01',
        endDate: '2026-04-10',
        currency: 'USD',
        summary: {
          grossReceived: 100,
          refunds: 0,
          netReceived: 100,
          paymentCount: 1,
          uniquePayerCount: 1, unidentifiedPaymentCount: 0,
          refundCount: 0,
        },
        points: Array.from({ length: 10 }, (_, index) => ({
          date: `2026-04-${String(index + 1).padStart(2, '0')}`,
          grossReceived: index === 2 ? 100 : 0,
          refunds: 0,
          netReceived: index === 2 ? 100 : 0,
          paymentCount: index === 2 ? 1 : 0,
          uniquePayerCount: index === 2 ? 1 : 0,
          refundCount: 0,
        })),
        providerBreakdown: [],
        sourceBreakdown: [],
        insights: [],
        comparison: null,
      },
    });

    expect(response.dataQuality.overlappingDays).toBe(1);
    expect(response.dataQuality.confidence).toBe('low');
    expect(response.dataQuality.notes).toContain('Audience movement coverage is incomplete. Period movement totals and ratios are unavailable.');
  });

  it('uses new audience for acquisition ratios even when net audience change is negative', () => {
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-03',
      fallbackCurrency: 'EUR',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-03',
        audienceMetric: 'growth',
        currency: 'EUR',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: [
              { date: '2026-04-01', value: 30 },
              { date: '2026-04-02', value: 20 },
              { date: '2026-04-03', value: 10 },
            ],
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: 10, newAudience: 10, audienceLoss: 6, audienceGrowth: 4, audienceSize: 104 },
              { date: '2026-04-02', value: 2, newAudience: 2, audienceLoss: 8, audienceGrowth: -6, audienceSize: 98 },
              { date: '2026-04-03', value: 1, newAudience: 1, audienceLoss: 0, audienceGrowth: 1, audienceSize: 99 },
            ],
          },
        ],
        sources: {
          spend: [],
          audience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-03T08:00:00.000Z',
              metadata: null,
            },
          ],
          selectedAudience: [
            {
              selectionId: 'audience-1',
              provider: 'instagram',
              providerLabel: 'Instagram',
              sourceId: 'ig-1',
              sourceName: '@brand',
              isSelected: true,
              status: 'CONNECTED',
              lastSyncedAt: '2026-04-03T08:00:00.000Z',
              metadata: null,
            },
          ],
          payments: [],
        },
      },
      paymentsResponse: null,
    });

    expect(response.totals.netAudienceChange).toBe(-1);
    expect(response.totals.newAudience).toBe(13);
    expect(response.totals.audienceLoss).toBe(14);
    expect(response.totals.costPerAudienceMember).toBeCloseTo(4.62, 2);
    expect(response.dataQuality.notes).not.toContain('No new audience was recorded in this period, so acquisition ratios are hidden.');
  });

  it('uses source-level new audience when aggregate audience series only carries net growth', () => {
    const audienceSource = createAudienceSource();
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-02',
      fallbackCurrency: 'EUR',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-02',
        audienceMetric: 'growth',
        currency: 'EUR',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: [
              { date: '2026-04-01', value: 100 },
              { date: '2026-04-02', value: 100 },
            ],
          },
          {
            key: 'audience_total',
            label: 'Audience growth',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: 4, audienceSize: 104 },
              { date: '2026-04-02', value: -3, audienceSize: 101 },
            ],
          },
          {
            key: 'audience:instagram:ig-1',
            label: 'Instagram · @brand',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: 4, newAudience: 10, audienceLoss: 6, audienceGrowth: 4, audienceSize: 104 },
              { date: '2026-04-02', value: -3, newAudience: 2, audienceLoss: 5, audienceGrowth: -3, audienceSize: 101 },
            ],
          },
        ],
        sources: {
          spend: [],
          audience: [audienceSource],
          selectedAudience: [audienceSource],
          payments: [],
        },
      },
      paymentsResponse: null,
    });

    expect(response.totals.newAudience).toBe(12);
    expect(response.totals.audienceLoss).toBe(11);
    expect(response.totals.netAudienceChange).toBe(1);
    expect(response.totals.costPerAudienceMember).toBeCloseTo(16.67, 2);
  });

  it('promotes funnel confidence only when overlap and lag evidence are both strong', () => {
    const dates = Array.from({ length: 24 }, (_, index) => `2026-04-${String(index + 1).padStart(2, '0')}`);
    const revenueByDate = dates.map((_, index) => 200 + index * 10);
    const paymentsByDate = dates.map((_, index) => 4 + index);
    const audienceSource = createAudienceSource();

    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-24',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-24',
        audienceMetric: 'growth',
        currency: 'USD',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: dates.map((date, index) => ({ date, value: 100 + index * 5 })),
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: dates.map((date, index) => ({
              date,
              value: 10 + index,
              newAudience: 10 + index,
              audienceLoss: 0,
              audienceGrowth: 10 + index,
              audienceSize: 1000 + index,
            })),
          },
        ],
        sources: {
          spend: [],
          audience: [audienceSource],
          selectedAudience: [audienceSource],
          payments: [],
        },
      },
      paymentsResponse: {
        startDate: '2026-04-01',
        endDate: '2026-04-24',
        currency: 'USD',
        summary: {
          grossReceived: revenueByDate.reduce((sum, value) => sum + value, 0),
          refunds: 0,
          netReceived: revenueByDate.reduce((sum, value) => sum + value, 0),
          paymentCount: paymentsByDate.reduce((sum, value) => sum + value, 0),
          uniquePayerCount: 120, unidentifiedPaymentCount: 0,
          refundCount: 0,
        },
        points: dates.map((date, index) => ({
          date,
          grossReceived: revenueByDate[index],
          refunds: 0,
          netReceived: revenueByDate[index],
          paymentCount: paymentsByDate[index],
          uniquePayerCount: 2 + index,
          refundCount: 0,
        })),
        providerBreakdown: [],
        sourceBreakdown: [],
        insights: [],
        comparison: null,
      },
    });

    expect(response.dataQuality.overlappingDays).toBe(24);
    expect(response.dataQuality.confidence).toBe('high');
    expect(response.dataQuality.notes).not.toContain('At least 7 days of overlapping spend, audience, and payment data is recommended for useful funnel analysis.');
    expect(response.bestLag).toEqual(expect.objectContaining({
      confidence: 'high',
      lagDays: 0,
      sampleSize: 24,
    }));
    expect(response.bestLag?.correlation).toBeGreaterThan(0.99);
  });

  it('explains when connected audience sources are excluded from the comparison', () => {
    const audienceSource = createAudienceSource({ isSelected: false });

    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-03',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-03',
        audienceMetric: 'growth',
        currency: 'USD',
        series: [
          {
            key: 'spend_total',
            label: 'Ad spend',
            type: 'spend',
            data: [
              { date: '2026-04-01', value: 30 },
              { date: '2026-04-02', value: 20 },
              { date: '2026-04-03', value: 10 },
            ],
          },
          {
            key: 'audience_total',
            label: 'New audience',
            type: 'audience_growth',
            data: [
              { date: '2026-04-01', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
              { date: '2026-04-02', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
              { date: '2026-04-03', value: null, newAudience: null, audienceLoss: null, audienceGrowth: null, audienceSize: null },
            ],
          },
        ],
        sources: {
          spend: [],
          audience: [audienceSource],
          selectedAudience: [],
          payments: [],
        },
      },
      paymentsResponse: null,
    });

    expect(response.dataQuality.hasAudience).toBe(false);
    expect(response.dataQuality.notes).toContain('No audience sources are included in this comparison. Adjust Audience scope or select sources to compare audience signals against spend.');
    expect(response.dataQuality.notes).not.toContain('Audience data is not available for this period. Connect Audience or wait for daily syncs.');
    expect(response.totals.costPerAudienceMember).toBeNull();
  });

  it('falls back to explicit directional attribution when no identity match is present', () => {
    const audienceSource = createAudienceSource();
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-02',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-02',
        audienceMetric: 'growth',
        currency: 'USD',
        series: [
          { key: 'spend_total', label: 'Ad spend', type: 'spend', data: [{ date: '2026-04-01', value: 20 }, { date: '2026-04-02', value: 20 }] },
          { key: 'audience_total', label: 'New audience', type: 'audience_growth', data: [{ date: '2026-04-01', value: 5, newAudience: 5, audienceLoss: 0, audienceGrowth: 5 }, { date: '2026-04-02', value: 0, newAudience: 0, audienceLoss: 0, audienceGrowth: 0 }] },
        ],
        sources: {
          spend: [],
          audience: [audienceSource],
          selectedAudience: [audienceSource],
          payments: [],
        },
      },
      paymentsResponse: {
        startDate: '2026-04-01',
        endDate: '2026-04-02',
        currency: 'USD',
        summary: { grossReceived: 100, refunds: 0, netReceived: 100, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
        points: [
          { date: '2026-04-01', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-02', grossReceived: 100, refunds: 0, netReceived: 100, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
        ],
        providerBreakdown: [],
        sourceBreakdown: [],
        insights: [],
        comparison: null,
      },
    });

    expect(response.dataQuality.attributionConfidence).toBe('directional');
    expect(response.dataQuality.notes).toContain('No person-level audience/payment identity match is available, so payback uses blended directional aggregates.');
  });

  it('preserves direct cross-funnel identity confidence from real backend matches', () => {
    const audienceSource = createAudienceSource();
    const response = buildFunnelImpactResponse({
      startDate: '2026-04-01',
      endDate: '2026-04-02',
      fallbackCurrency: 'USD',
      signalsResponse: {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-02',
        audienceMetric: 'growth',
        currency: 'USD',
        crossFunnel: {
          confidence: 'direct',
          attributionConfidence: 'direct',
          audienceMemberCount: 5,
          payingAudienceMemberCount: 1,
          audiencePaymentRate: 0.2,
          paymentIdentityMatchCount: 1,
          directPaymentCount: 1,
          directGrossRevenue: 100,
          directRefunds: 0,
          directNetRevenue: 100,
          directRevenuePerAudienceMember: 20,
          averageDaysFromJoinToPayment: 1,
          probableAttributedPaymentCount: 0,
          probableAttributedRevenue: 0,
          blendedPaymentCount: 1,
          blendedNetRevenue: 100,
          excludedMockRowCount: 0,
        },
        series: [
          { key: 'spend_total', label: 'Ad spend', type: 'spend', data: [{ date: '2026-04-01', value: 20 }, { date: '2026-04-02', value: 20 }] },
          { key: 'audience_total', label: 'New audience', type: 'audience_growth', data: [{ date: '2026-04-01', value: 5, newAudience: 5, audienceLoss: 0, audienceGrowth: 5 }, { date: '2026-04-02', value: 0, newAudience: 0, audienceLoss: 0, audienceGrowth: 0 }] },
        ],
        sources: {
          spend: [],
          audience: [audienceSource],
          selectedAudience: [audienceSource],
          payments: [],
        },
      },
      paymentsResponse: {
        startDate: '2026-04-01',
        endDate: '2026-04-02',
        currency: 'USD',
        summary: { grossReceived: 100, refunds: 0, netReceived: 100, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
        points: [
          { date: '2026-04-01', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, unidentifiedPaymentCount: 0, refundCount: 0 },
          { date: '2026-04-02', grossReceived: 100, refunds: 0, netReceived: 100, paymentCount: 1, uniquePayerCount: 1, unidentifiedPaymentCount: 0, refundCount: 0 },
        ],
        providerBreakdown: [],
        sourceBreakdown: [],
        insights: [],
        comparison: null,
      },
    });

    expect(response.crossFunnel).toEqual(expect.objectContaining({ confidence: 'direct', paymentIdentityMatchCount: 1 }));
    expect(response.dataQuality.attributionConfidence).toBe('direct');
    expect(response.dataQuality.notes).not.toContain('No person-level audience/payment identity match is available, so payback uses blended directional aggregates.');
  });
});
