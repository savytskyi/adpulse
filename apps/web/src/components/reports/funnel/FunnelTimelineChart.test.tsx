import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { buildTrendChartLinePath, getTrendChartPointX } from '../../charts/TrendChart';
import { FunnelTimelineChart } from './FunnelTimelineChart';
import { appDataTypePalette } from '../../../lib/dataTypePalette';

function buildDailyRows(dayCount: number) {
  return Array.from({ length: dayCount }, (_, index) => ({
    date: `2026-04-${String(index + 1).padStart(2, '0')}`,
    spend: 100 + index * 12,
    newAudience: 18 + index,
    audienceLoss: 0,
    netAudienceChange: 18 + index,
    audienceTotal: 1200 + index * 24,
    paymentsCount: 4 + index,
    grossRevenue: 160 + index * 20,
    refunds: index % 3 === 0 ? 10 : 0,
    netRevenue: 150 + index * 18,
    currency: 'USD',
  }));
}

describe('FunnelTimelineChart', () => {
  it('renders ad spend and net received as grouped bars', () => {
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(4)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    expect(screen.getByRole('checkbox', { name: 'Show 10-day trend (MA10)' })).not.toBeChecked();
    expect(screen.getByText('Money')).toBeInTheDocument();
    expect(screen.getByText('Counts')).toBeInTheDocument();
    expect(screen.getByText('Money').closest('.funnel-impact-chart__axis-gutter--left')).not.toBeNull();
    expect(screen.getByText('Counts').closest('.funnel-impact-chart__axis-gutter--right')).not.toBeNull();
    expect(container.querySelector('.funnel-impact-chart__plot-frame > .funnel-impact-chart__canvas')).not.toBeNull();
    expect(within(container.querySelector('.funnel-impact-chart__canvas') as HTMLElement).queryByText('Money')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Payments #' }).closest('.metric-pill')).toHaveStyle({ '--metric-color': appDataTypePalette.sales.base });
    expect(container.querySelectorAll('rect[data-series-role="bar"][data-series-id="spend"]')).toHaveLength(4);
    expect(container.querySelectorAll('rect[data-series-role="bar"][data-series-id="netRevenue"]')).toHaveLength(4);
    expect(container.querySelectorAll('rect[data-series-role="bar"][data-active="true"]')).toHaveLength(2);
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-04');
    expect(container.querySelectorAll('path[data-series-role="moving-average"]')).toHaveLength(0);
    expect(container.querySelector('path[data-series-role="line"][data-series-id="audience"]')).not.toBeNull();
    expect(container.querySelector('path[data-series-role="line"][data-series-id="paymentsCount"]')).toHaveAttribute('stroke', appDataTypePalette.sales.base);
  });

  it('selects exactly one day of money bars while hovering the chart', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(4)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    await user.hover(screen.getByRole('button', { name: 'Inspect 2 Apr' }));

    const activeBars = Array.from(container.querySelectorAll('rect[data-series-role="bar"][data-active="true"]'));
    expect(activeBars).toHaveLength(2);
    expect(activeBars.map((bar) => bar.getAttribute('data-series-id')).sort()).toEqual(['netRevenue', 'spend']);
    expect(activeBars.every((bar) => bar.getAttribute('data-date') === '2026-04-02')).toBe(true);
    expect(container.querySelectorAll('rect[data-series-role="bar"][data-active="false"]')).toHaveLength(6);
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-02');
  });

  it('keeps edge hover aligned with the actual svg plot bounds', () => {
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(4)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );
    const canvas = container.querySelector('.funnel-impact-chart__canvas') as HTMLElement;
    const svg = canvas.querySelector('svg') as SVGSVGElement;
    const svgRect = { bottom: 320, height: 320, left: 0, right: 1000, top: 0, width: 1000, x: 0, y: 0, toJSON: () => ({}) };

    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => svgRect });

    fireEvent.mouseMove(canvas, { clientX: 450 });
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-02');

    fireEvent.mouseMove(canvas, { clientX: 999 });
    const activeBars = Array.from(container.querySelectorAll('rect[data-series-role="bar"][data-active="true"]'));
    expect(activeBars).toHaveLength(2);
    expect(activeBars.every((bar) => bar.getAttribute('data-date') === '2026-04-04')).toBe(true);
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-04');
  });

  it('keeps first and last days selectable when the business chart svg is letterboxed', () => {
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(4)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );
    const canvas = container.querySelector('.funnel-impact-chart__canvas') as HTMLElement;
    const svg = canvas.querySelector('svg') as SVGSVGElement;
    const svgRect = { bottom: 240, height: 240, left: 0, right: 1200, top: 0, width: 1200, x: 0, y: 0, toJSON: () => ({}) };

    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => svgRect });

    fireEvent.mouseMove(canvas, { clientX: 258 });
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-01');

    fireEvent.mouseMove(canvas, { clientX: 942 });
    expect(container.querySelector('.funnel-impact-chart__selection-band')).toHaveAttribute('data-selected-day', '2026-04-04');
  });

  it('scales money and count series on separate axes so low-count lines remain visible', () => {
    const daily = [
      { date: '2026-04-01', spend: 1000, newAudience: 60, audienceLoss: 0, netAudienceChange: 60, audienceTotal: 1200, paymentsCount: 5, grossRevenue: 900, refunds: 0, netRevenue: 900, currency: 'USD' },
      { date: '2026-04-02', spend: 1200, newAudience: 30, audienceLoss: 0, netAudienceChange: 30, audienceTotal: 1230, paymentsCount: 2, grossRevenue: 800, refunds: 0, netRevenue: 800, currency: 'USD' },
    ];
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={daily}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    const width = 960;
    const height = 320;
    const padding = { top: 24, right: 24, bottom: 48, left: 24 };
    const innerHeight = height - padding.top - padding.bottom;
    const maxCount = 60;
    const expectedAudiencePath = buildTrendChartLinePath([60, 30].map((value, index) => ({
      x: getTrendChartPointX(index, daily.length, width, padding.left, padding.right),
      y: padding.top + innerHeight - (value / maxCount) * innerHeight,
    })));

    expect(container.querySelector('path[data-series-role="line"][data-series-id="audience"]')).toHaveAttribute('d', expectedAudiencePath);
    expect(screen.getByText('Left axis shows money; right axis shows counts.', { exact: false })).toBeInTheDocument();
  });

  it('keeps a count-only view chartable when money series are hidden', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(4)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: 'Ad spend' }));
    await user.click(screen.getByRole('checkbox', { name: 'Net received' }));

    expect(container.querySelectorAll('rect[data-series-role="bar"]')).toHaveLength(0);
    expect(container.querySelector('path[data-series-role="line"][data-series-id="audience"]')).not.toBeNull();
    expect(container.querySelector('path[data-series-role="line"][data-series-id="paymentsCount"]')).not.toBeNull();
    expect(screen.queryByText('Money')).not.toBeInTheDocument();
    expect(screen.getByText('Counts')).toBeInTheDocument();
  });

  it('shows subdued 10-day trend overlays only when enabled', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={buildDailyRows(11)}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: 'Show 10-day trend (MA10)' }));

    const movingAveragePaths = Array.from(container.querySelectorAll('path[data-series-role="moving-average"]'));
    expect(movingAveragePaths).toHaveLength(2);
    movingAveragePaths.forEach((path) => {
      expect(path).toHaveAttribute('stroke-opacity', '0.28');
      expect(path).toHaveAttribute('stroke-dasharray', '6 8');
    });

    const tooltip = document.querySelector('.trend-chart-tooltip');
    expect(tooltip).not.toBeNull();
    expect(within(tooltip as HTMLElement).getAllByText(/10-day trend:/)).toHaveLength(2);
  });

  it('normalizes the 10-day trend from the moving-average values instead of the raw bars', async () => {
    const user = userEvent.setup();
    const daily = [
      { date: '2026-04-01', spend: 100, newAudience: 10, audienceLoss: 0, netAudienceChange: 10, audienceTotal: 1200, paymentsCount: 2, grossRevenue: 70, refunds: 0, netRevenue: 70, currency: 'USD' },
      { date: '2026-04-02', spend: 200, newAudience: 20, audienceLoss: 0, netAudienceChange: 20, audienceTotal: 1224, paymentsCount: 4, grossRevenue: 120, refunds: 20, netRevenue: 100, currency: 'USD' },
      { date: '2026-04-03', spend: 0, newAudience: 0, audienceLoss: 0, netAudienceChange: 0, audienceTotal: 1248, paymentsCount: 1, grossRevenue: 40, refunds: 15, netRevenue: 25, currency: 'USD' },
      { date: '2026-04-04', spend: 200, newAudience: 20, audienceLoss: 0, netAudienceChange: 20, audienceTotal: 1272, paymentsCount: 4, grossRevenue: 170, refunds: 20, netRevenue: 150, currency: 'USD' },
    ];
    const { container } = render(
      <FunnelTimelineChart
        currency="USD"
        daily={daily}
        hasAudienceData
        hasPaymentsData
        hasSignalsData
        isLoading={false}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: 'Normalize series' }));
    await user.click(screen.getByRole('checkbox', { name: 'Show 10-day trend (MA10)' }));

    const spendTrendPath = container.querySelector('path[data-series-role="moving-average"][data-series-id="spend"]');
    expect(spendTrendPath).not.toBeNull();

    const width = 960;
    const height = 320;
    const padding = { top: 24, right: 24, bottom: 48, left: 24 };
    const innerHeight = height - padding.top - padding.bottom;
    const normalizedMovingAverage = [50, 75, 50, 62.5];
    const expectedTrendPath = buildTrendChartLinePath(normalizedMovingAverage.map((value, index) => ({
      x: getTrendChartPointX(index, daily.length, width, padding.left, padding.right),
      y: padding.top + innerHeight - (value / 100) * innerHeight,
    })));

    expect(spendTrendPath).toHaveAttribute('d', expectedTrendPath);
  });
});
