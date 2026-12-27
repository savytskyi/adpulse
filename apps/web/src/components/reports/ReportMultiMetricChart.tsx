import { useEffect, useState, type CSSProperties } from 'react';
import type { ReportChartChangeMarkerGroup } from '../../lib/changeMarkers';
import { formatReportDateRange } from '../../lib/reportDateRange';
import { reportMetricMeta, type GroupedTrendBucket, type ReportLineSeries, type ReportMetricKey } from '../../lib/reportsDashboard';
import {
  buildTrendChartLinePath,
  getTrendChartLabelIndices,
  getTrendChartPointX,
  TrendChartCanvas,
} from '../charts/TrendChart';
import { EmptyReportVisualState, formatMetricValue } from './ReportVisualsUtils';

export type MetricVisualType = 'area' | 'bar' | 'dashedLine' | 'line';

type MetricScale = {
  domainMax: number;
  domainMin: number;
  hasValues: boolean;
  maxValue: number;
};

type MetricChartItem = {
  entry: ReportLineSeries;
  metric: ReportMetricKey;
  scale: MetricScale;
  visualType: MetricVisualType;
};

type MetricPoint = { x: number; y: number } | null;

const absoluteMoneyMetrics = new Set<ReportMetricKey>(['spend', 'revenue']);
const dashedLineMetrics = new Set<ReportMetricKey>(['ctr', 'cpc', 'cpm', 'cpa']);
const visualRenderOrder: Record<MetricVisualType, number> = {
  area: 0,
  bar: 1,
  line: 2,
  dashedLine: 3,
};

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function getMetricVisualType(metric: ReportMetricKey): MetricVisualType {
  if (absoluteMoneyMetrics.has(metric)) {
    return 'bar';
  }

  if (metric === 'impressions') {
    return 'area';
  }

  if (dashedLineMetrics.has(metric)) {
    return 'dashedLine';
  }

  return 'line';
}

export function getMetricScale(values: Array<number | null | undefined>): MetricScale {
  const finiteValues = values.filter(isFiniteNumber);

  if (finiteValues.length === 0) {
    return { domainMax: 1, domainMin: 0, hasValues: false, maxValue: 0 };
  }

  const maxValue = Math.max(...finiteValues);
  const minValue = Math.min(...finiteValues);
  const domainMin = minValue < 0 ? minValue * 1.08 : 0;
  const domainMax = maxValue > 0 ? maxValue * 1.08 : 1;

  return {
    domainMax: domainMax === domainMin ? domainMax + 1 : domainMax,
    domainMin,
    hasValues: true,
    maxValue,
  };
}

export function buildMetricChartItems(series: ReportLineSeries[]): MetricChartItem[] {
  return series
    .filter((entry): entry is ReportLineSeries & { metric: ReportMetricKey } => Boolean(entry.metric && reportMetricMeta[entry.metric]))
    .map((entry) => ({
      entry,
      metric: entry.metric,
      scale: getMetricScale(entry.values),
      visualType: getMetricVisualType(entry.metric),
    } satisfies MetricChartItem));
}

export function buildMetricAreaPath(points: MetricPoint[], baselineY: number) {
  const segments: string[] = [];
  let segment: Array<{ x: number; y: number }> = [];

  function flushSegment() {
    if (segment.length === 0) {
      return;
    }

    const [firstPoint] = segment;
    const lastPoint = segment[segment.length - 1];
    segments.push(`M ${firstPoint.x} ${baselineY} ${segment.map((point) => `L ${point.x} ${point.y}`).join(' ')} L ${lastPoint.x} ${baselineY} Z`);
    segment = [];
  }

  points.forEach((point) => {
    if (point) {
      segment.push(point);
      return;
    }

    flushSegment();
  });
  flushSegment();

  return segments.join(' ');
}

function getPlotY(value: number, scale: MetricScale, plotTop: number, plotBottom: number) {
  const ratio = (value - scale.domainMin) / (scale.domainMax - scale.domainMin);
  return plotBottom - Math.max(0, Math.min(1, ratio)) * (plotBottom - plotTop);
}

function getPlotPoints(values: Array<number | null>, labels: string[], scale: MetricScale, plotTop: number, plotBottom: number, width: number, left: number, right: number) {
  return values.map((value, index) => {
    if (!isFiniteNumber(value)) {
      return null;
    }

    return {
      x: getTrendChartPointX(index, labels.length, width, left, right),
      y: getPlotY(value, scale, plotTop, plotBottom),
    };
  });
}

function getBarWidth(labels: string[], width: number, left: number, right: number) {
  const innerWidth = width - left - right;
  const slotWidth = labels.length <= 1 ? innerWidth : innerWidth / (labels.length - 1);
  return Math.max(8, Math.min(28, slotWidth * 0.36));
}

function getShapeTitle(label: string, value: string) {
  return `${label}: ${value}`;
}

export function ReportMultiMetricChart({
  activeMarkerId = null,
  buckets = [],
  currency,
  isLoading,
  labels,
  markerGroups = [],
  onMarkerSelect,
  scopeLabel = null,
  series,
}: {
  activeMarkerId?: string | null;
  buckets?: GroupedTrendBucket[];
  currency?: string;
  isLoading?: boolean;
  labels: string[];
  markerGroups?: ReportChartChangeMarkerGroup[];
  onMarkerSelect?: (groupId: string) => void;
  scopeLabel?: string | null;
  series: ReportLineSeries[];
}) {
  const hoverResetKey = labels.join('|');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(labels.length > 0 ? labels.length - 1 : null);

  useEffect(() => {
    setHoveredIndex(labels.length > 0 ? labels.length - 1 : null);
  }, [hoverResetKey, labels.length]);

  if (isLoading) {
    return (
      <div className="overview-chart-shell overview-chart-shell--loading">
        <div className="overview-chart-loading__status">
          <span className="overview-chart-loading__pill">Building report trend</span>
          <span className="overview-chart-loading__hint">Crunching campaign data across the selected range.</span>
        </div>
        <svg className="overview-chart overview-chart--skeleton" viewBox="0 0 960 320">
          <line className="overview-chart__axis" x1="32" x2="928" y1="264" y2="264" />
          <path className="overview-chart-loading__line overview-chart-loading__line--primary" d="M 32 218 C 112 204, 194 186, 276 164 S 438 118, 530 146 S 702 208, 786 170 S 890 112, 928 92" />
          <path className="overview-chart-loading__line overview-chart-loading__line--secondary" d="M 32 142 C 110 130, 188 110, 270 118 S 432 188, 516 178 S 702 102, 812 138 S 894 202, 928 214" />
        </svg>
      </div>
    );
  }

  if (labels.length === 0) {
    return <EmptyReportVisualState message="No time-series data for the selected range yet." />;
  }

  const items = buildMetricChartItems(series);

  if (items.length === 0) {
    return <EmptyReportVisualState message="Select at least one metric to compare over time." />;
  }

  if (items.every((item) => !item.scale.hasValues)) {
    return <EmptyReportVisualState message="Selected metrics do not have chartable values for this range." />;
  }

  const width = 960;
  const height = 320;
  const padding = { top: 24, right: 24, bottom: 44, left: 36 };
  const plotTop = padding.top;
  const plotBottom = height - padding.bottom;
  const labelIndices = getTrendChartLabelIndices(labels.length);
  const activeBucket = hoveredIndex !== null ? buckets[hoveredIndex] || null : null;
  const activeLabel = hoveredIndex !== null ? labels[hoveredIndex] || 'Selected date' : 'Selected date';
  const activeTitle = activeBucket
    ? formatReportDateRange(activeBucket.startDate, activeBucket.endDate, activeLabel)
    : activeLabel;
  const crosshairX = hoveredIndex !== null
    ? getTrendChartPointX(hoveredIndex, labels.length, width, padding.left, padding.right)
    : null;
  const barWidth = getBarWidth(labels, width, padding.left, padding.right);
  const barItems = items.filter((item) => item.visualType === 'bar' && item.scale.hasValues);
  const chartItems = [...items]
    .filter((item) => item.scale.hasValues)
    .sort((left, right) => visualRenderOrder[left.visualType] - visualRenderOrder[right.visualType]);

  function renderMetricItem(item: MetricChartItem) {
    const points = getPlotPoints(item.entry.values, labels, item.scale, plotTop, plotBottom, width, padding.left, padding.right);
    const linePath = buildTrendChartLinePath(points);
    const baselineY = getPlotY(0, item.scale, plotTop, plotBottom);
    const isDashedLine = item.visualType === 'dashedLine';

    if (item.visualType === 'bar') {
      const barIndex = Math.max(0, barItems.findIndex((barItem) => barItem.entry.id === item.entry.id));
      const itemBarWidth = barItems.length > 1 ? Math.max(6, (barWidth - (barItems.length - 1) * 3) / barItems.length) : barWidth;
      const barOffset = barItems.length > 1 ? (barIndex - (barItems.length - 1) / 2) * (itemBarWidth + 3) : 0;

      return (
        <g className="multi-metric-chart__metric" data-metric={item.metric} data-visual={item.visualType} key={item.entry.id}>
          {item.entry.values.map((value, index) => {
            if (!isFiniteNumber(value)) {
              return null;
            }

            const x = getTrendChartPointX(index, labels.length, width, padding.left, padding.right) + barOffset;
            const valueY = getPlotY(value, item.scale, plotTop, plotBottom);
            const y = Math.min(valueY, baselineY);
            const heightValue = Math.max(1, Math.abs(baselineY - valueY));

            return (
              <rect
                className="multi-metric-chart__bar"
                fill={item.entry.color}
                height={heightValue}
                key={`${item.entry.id}-${index}`}
                rx="4"
                width={itemBarWidth}
                x={x - itemBarWidth / 2}
                y={y}
              >
                <title>{getShapeTitle(`${item.entry.label} ${labels[index]}`, formatMetricValue(item.metric, value, currency))}</title>
              </rect>
            );
          })}
        </g>
      );
    }

    if (item.visualType === 'area') {
      return (
        <g className="multi-metric-chart__metric" data-metric={item.metric} data-visual={item.visualType} key={item.entry.id}>
          <path className="multi-metric-chart__area-fill" d={buildMetricAreaPath(points, baselineY)} fill={item.entry.color} />
          {linePath ? <path className="multi-metric-chart__area-line" d={linePath} stroke={item.entry.color} /> : null}
        </g>
      );
    }

    return (
      <g className="multi-metric-chart__metric" data-metric={item.metric} data-visual={item.visualType} key={item.entry.id}>
        {linePath ? <path className={`multi-metric-chart__line${isDashedLine ? ' multi-metric-chart__line--dashed' : ''}`} d={linePath} stroke={item.entry.color} strokeDasharray={isDashedLine ? '7 6' : undefined} /> : null}
      </g>
    );
  }

  return (
    <div className="multi-metric-chart">
      <div aria-label="Selected period metric values" className="multi-metric-chart__summary">
        <div className="multi-metric-chart__summary-date">
          <span>Date</span>
          <strong>{activeTitle}</strong>
          {scopeLabel ? <em>{scopeLabel}</em> : null}
        </div>
        {items.map((item) => {
          const activeValue = hoveredIndex !== null ? item.entry.values[hoveredIndex] ?? null : null;
          return (
            <div className="multi-metric-chart__summary-item" key={item.entry.id} style={{ '--metric-color': item.entry.color } as CSSProperties}>
              <span><i aria-hidden="true" />{item.entry.label}</span>
              <strong>{formatMetricValue(item.metric, activeValue, currency)}</strong>
            </div>
          );
        })}
      </div>
      <TrendChartCanvas
        activeMarkerId={activeMarkerId}
        containerClassName="multi-metric-chart__canvas"
        height={height}
        labels={labels}
        markerGroups={markerGroups}
        onBucketHover={(bucketIndex) => setHoveredIndex(bucketIndex)}
        onMarkerSelect={onMarkerSelect}
        padding={padding}
        svgClassName="overview-chart multi-metric-chart__svg"
        width={width}
      >
        {Array.from({ length: 4 }, (_, index) => {
          const y = plotTop + ((plotBottom - plotTop) / 3) * index;
          return <line className="multi-metric-chart__grid" key={y} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
        })}
        <line className="multi-metric-chart__axis" x1={padding.left} x2={width - padding.right} y1={plotBottom} y2={plotBottom} />
        <text className="multi-metric-chart__plot-label" x={padding.left} y={16}>Normalized per metric</text>
        {chartItems.map(renderMetricItem)}
        {crosshairX !== null ? (
          <line
            className="multi-metric-chart__crosshair"
            x1={crosshairX}
            x2={crosshairX}
            y1={plotTop}
            y2={plotBottom}
          />
        ) : null}
        {labelIndices.map((index) => (
          <text
            className="overview-chart__label"
            key={`${labels[index]}-${index}`}
            textAnchor={index === 0 ? 'start' : index === labels.length - 1 ? 'end' : 'middle'}
            x={getTrendChartPointX(index, labels.length, width, padding.left, padding.right)}
            y={height - 12}
          >
            {labels[index]}
          </text>
        ))}
      </TrendChartCanvas>
      <div className="multi-metric-chart__note">One graph with each metric scaled to its own range. Exact values stay in the labels above.</div>
    </div>
  );
}
