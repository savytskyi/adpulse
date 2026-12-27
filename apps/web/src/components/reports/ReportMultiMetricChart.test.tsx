import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { formatMetricValue } from './ReportVisualsUtils';
import {
  buildMetricChartItems,
  buildMetricAreaPath,
  getMetricScale,
  getMetricVisualType,
  ReportMultiMetricChart,
} from './ReportMultiMetricChart';
import type { GroupedTrendBucket, ReportLineSeries, ReportMetricSummary } from '../../lib/reportsDashboard';
import type { ChangeMarker } from '../../lib/types';

const baseSummary: ReportMetricSummary = {
  clicks: 0,
  conversions: 0,
  cpa: null,
  cpc: 0,
  cpm: 0,
  ctr: 0,
  impressions: 0,
  revenue: null,
  roas: null,
  spend: 0,
};

const buckets: GroupedTrendBucket[] = [
  {
    key: '2026-04-23',
    label: 'Apr 23',
    startDate: '2026-04-23',
    endDate: '2026-04-23',
    rows: [],
    summary: { ...baseSummary, clicks: 600, conversions: 42, impressions: 12000, revenue: 60, spend: 40 },
  },
  {
    key: '2026-04-24',
    label: 'Apr 24',
    startDate: '2026-04-24',
    endDate: '2026-04-24',
    rows: [],
    summary: { ...baseSummary, clicks: 920, conversions: 54, impressions: 20000, revenue: 220, spend: 160 },
  },
];

const mixedSeries: ReportLineSeries[] = [
  { id: 'spend', label: 'Spend', color: '#60a5fa', metric: 'spend', values: [40, 160] },
  { id: 'revenue', label: 'Revenue', color: '#22c55e', metric: 'revenue', values: [60, 220] },
  { id: 'impressions', label: 'Impressions', color: '#a78bfa', metric: 'impressions', values: [12000, 20000] },
  { id: 'clicks', label: 'Clicks', color: '#f59e0b', metric: 'clicks', values: [600, 920] },
  { id: 'conversions', label: 'Conversions', color: '#f97316', metric: 'conversions', values: [42, 54] },
  { id: 'roas', label: 'ROAS', color: '#14b8a6', metric: 'roas', values: [1.5, 1.38] },
  { id: 'cpa', label: 'CPA', color: '#f43f5e', metric: 'cpa', values: [2.86, 2.96] },
  { id: 'cpc', label: 'CPC', color: '#eab308', metric: 'cpc', values: [0.2, 0.17] },
  { id: 'cpm', label: 'CPM', color: '#6366f1', metric: 'cpm', values: [10, 8] },
];

describe('ReportMultiMetricChart helpers', () => {
  it('assigns clear visual types by metric family', () => {
    expect(getMetricVisualType('spend')).toBe('bar');
    expect(getMetricVisualType('revenue')).toBe('bar');
    expect(getMetricVisualType('clicks')).toBe('line');
    expect(getMetricVisualType('impressions')).toBe('area');
    expect(getMetricVisualType('conversions')).toBe('line');
    expect(getMetricVisualType('instagramProfileVisits')).toBe('line');
    expect(getMetricVisualType('costPerInstagramProfileVisit')).toBe('line');
    expect(getMetricVisualType('ctr')).toBe('dashedLine');
    expect(getMetricVisualType('roas')).toBe('line');
    expect(getMetricVisualType('cpc')).toBe('dashedLine');
    expect(getMetricVisualType('cpm')).toBe('dashedLine');
    expect(getMetricVisualType('cpa')).toBe('dashedLine');
  });

  it('keeps zero-only metrics chartable while treating null-only metrics as empty', () => {
    expect(getMetricScale([0, 0])).toMatchObject({ hasValues: true, maxValue: 0 });
    expect(getMetricScale([null, undefined])).toMatchObject({ hasValues: false, maxValue: 0 });
  });

  it('builds separate area path segments around missing values', () => {
    expect(buildMetricAreaPath([{ x: 0, y: 4 }, null, { x: 20, y: 8 }], 12)).toBe('M 0 12 L 0 4 L 0 12 Z M 20 12 L 20 8 L 20 12 Z');
  });

  it('builds one chart item per metric with independent scales', () => {
    const items = buildMetricChartItems(mixedSeries);

    expect(items.map((item) => item.metric)).toEqual(['spend', 'revenue', 'impressions', 'clicks', 'conversions', 'roas', 'cpa', 'cpc', 'cpm']);
    expect(items.map((item) => item.visualType)).toEqual(['bar', 'bar', 'area', 'line', 'line', 'line', 'dashedLine', 'dashedLine', 'dashedLine']);
    expect(items.find((item) => item.metric === 'revenue')?.scale).toMatchObject({ hasValues: true, maxValue: 220 });
    expect(items.find((item) => item.metric === 'cpc')?.scale).toMatchObject({ hasValues: true, maxValue: 0.2 });
  });
});

describe('ReportMultiMetricChart', () => {
  it('renders mixed metrics in one graph with metric-specific visuals and compact active values', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ReportMultiMetricChart
        buckets={buckets}
        currency="EUR"
        labels={['Apr 23', 'Apr 24']}
        scopeLabel="Full reporting scope"
        series={mixedSeries}
      />,
    );

    const chart = container.querySelector('.multi-metric-chart') as HTMLElement;
    expect(chart).not.toBeNull();
    expect(container.querySelectorAll('.multi-metric-chart__canvas')).toHaveLength(1);
    expect(container.querySelectorAll('.multi-metric-chart__metric')).toHaveLength(9);
    expect(container.querySelector('[data-metric="spend"][data-visual="bar"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="revenue"][data-visual="bar"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="impressions"][data-visual="area"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="clicks"][data-visual="line"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="conversions"][data-visual="line"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="roas"][data-visual="line"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="cpa"][data-visual="dashedLine"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="cpc"][data-visual="dashedLine"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="cpm"][data-visual="dashedLine"]')).not.toBeNull();
    expect(container.querySelectorAll('.multi-metric-chart__bar')).toHaveLength(4);
    expect(container.querySelectorAll('.multi-metric-chart__line')).toHaveLength(6);
    expect(container.querySelectorAll('.multi-metric-chart__line--dashed')).toHaveLength(3);
    expect(container.querySelectorAll('.multi-metric-chart__dot, .multi-metric-chart__connected-dot, .multi-metric-chart__lollipop-dot, .multi-metric-chart__line-dot')).toHaveLength(0);
    expect(screen.getByText('One graph with each metric scaled to its own range. Exact values stay in the labels above.')).toBeInTheDocument();

    const summary = screen.getByLabelText('Selected period metric values');
    expect(within(summary).getByText('24 Apr 2026')).toBeInTheDocument();
    expect(within(summary).getByText(formatMetricValue('spend', 160, 'EUR'))).toBeInTheDocument();
    expect(within(summary).getByText(formatMetricValue('clicks', 920, 'EUR'))).toBeInTheDocument();

    await user.hover(screen.getByRole('button', { name: 'Inspect Apr 23' }));

    expect(within(summary).getByText('23 Apr 2026')).toBeInTheDocument();
    expect(within(summary).getByText(formatMetricValue('spend', 40, 'EUR'))).toBeInTheDocument();
    expect(within(summary).getByText(formatMetricValue('clicks', 600, 'EUR'))).toBeInTheDocument();
  });

  it('renders useful empty states without hiding valid zero values', () => {
    const { container } = render(
      <ReportMultiMetricChart
        currency="EUR"
        labels={['Apr 23', 'Apr 24']}
        series={[
          { id: 'spend', label: 'Spend', color: '#60a5fa', metric: 'spend', values: [0, 0] },
          { id: 'revenue', label: 'Revenue', color: '#22c55e', metric: 'revenue', values: [null, null] },
          { id: 'impressions', label: 'Impressions', color: '#a78bfa', metric: 'impressions', values: [null, null] },
          { id: 'clicks', label: 'Clicks', color: '#f59e0b', metric: 'clicks', values: [null, null] },
        ]}
      />,
    );

    expect(container.querySelector('[data-metric="spend"][data-visual="bar"]')?.querySelectorAll('.multi-metric-chart__bar')).toHaveLength(2);
    expect(container.querySelector('[data-metric="revenue"]')).toBeNull();
    expect(container.querySelector('[data-metric="impressions"]')).toBeNull();
    expect(container.querySelector('[data-metric="clicks"]')).toBeNull();
    expect(screen.getAllByText('n/a')).toHaveLength(3);
  });

  it('renders profile visit metrics as lines', () => {
    const { container } = render(
      <ReportMultiMetricChart
        currency="EUR"
        labels={['Apr 23', 'Apr 24']}
        series={[
          { id: 'instagramProfileVisits', label: 'Profile visits', color: '#a855f7', metric: 'instagramProfileVisits', values: [320, 120] },
          { id: 'costPerInstagramProfileVisit', label: 'Cost per profile visit', color: '#ec4899', metric: 'costPerInstagramProfileVisit', values: [0.38, 0.67] },
        ]}
      />,
    );

    expect(container.querySelector('[data-metric="instagramProfileVisits"][data-visual="line"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="costPerInstagramProfileVisit"][data-visual="line"]')).not.toBeNull();
    expect(container.querySelector('[data-metric="instagramProfileVisits"][data-visual="lollipop"]')).toBeNull();
  });

  it('renders CTR and ad cost rates as dashed lines', () => {
    const { container } = render(
      <ReportMultiMetricChart
        currency="EUR"
        labels={['Apr 23', 'Apr 24']}
        series={[
          { id: 'ctr', label: 'CTR', color: '#38bdf8', metric: 'ctr', values: [5, 4.6] },
          { id: 'cpc', label: 'CPC', color: '#eab308', metric: 'cpc', values: [0.2, 0.17] },
          { id: 'cpm', label: 'CPM', color: '#6366f1', metric: 'cpm', values: [10, 8] },
          { id: 'cpa', label: 'CPA', color: '#f43f5e', metric: 'cpa', values: [2.86, 2.96] },
        ]}
      />,
    );

    expect(container.querySelectorAll('[data-visual="dashedLine"] .multi-metric-chart__line--dashed')).toHaveLength(4);
    expect(container.querySelectorAll('[data-visual="dashedLine"] path[stroke-dasharray="7 6"]')).toHaveLength(4);
  });

  it('renders an empty state when every selected metric is missing', () => {
    render(
      <ReportMultiMetricChart
        labels={['Apr 23', 'Apr 24']}
        series={[
          { id: 'spend', label: 'Spend', color: '#60a5fa', metric: 'spend', values: [null, null] },
          { id: 'revenue', label: 'Revenue', color: '#22c55e', metric: 'revenue', values: [null, null] },
        ]}
      />,
    );

    expect(screen.getByText('Selected metrics do not have chartable values for this range.')).toBeInTheDocument();
  });

  it('keeps change marker selection wired on the synchronized chart', async () => {
    const user = userEvent.setup();
    const handleMarkerSelect = vi.fn();
    const marker: ChangeMarker = {
      id: 'marker-1',
      accountId: null,
      campaignId: null,
      createdAt: '2026-04-23T12:00:00.000Z',
      date: '2026-04-23',
      evaluation: null,
      note: 'Hero swap',
      platform: null,
      subcampaignId: null,
      type: 'changed_landing_page',
      typeLabel: 'Changed landing page',
      updatedAt: '2026-04-23T12:00:00.000Z',
    };

    render(
      <ReportMultiMetricChart
        activeMarkerId="marker-1"
        labels={['Apr 23', 'Apr 24']}
        markerGroups={[{ bucketIndex: 0, count: 1, id: 'marker-group-1', markers: [marker], positionRatio: 0.5, title: 'Marker details' }]}
        onMarkerSelect={handleMarkerSelect}
        series={mixedSeries.slice(0, 2)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Open change marker for 23 Apr 2026' }));

    expect(handleMarkerSelect).toHaveBeenCalledWith('marker-group-1');
  });
});
