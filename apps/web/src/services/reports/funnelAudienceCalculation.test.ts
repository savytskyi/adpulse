import { describe, expect, it } from 'vitest';
import {
  buildAudienceCalculationMetrics,
  defaultAudienceCalculationMode,
  getAudienceCalculationCopy,
  getAudienceDenominator,
  getAudienceUnavailableDetail,
  isAudienceCalculationMode,
} from './funnelAudienceCalculation';
import type { FunnelImpactResponse } from './funnelImpactModels';

type FunnelTotals = FunnelImpactResponse['totals'];

function createTotals(overrides: Partial<FunnelTotals> = {}): FunnelTotals {
  return {
    spend: 100,
    newAudience: 20,
    audienceLoss: 15,
    netAudienceChange: 5,
    paymentsCount: 4,
    grossRevenue: 90,
    refunds: 10,
    netRevenue: 80,
    cashToSpend: 0.8,
    costPerAudienceMember: 5,
    costPerPayer: 25,
    ...overrides,
  };
}

describe('funnel audience calculation helpers', () => {
  it('accepts only the supported audience calculation modes', () => {
    expect(defaultAudienceCalculationMode).toBe('new_audience');
    expect(isAudienceCalculationMode('new_audience')).toBe(true);
    expect(isAudienceCalculationMode('net_growth')).toBe(true);
    expect(isAudienceCalculationMode('retained_growth')).toBe(false);
    expect(isAudienceCalculationMode(null)).toBe(false);
    expect(isAudienceCalculationMode(undefined)).toBe(false);
  });

  it('uses acquisition or retained-growth denominators for cost, payment, and revenue ratios', () => {
    const totals = createTotals();

    expect(getAudienceDenominator(totals, 'new_audience')).toBe(20);
    expect(buildAudienceCalculationMetrics(totals, 'new_audience')).toEqual({
      audienceDenominator: 20,
      costPerAudienceMember: 5,
      paymentsPer100Audience: 20,
      revenuePer100Audience: 400,
    });

    expect(getAudienceDenominator(totals, 'net_growth')).toBe(5);
    expect(buildAudienceCalculationMetrics(totals, 'net_growth')).toEqual({
      audienceDenominator: 5,
      costPerAudienceMember: 20,
      paymentsPer100Audience: 80,
      revenuePer100Audience: 1600,
    });
  });

  it('hides ratios and explains the reason when the selected denominator is unusable', () => {
    const zeroAcquisition = createTotals({ newAudience: 0, netAudienceChange: 0 });
    const negativeNetGrowth = createTotals({ newAudience: 8, audienceLoss: 12, netAudienceChange: -4 });

    expect(buildAudienceCalculationMetrics(zeroAcquisition, 'new_audience')).toEqual({
      audienceDenominator: 0,
      costPerAudienceMember: null,
      paymentsPer100Audience: null,
      revenuePer100Audience: null,
    });
    expect(getAudienceUnavailableDetail(zeroAcquisition, 'new_audience')).toBe('No new audience was recorded in this period, so acquisition ratios are hidden.');
    expect(getAudienceUnavailableDetail(zeroAcquisition, 'net_growth')).toBe('Net audience change is not positive in this period, so net-growth ratios are hidden.');
    expect(getAudienceUnavailableDetail(negativeNetGrowth, 'net_growth')).toBe('Net audience change is negative in this period, so net-growth ratios are hidden.');
  });

  it('keeps user-facing copy aligned with the selected audience calculation mode', () => {
    expect(getAudienceCalculationCopy('new_audience')).toMatchObject({
      audienceLabel: 'New audience',
      costLabel: 'Cost per new audience member',
      modeLabel: 'New audience',
    });
    expect(getAudienceCalculationCopy('net_growth')).toMatchObject({
      audienceLabel: 'Net audience change',
      costLabel: 'Cost per unit of net audience growth',
      modeLabel: 'Net growth',
    });
  });
});
