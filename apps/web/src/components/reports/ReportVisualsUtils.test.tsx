import { describe, expect, it } from 'vitest';
import { formatMoney } from '../../lib/formatters';
import { reportMetricMeta, type GroupedTrendBucket, type ReportMetricKey, type ReportScatterGuide, type ReportScatterPoint } from '../../lib/reportsDashboard';
import { buildReportTooltipStats, formatCountLabel, formatMetricValue, getScatterPointQuadrant } from './ReportVisualsUtils';

const summaryBucket = {
  key: '2026-04-01:2026-04-07',
  label: '1 Apr - 7 Apr',
  startDate: '2026-04-01',
  endDate: '2026-04-07',
  rows: [],
  summary: {
    spend: 1234.56,
    revenue: 987.65,
    impressions: 12345.67,
    clicks: 345.2,
    conversions: 7,
    instagramFollows: 12,
    instagramProfileVisits: 34,
    ctr: 2.35,
    cpc: 3.58,
    cpm: 99.9,
    cpa: 25,
    costPerInstagramFollow: 8.5,
    costPerInstagramProfileVisit: 4.25,
    roas: 1.8,
  },
} satisfies GroupedTrendBucket;

const scatterGuide: ReportScatterGuide = {
  spendPivot: 50,
  performancePivot: 10,
  quadrants: [
    { id: 'scale', label: 'Scale', tone: 'grow', description: 'High spend and efficient.', pointCount: 0 },
    { id: 'monitor', label: 'Monitor', tone: 'watch', description: 'Low spend and efficient.', pointCount: 0 },
    { id: 'fix', label: 'Fix', tone: 'fix', description: 'Low spend and inefficient.', pointCount: 0 },
    { id: 'cut', label: 'Cut', tone: 'urgent', description: 'High spend and inefficient.', pointCount: 0 },
  ],
};

function scatterPoint(spend: number, y: number | null): ReportScatterPoint {
  return {
    id: `${spend}:${y}`,
    label: 'Campaign',
    platform: 'google',
    spend,
    y,
    size: 1,
    revenue: null,
    conversions: null,
  };
}

describe('ReportVisualsUtils', () => {
  it('formats metric values using the same semantics users see in report visuals', () => {
    expect(formatMetricValue('spend', 12.5, 'USD')).toBe(formatMoney(12.5, 'USD'));
    expect(formatMetricValue('ctr', 1.234)).toBe('1.23%');
    expect(formatMetricValue('impressions', 1234.5)).toBe('1,235');
    expect(formatMetricValue('conversions', 7.25)).toBe('7.25');
    expect(formatMetricValue('roas', null)).toBe('n/a');
  });

  it.each<{ metric: ReportMetricKey; labels: string[] }>([
    { metric: 'spend', labels: ['Impressions', 'Clicks', 'Conversions'] },
    { metric: 'revenue', labels: ['Spend', 'Conversions', 'Attributed ROAS'] },
    { metric: 'impressions', labels: ['Clicks', 'CTR', 'Spend'] },
    { metric: 'clicks', labels: ['Impressions', 'CTR', 'Spend'] },
    { metric: 'conversions', labels: ['Spend', 'CPA', 'Attributed revenue'] },
    { metric: 'instagramFollows', labels: ['Spend', 'Cost per Instagram follow', 'Clicks'] },
    { metric: 'instagramProfileVisits', labels: ['Spend', 'Cost per profile visit', 'Clicks'] },
    { metric: 'ctr', labels: ['Impressions', 'Clicks'] },
    { metric: 'cpc', labels: ['Spend', 'Clicks'] },
    { metric: 'cpm', labels: ['Spend', 'Impressions'] },
    { metric: 'cpa', labels: ['Spend', 'Conversions'] },
    { metric: 'costPerInstagramFollow', labels: ['Spend', 'Instagram follows', 'Clicks'] },
    { metric: 'costPerInstagramProfileVisit', labels: ['Spend', 'Profile visits', 'Clicks'] },
    { metric: 'roas', labels: ['Spend', 'Attributed revenue'] },
  ])('selects relevant supporting tooltip stats for $metric', ({ metric, labels }) => {
    expect(buildReportTooltipStats(metric, summaryBucket, 'USD').map((stat) => stat.label)).toEqual(labels);
  });

  it('includes formatted values for paid social support metrics', () => {
    expect(buildReportTooltipStats('instagramFollows', summaryBucket, 'USD')).toEqual([
      { id: 'spend', label: 'Spend', color: reportMetricMeta.spend.color, value: formatMoney(1234.56, 'USD') },
      { id: 'costPerInstagramFollow', label: 'Cost per Instagram follow', color: reportMetricMeta.costPerInstagramFollow.color, value: formatMoney(8.5, 'USD') },
      { id: 'clicks', label: 'Clicks', color: reportMetricMeta.clicks.color, value: '345' },
    ]);
  });

  it('pluralizes tooltip campaign counts for one or many visible campaigns', () => {
    expect(formatCountLabel(1)).toBe('1 campaign');
    expect(formatCountLabel(1200)).toBe('1,200 campaigns');
  });

  it('classifies scatter points with lower-is-better performance metrics', () => {
    expect(getScatterPointQuadrant(scatterPoint(120, 5), scatterGuide, 'cpa')?.id).toBe('scale');
    expect(getScatterPointQuadrant(scatterPoint(20, 5), scatterGuide, 'cpa')?.id).toBe('monitor');
    expect(getScatterPointQuadrant(scatterPoint(120, 15), scatterGuide, 'cpa')?.id).toBe('cut');
    expect(getScatterPointQuadrant(scatterPoint(20, 15), scatterGuide, 'cpa')?.id).toBe('fix');
  });

  it('does not classify scatter points when the guide or performance value is unavailable', () => {
    expect(getScatterPointQuadrant(scatterPoint(120, 5), null, 'cpa')).toBeNull();
    expect(getScatterPointQuadrant(scatterPoint(120, null), scatterGuide, 'cpa')).toBeNull();
  });
});
