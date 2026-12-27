import { describe, expect, it } from 'vitest';
import { reportCampaignRows as rows } from '../test/reportCampaignRows';
import { buildTimeSeries, groupTrendPoints } from './reportTrendCharts';
import { getCampaignSelectionId } from './reportCampaignIdentity';
import { summarizeCampaignRows } from './reportMetrics';
import type { ReportTrendPoint } from './types';

describe('report trend chart series', () => {
  it('keeps all selected campaign series even when Top N is smaller', () => {
    const currentPoints: ReportTrendPoint[] = [
      {
        date: '2026-04-10',
        rows,
        summary: summarizeCampaignRows(rows),
      },
    ];

    const series = buildTimeSeries(
      groupTrendPoints(currentPoints, 'day'),
      [],
      'spend',
      'selectedCampaigns',
      [getCampaignSelectionId(rows[1]), getCampaignSelectionId(rows[0])],
      1,
    );

    expect(series.map((entry) => entry.id)).toEqual([
      getCampaignSelectionId(rows[1]),
      getCampaignSelectionId(rows[0]),
    ]);
  });

  it('aligns comparison buckets by bucket order when month grouping produces fewer previous buckets', () => {
    const currentPoints: ReportTrendPoint[] = [
      {
        date: '2026-03-31',
        rows: [{ ...rows[0], spend: 5, impressions: 40, clicks: 4, conversions: 1, cpa: 5, revenue: 20, roas: 4 }],
        summary: { spend: 5, revenue: 20, roas: 4, conversions: 1, impressions: 40, clicks: 4, ctr: 10, cpc: 1.25, cpa: 5 },
      },
      {
        date: '2026-04-01',
        rows: [{ ...rows[0], spend: 7, impressions: 50, clicks: 5, conversions: 1, cpa: 7, revenue: 21, roas: 3 }],
        summary: { spend: 7, revenue: 21, roas: 3, conversions: 1, impressions: 50, clicks: 5, ctr: 10, cpc: 1.4, cpa: 7 },
      },
    ];
    const previousPoints: ReportTrendPoint[] = [
      {
        date: '2026-03-29',
        rows: [{ ...rows[0], spend: 4, impressions: 30, clicks: 3, conversions: 1, cpa: 4, revenue: 12, roas: 3 }],
        summary: { spend: 4, revenue: 12, roas: 3, conversions: 1, impressions: 30, clicks: 3, ctr: 10, cpc: 1.33, cpa: 4 },
      },
      {
        date: '2026-03-30',
        rows: [{ ...rows[0], spend: 6, impressions: 60, clicks: 6, conversions: 2, cpa: 3, revenue: 18, roas: 3 }],
        summary: { spend: 6, revenue: 18, roas: 3, conversions: 2, impressions: 60, clicks: 6, ctr: 10, cpc: 1, cpa: 3 },
      },
    ];

    const series = buildTimeSeries(
      groupTrendPoints(currentPoints, 'month'),
      groupTrendPoints(previousPoints, 'month'),
      'spend',
      'total',
      [],
      5,
    );

    expect(series).toEqual([
      expect.objectContaining({
        values: [5, 7],
        comparisonValues: [10, null],
      }),
    ]);
  });
});
