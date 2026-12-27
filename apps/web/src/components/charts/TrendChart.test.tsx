import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  getTrendChartBucketIndex,
  getTrendChartBucketRect,
  getTrendChartGroupedBarLayout,
  getTrendChartSvgRelativeX,
  TrendChartCanvas,
} from './TrendChart';

describe('TrendChart geometry', () => {
  it('uses the same edge-inclusive day buckets for hit testing and highlight bounds', () => {
    const width = 960;
    const left = 24;
    const right = 24;
    const count = 4;

    expect(getTrendChartBucketRect(0, count, width, left, right)).toEqual({ x: 0, width: 176 });
    expect(getTrendChartBucketRect(1, count, width, left, right)).toEqual({ x: 176, width: 304 });
    expect(getTrendChartBucketIndex(175.9, count, width, left, right)).toBe(0);
    expect(getTrendChartBucketIndex(176, count, width, left, right)).toBe(1);
  });

  it('shrinks grouped bars so a dense daily group stays inside its hover slot', () => {
    const layout = getTrendChartGroupedBarLayout(10, 2, {
      maxBarWidth: 30,
      maxGroupWidth: 68,
    });

    expect(layout.barGroupWidth).toBeLessThanOrEqual(9);
    expect(layout.barWidth).toBeGreaterThan(0);
  });

  it('maps pointer x to viewBox x when a fixed-height svg is letterboxed', () => {
    render(
      <TrendChartCanvas
        height={320}
        labels={['Apr 1']}
        padding={{ top: 20, right: 24, bottom: 48, left: 24 }}
        width={960}
      >
        <line />
      </TrendChartCanvas>,
    );
    const svg = document.querySelector('svg') as SVGSVGElement;
    const svgRect = { bottom: 240, height: 240, left: 0, right: 1200, top: 0, width: 1200, x: 0, y: 0, toJSON: () => ({}) };

    Object.defineProperty(svg, 'getBoundingClientRect', { value: () => svgRect });

    expect(getTrendChartSvgRelativeX(240, svg, 960, 320)).toBe(0);
    expect(getTrendChartSvgRelativeX(960, svg, 960, 320)).toBe(960);
  });

  it('positions bucket hitboxes from chart geometry instead of fixed CSS pixels', () => {
    render(
      <TrendChartCanvas
        height={320}
        labels={['Apr 1', 'Apr 2', 'Apr 3']}
        onBucketHover={() => undefined}
        padding={{ top: 20, right: 24, bottom: 48, left: 24 }}
        width={960}
      >
        <line />
      </TrendChartCanvas>,
    );

    const firstBucket = screen.getByRole('button', { name: 'Inspect Apr 1' });

    expect(firstBucket).toHaveStyle({
      bottom: '15%',
      left: '0%',
      top: '6.25%',
      width: '26.25%',
    });
  });
});
