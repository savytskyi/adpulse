import { describe, expect, it } from 'vitest';
import { hasActivityInRange } from './reportActivity';
import { filterReportTrendPoints, getCampaignRowsFromTrend } from './reportRowsModel';
import { groupTrendPoints, summarizeCampaignRows, summarizeReportMetricSummaries } from './reportsDashboard';
import type { CampaignRow, ReportTrendResponse } from './types';

const baseRow: CampaignRow = {
  platform: 'meta',
  accountId: 'account-1',
  accountName: 'Meta Account',
  campaignId: 'campaign-1',
  campaignName: 'Retargeting',
  status: 'ACTIVE',
  spend: 100,
  impressions: 1000,
  clicks: 50,
  ctr: 5,
  cpc: 2,
  cpm: 100,
  conversions: 4,
  cpa: 25,
  revenue: 200,
  roas: 2,
  deltas: {},
};

function makeRow(overrides: Partial<CampaignRow>): CampaignRow {
  return { ...baseRow, ...overrides };
}

describe('getCampaignRowsFromTrend', () => {
  it('applies previous-period deltas when aggregating trend rows', () => {
    const trend: ReportTrendResponse = {
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      points: [{ date: '2026-04-10', rows: [baseRow], summary: baseRow }],
      comparison: {
        startDate: '2026-04-09',
        endDate: '2026-04-09',
        points: [{
          date: '2026-04-09',
          rows: [makeRow({ spend: 50, impressions: 1000, clicks: 25, ctr: 2.5, cpc: 2, cpm: 50, conversions: 1, cpa: 50, revenue: 100, roas: 2 })],
          summary: makeRow({ spend: 50, impressions: 1000, clicks: 25, ctr: 2.5, cpc: 2, cpm: 50, conversions: 1, cpa: 50, revenue: 100, roas: 2 }),
        }],
      },
    };

    expect(getCampaignRowsFromTrend(trend)[0]?.deltas).toEqual(expect.objectContaining({
      spend: 100,
      revenue: 100,
      impressions: 0,
      clicks: 100,
      ctr: 100,
      cpc: 0,
      cpm: 100,
      cpa: -50,
    }));
  });
});

describe('changes of ratios', () => {
  it('are calculated before anything is rounded', () => {
    const current = makeRow({ spend: 128_495.04, clicks: 545_849 });
    const previous = makeRow({ spend: 119_826.23, clicks: 512_620 });
    const rows = getCampaignRowsFromTrend({
      startDate: '2026-12-11', endDate: '2026-12-11', currency: 'USD',
      points: [{ date: '2026-12-11', rows: [current], summary: current }],
      comparison: { startDate: '2026-12-10', endDate: '2026-12-10', points: [{ date: '2026-12-10', rows: [previous], summary: previous }] },
    });

    expect(rows[0]?.deltas.cpc).toBe(0.71);
  });
});

describe('attributed revenue reconciliation', () => {
  const idle = { impressions: 0, clicks: 0, ctr: 0, cpc: 0, cpm: 0, conversions: 0, cpa: null };
  const delivered = makeRow({ campaignId: 'c1', spend: 10, revenue: 0, roas: 0, providerConversionValue: 999 });
  // Converted three days after the click, when the campaign no longer delivers.
  const delayed = makeRow({ ...idle, campaignId: 'c1', spend: 0, revenue: 60, roas: null, providerConversionValue: undefined });
  const points = [
    { date: '2026-03-28', rows: [delivered], summary: summarizeCampaignRows([delivered]), unassignedRevenue: 0 },
    { date: '2026-03-31', rows: [delayed], summary: summarizeCampaignRows([delayed]), unassignedRevenue: 20 },
  ];
  const trend: ReportTrendResponse = { startDate: '2026-03-28', endDate: '2026-03-31', currency: 'EUR', points, comparison: null };

  it('keeps a delayed conversion in rows, daily buckets and totals', () => {
    const rows = getCampaignRowsFromTrend(trend).filter(hasActivityInRange);
    const daily = groupTrendPoints(points, 'day').map((bucket) => bucket.summary);

    expect(hasActivityInRange(delayed)).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({ spend: 10, revenue: 60, roas: 6, providerConversionValue: 999 }));
    expect(daily.map((summary) => summary.revenue)).toEqual([0, 60]);
    expect(summarizeReportMetricSummaries(daily)).toEqual(expect.objectContaining({ spend: 10, revenue: 60, roas: 6 }));
  });

  it('keeps an unconvertible late sale in browser-filtered rows and totals', () => {
    const missing = makeRow({ ...delayed, revenue: null, partialMetrics: ['revenue'] });
    const independent = makeRow({ campaignId: 'c2', accountId: 'other-account', spend: 8, revenue: 20, roas: 2.5 });
    const rows = [delivered, independent];
    const input = [
      { date: '2026-03-28', rows, summary: summarizeCampaignRows(rows) },
      { date: '2026-03-31', rows: [missing], summary: summarizeCampaignRows([missing]) },
    ];
    const filter = (selectedAccountId: string) => filterReportTrendPoints({
      hasScopedCampaignFocus: false, points: input, reportFocusSelectionIds: [], selectedAccountId, selectedPlatform: 'all', selectedStatus: 'all',
    });
    const affected = filter('account-1');
    const unaffected = filter('other-account');
    const summarize = (filtered: typeof affected) => summarizeReportMetricSummaries(
      groupTrendPoints(filtered, 'day').map((bucket) => bucket.summary),
    );

    expect(hasActivityInRange(missing)).toBe(true);
    expect(affected[1]?.rows).toEqual([missing]);
    expect(getCampaignRowsFromTrend({ ...trend, points: affected })[0]).toMatchObject({
      spend: 10, revenue: null, roas: null, partialMetrics: ['revenue'],
    });
    expect(summarize(affected)).toMatchObject({ spend: 10, revenue: null, roas: null });
    expect(summarize(unaffected)).toMatchObject({ spend: 8, revenue: 20, roas: 2.5 });
  });

  it('keeps known zero apart from unavailable when a page filter leaves no rows', () => {
    const filter = (input: typeof points) => filterReportTrendPoints({
      hasScopedCampaignFocus: false, points: input, reportFocusSelectionIds: [], selectedAccountId: 'other-account', selectedPlatform: 'all', selectedStatus: 'all',
    });
    const unavailable = points.map((point) => ({ ...point, summary: { ...point.summary, revenue: null, roas: null } }));

    expect(filter(points).map((point) => [point.summary.revenue, point.unassignedRevenue])).toEqual([[0, null], [0, null]]);
    expect(filter(unavailable).map((point) => point.summary.revenue)).toEqual([null, null]);
  });
});
