import { useEffect, useState, type CSSProperties } from 'react';
import { TrendChartTooltip } from '../charts/TrendChartTooltip';
import { getDataTypeColorVariant, metricDataTypes } from '../../lib/dataTypePalette';
import { formatMoney } from '../../lib/formatters';
import { getPlatformLabel } from '../../lib/reportTable';
import {
  reportMetricMeta,
  type ReportBubbleMetric,
  type ReportMetricKey,
  type ReportScatterGuide,
  type ReportScatterPoint,
  type ReportScatterYAxis,
} from '../../lib/reportsDashboard';
import {
  EmptyReportVisualState,
  formatMetricValue,
  getReportColorStyle,
  getReportMetricLabel,
  type ReportMetricLabelOverrides,
  getScatterPointQuadrant,
} from './ReportVisualsUtils';

export function ReportScatterPlot({
  bubbleMetric,
  currency,
  guide,
  metricLabelOverrides,
  points,
  yAxis,
}: {
  bubbleMetric: ReportBubbleMetric;
  currency?: string;
  guide?: ReportScatterGuide | null;
  metricLabelOverrides?: ReportMetricLabelOverrides | null;
  points: ReportScatterPoint[];
  yAxis: ReportScatterYAxis;
}) {
  const pointResetKey = points.map((point) => point.id).join('|');
  const [selectedPointId, setSelectedPointId] = useState<string | null>(points[0]?.id ?? null);
  const [hoveredPointId, setHoveredPointId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPointId((current) => {
      if (current && points.some((point) => point.id === current)) {
        return current;
      }

      return points[0]?.id ?? null;
    });
    setHoveredPointId(null);
  }, [pointResetKey, points]);

  if (points.length === 0) {
    return <EmptyReportVisualState message="Not enough campaign data to map efficiency yet." />;
  }

  const width = 960;
  const height = 320;
  const padding = { top: 18, right: 24, bottom: 44, left: 40 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const maxSpend = Math.max(...points.map((point) => point.spend), 1);
  const yValues = points.map((point) => point.y || 0);
  const maxY = Math.max(...yValues, 1);
  const maxSize = Math.max(...points.map((point) => point.size), 1);
  const platforms = Array.from(new Set(points.map((point) => point.platform)));
  const guideX = guide ? padding.left + (guide.spendPivot / maxSpend) * innerWidth : null;
  const guideY = guide ? padding.top + innerHeight - ((guide.performancePivot / maxY) * innerHeight) : null;
  const bubbleMetricLabel = getReportMetricLabel(bubbleMetric, metricLabelOverrides);
  const yAxisLabel = getReportMetricLabel(yAxis, metricLabelOverrides);
  const activePointId = hoveredPointId || selectedPointId || points[0]?.id || null;
  const bubbleColorGroup = metricDataTypes[bubbleMetric];
  const pointPositions = points.map((point, index) => ({
    point,
    color: getDataTypeColorVariant(bubbleColorGroup, index),
    x: padding.left + (point.spend / maxSpend) * innerWidth,
    y: padding.top + innerHeight - (((point.y ?? 0) / maxY) * innerHeight),
    radius: 10 + (point.size / maxSize) * 18,
  }));
  const activePointEntry = pointPositions.find((entry) => entry.point.id === activePointId) || pointPositions[0] || null;
  const activePoint = activePointEntry?.point || null;
  const activeQuadrant = activePoint ? getScatterPointQuadrant(activePoint, guide, yAxis) : null;
  const primaryTooltipMetrics = activePoint
    ? (['spend', yAxis, bubbleMetric] as ReportMetricKey[]).filter((metric, index, metrics) => metrics.indexOf(metric) === index)
    : [];
  const secondaryTooltipMetrics: ReportMetricKey[] = [
    'roas',
    'cpa',
    'costPerInstagramProfileVisit',
    'instagramProfileVisits',
    'costPerInstagramFollow',
    'instagramFollows',
    'revenue',
    'conversions',
    'ctr',
    'cpc',
    'cpm',
    'clicks',
    'impressions',
  ];
  function getActiveMetricValue(metric: ReportMetricKey) {
    if (!activePoint) {
      return null;
    }

    if (metric === yAxis) {
      return activePoint.y;
    }

    return activePoint[metric];
  }

  const tooltipMetrics = activePoint
    ? [
        ...primaryTooltipMetrics,
        ...secondaryTooltipMetrics.filter((metric) => {
          if (primaryTooltipMetrics.includes(metric)) {
            return false;
          }

          const value = getActiveMetricValue(metric);
          return value !== null && value !== undefined;
        }),
      ]
    : [];
  const tooltipRows = tooltipMetrics.map((metric) => ({
    id: metric,
    label: getReportMetricLabel(metric, metricLabelOverrides),
    color: reportMetricMeta[metric].color,
    value: formatMetricValue(metric, getActiveMetricValue(metric), currency),
  }));
  const tooltipSubtitle = activePoint
    ? [getPlatformLabel(activePoint.platform), activeQuadrant?.description].filter(Boolean).join(' · ')
    : null;

  return (
    <div className="report-scatter-layout">
      {activePoint ? (
        <TrendChartTooltip
          rows={tooltipRows}
          subtitle={tooltipSubtitle}
          title={activePoint.label}
        />
      ) : null}
      <div className="report-scatter-chart" onMouseLeave={() => setHoveredPointId(null)}>
        <svg className="overview-chart" viewBox={`0 0 ${width} ${height}`}>
          {Array.from({ length: 4 }, (_, index) => {
            const y = padding.top + (innerHeight / 3) * index;
            return <line className="overview-chart__grid" key={y} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
          })}
          <line className="overview-chart__axis" x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} />
          <line className="overview-chart__axis" x1={padding.left} x2={padding.left} y1={padding.top} y2={height - padding.bottom} />
          {guideX !== null ? <line stroke="rgba(255, 255, 255, 0.18)" strokeDasharray="8 8" x1={guideX} x2={guideX} y1={padding.top} y2={height - padding.bottom} /> : null}
          {guideY !== null ? <line stroke="rgba(255, 255, 255, 0.18)" strokeDasharray="8 8" x1={padding.left} x2={width - padding.right} y1={guideY} y2={guideY} /> : null}
          {pointPositions.map(({ point, color, x, y, radius }) => {
            const isActive = activePointId === point.id;

            return (
              <g key={point.id}>
                {isActive ? <circle cx={x} cy={y} fill="none" r={radius + 5} stroke="rgba(255, 255, 255, 0.34)" strokeWidth="2" /> : null}
                <circle cx={x} cy={y} fill={color} fillOpacity={isActive ? 0.5 : 0.32} r={radius} stroke={color} strokeWidth={isActive ? 3 : 2}>
                  <title>{`${point.label} · Spend ${formatMoney(point.spend, currency)} · ${yAxisLabel} ${formatMetricValue(yAxis, point.y, currency)} · ${bubbleMetricLabel} ${formatMetricValue(bubbleMetric, point.size, currency)}`}</title>
                </circle>
              </g>
            );
          })}
          <text className="overview-chart__label" textAnchor="start" x={padding.left} y={height - 16}>Spend</text>
          <text className="overview-chart__label" textAnchor="end" transform={`translate(16 ${padding.top}) rotate(-90)`}>{yAxisLabel}</text>
        </svg>
        {pointPositions.map(({ point, color, x, y, radius }) => {
          const hitboxSize = Math.max(36, radius * 2 + 14);

          return (
            <button
              aria-label={`Inspect campaign ${point.label}`}
              className="report-scatter-hitbox"
              key={`${point.id}-hitbox`}
              onBlur={() => setHoveredPointId((current) => current === point.id ? null : current)}
              onClick={() => {
                setHoveredPointId(point.id);
                setSelectedPointId(point.id);
              }}
              onFocus={() => setHoveredPointId(point.id)}
              onMouseEnter={() => setHoveredPointId(point.id)}
              onMouseLeave={() => setHoveredPointId((current) => current === point.id ? null : current)}
              style={{
                '--report-scatter-hitbox-color': color,
                height: `${hitboxSize}px`,
                left: `${(x / width) * 100}%`,
                top: `${(y / height) * 100}%`,
                width: `${hitboxSize}px`,
              } as CSSProperties}
              type="button"
            />
          );
        })}
      </div>
      <div className="report-chart-legend report-chart-legend--wrapped">
        <div className="report-chart-legend__item">
          <span className="report-chart-legend__swatch" style={getReportColorStyle(reportMetricMeta[bubbleMetric].color)} />
          <span>Bubble color family: {bubbleMetricLabel}</span>
        </div>
        <span className="report-chart-legend__comparison">Platforms: {platforms.map(getPlatformLabel).join(', ')}</span>
        <span className="report-chart-legend__comparison">Bubble size: {bubbleMetricLabel}</span>
      </div>
    </div>
  );
}
