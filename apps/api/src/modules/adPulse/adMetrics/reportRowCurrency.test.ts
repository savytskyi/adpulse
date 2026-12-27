import { summarizeMetricInputs } from '../reportMetricPolicy';
import { buildFxRateLookupKey } from '../money/fxRateService';
import { aggregateCampaignRows, convertDatedCampaignRowsSafely } from './reportRowCurrency';
import type { CampaignReportRow } from '../types';

function buildRow(overrides: Partial<CampaignReportRow>): CampaignReportRow {
  return {
    platform: 'meta',
    accountId: 'account-1',
    accountName: 'Meta Account',
    campaignId: 'campaign-1',
    campaignName: 'Profile visits',
    status: 'ACTIVE',
    spend: 50,
    impressions: 5000,
    clicks: 100,
    ctr: 2,
    cpc: 0.5,
    cpm: 10,
    conversions: 0,
    cpa: null,
    instagramFollows: 0,
    costPerInstagramFollow: null,
    instagramProfileVisits: 25,
    costPerInstagramProfileVisit: 2,
    revenue: 0,
    roas: 0,
    deltas: {},
    ...overrides,
  };
}

describe('aggregateCampaignRows', () => {
  it('keeps later non-null campaign metadata when daily rows are aggregated', () => {
    const [aggregatedRow] = aggregateCampaignRows([
      buildRow({ objective: null, dailyBudgetMinor: null, startDate: null }),
      buildRow({ objective: 'PROFILE_VISITS', dailyBudgetMinor: 5000, startDate: '2026-04-01' }),
    ]);

    expect(aggregatedRow).toEqual(expect.objectContaining({
      objective: 'PROFILE_VISITS',
      dailyBudgetMinor: 5000,
      startDate: '2026-04-01',
      spend: 100,
      instagramProfileVisits: 50,
      costPerInstagramProfileVisit: 2,
    }));
  });
});

describe('report metric populations and precision', () => {
  it('keeps an unavailable measure unavailable after nested aggregation', () => {
    const known = { spend: 100, clicks: 300, impressions: 10_000, conversions: 25 };
    const unknown = { spend: 100, clicks: 200, impressions: 10_000, conversions: null };
    expect(summarizeMetricInputs([known, unknown])).toMatchObject({
      spend: 200, conversions: null, cpa: null, conversionRate: null, partialMetrics: ['conversions'],
    });
    expect(summarizeMetricInputs([summarizeMetricInputs([known, unknown]), known])).toMatchObject({
      spend: 300, conversions: null, cpa: null, conversionRate: null, partialMetrics: ['conversions'],
    });
    expect(summarizeMetricInputs([known]).cpa).toBe(4);
  });

  it.each([
    [{ spend: 25, impressions: 0, clicks: 0, conversions: 0 }, { ctr: null, cpc: null, cpm: null, cpa: null, conversionRate: null }],
    [{ spend: 0, impressions: 10, clicks: 4, conversions: 0 }, { ctr: 40, cpc: 0, cpm: 0, cpa: null, conversionRate: 0 }],
    [{ spend: 1, impressions: 10, clicks: 4, conversions: 0.125 }, { ctr: 40, cpc: 0.25, cpm: 100, cpa: 8, conversionRate: 3.125 }],
    [{ spend: 25, impressions: 10, clicks: 0, conversions: null }, { ctr: 0, cpc: null, cpm: 2500, cpa: null }],
  ])('separates unavailable and measured-zero ratios for %j', (row, expected) => {
    expect(summarizeMetricInputs([row])).toMatchObject(expected);
  });

  it('does not retain the first provider value when a grouped campaign has partial coverage', () => {
    const [row] = aggregateCampaignRows([
      buildRow({ providerConversionValue: 1.234 }),
      buildRow({ providerConversionValue: null }),
    ]);
    expect(row).toMatchObject({ providerConversionValue: null, partialMetrics: ['providerConversionValue'] });
  });

  it('converts source amounts before aggregation across currencies and signed corrections', () => {
    const template = { ...buildRow({}), spend: 0.006 };
    const date = '2026-01-02';
    const jpyRate = buildFxRateLookupKey({ date, baseCurrency: 'JPY', quoteCurrency: 'USD' });
    const input = [
      ...Array.from({ length: 100 }, () => ({ date, sourceCurrency: 'USD', row: template })),
      { date, sourceCurrency: 'JPY', row: { ...template, spend: 100 } },
      { date, sourceCurrency: 'USD', row: { ...template, spend: -0.014 } },
      { date, sourceCurrency: 'KWD', row: template },
    ];
    const result = convertDatedCampaignRowsSafely(input, new Map([[jpyRate, 0.006]]), 'USD');
    expect(summarizeMetricInputs(result.rows.map(({ row }) => row)).spend).toBeCloseTo(1.186, 12);
    expect(result.missingFxRates).toEqual([{ date, sourceCurrency: 'KWD', targetCurrency: 'USD' }]);
    expect(result.unconvertedRows).toHaveLength(1);
  });
});
