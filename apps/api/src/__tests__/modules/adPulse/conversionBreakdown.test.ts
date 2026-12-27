import {
  buildConversionBreakdownSummary,
  convertConversionBreakdownRows,
  convertConversionBreakdownRowsSafely,
} from '../../../modules/adPulse/adMetrics/conversionBreakdown';

describe('conversionBreakdown', () => {
  it('converts attributed CPA alongside conversion value when currencies differ', () => {
    const converted = convertConversionBreakdownRows([
      {
        date: '2026-04-10',
        sourceCurrency: 'USD',
        row: {
          platform: 'google',
          accountId: '1',
          accountName: 'Search',
          campaignId: 'c-1',
          campaignName: 'Alpha',
          status: 'ACTIVE',
          conversionKey: 'purchase',
          conversionLabel: 'Purchase',
          sourceLabel: null,
          count: 2,
          value: 100,
          attributedCostPerConversion: 12.5,
          availability: 'full',
          metadata: null,
        },
      },
    ], new Map([
      ['2026-04-10:USD:EUR', 0.8],
    ]), 'EUR');

    expect(converted).toEqual([
      expect.objectContaining({
        value: 80,
        attributedCostPerConversion: 10,
      }),
    ]);
  });

  it('keeps summary availability and totals intact when rows include attributed CPA', () => {
    const summary = buildConversionBreakdownSummary({
      rows: [
        {
          platform: 'google',
          accountId: '1',
          accountName: 'Search',
          campaignId: 'c-1',
          campaignName: 'Alpha',
          status: 'ACTIVE',
          conversionKey: 'purchase',
          conversionLabel: 'Purchase',
          sourceLabel: null,
          count: 3,
          value: 120,
          attributedCostPerConversion: 9,
          availability: 'full',
          metadata: null,
        },
      ],
      supportedPlatforms: ['google'],
      unsupportedPlatforms: [],
      partialPlatforms: [],
      notes: [],
    });

    expect(summary).toEqual(expect.objectContaining({
      totalConversions: 3,
      totalConversionValue: 120,
      breakdownAvailability: 'available',
    }));
    expect(summary.rows[0]).toEqual(expect.objectContaining({
      attributedCostPerConversion: 9,
    }));
  });

  it('skips conversion rows with missing FX rates instead of silently applying a 1:1 rate', () => {
    const result = convertConversionBreakdownRowsSafely([
      {
        date: '2026-04-10',
        sourceCurrency: 'USD',
        row: {
          platform: 'google',
          accountId: '1',
          accountName: 'Search',
          campaignId: 'c-1',
          campaignName: 'Alpha',
          status: 'ACTIVE',
          conversionKey: 'purchase',
          conversionLabel: 'Purchase',
          sourceLabel: null,
          count: 2,
          value: 100,
          attributedCostPerConversion: 12.5,
          availability: 'full',
          metadata: null,
        },
      },
    ], new Map(), 'EUR');

    expect(result.rows).toEqual([]);
    expect(result.missingFxRates).toEqual([
      { date: '2026-04-10', sourceCurrency: 'USD', targetCurrency: 'EUR' },
    ]);
  });
});
