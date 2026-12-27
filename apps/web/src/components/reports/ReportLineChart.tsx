import { useEffect, useState } from 'react';
import type { IconType } from 'react-icons';
import { LuCircleCheck, LuCircleDollarSign, LuEye, LuMousePointerClick } from 'react-icons/lu';
import {
  buildTrendChartLinePath,
  getTrendChartLabelIndices,
  getTrendChartPointX,
  TrendChartCanvas,
} from '../charts/TrendChart';
import { ChartSkeleton } from '../LoadingSkeleton';
import { TrendChartTooltip } from '../charts/TrendChartTooltip';
import { formatReportDateRange } from '../../lib/reportDateRange';
import {
  buildReportTooltipStats,
  EmptyReportVisualState,
  formatCountLabel,
  formatMetricValue,
  getReportMetricLabel,
  getReportColorStyle,
  type ReportLineChartProps,
} from './ReportVisualsUtils';

export function ReportLineChart({
  activeMarkerId = null,
  buckets = [],
  comparisonLabel = 'Previous period',
  currency,
  isLoading,
  labels,
  markerGroups = [],
  metric,
  metricLabelOverrides,
  normalizeSeries = false,
  onBucketSelect,
  onMarkerSelect,
  scopeLabel = null,
  series,
  showComparison,
  summaryVariant = 'default',
}: ReportLineChartProps) {
  const hoverResetKey = labels.join('|');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(labels.length > 0 ? labels.length - 1 : null);

  useEffect(() => {
    setHoveredIndex(labels.length > 0 ? labels.length - 1 : null);
  }, [hoverResetKey, labels.length]);

  if (isLoading) {
    return <ChartSkeleton ariaLabel="Loading report trend" />;
  }

  if (labels.length === 0 || series.length === 0) {
    return <EmptyReportVisualState message="No time-series data for the selected range yet." />;
  }

  const allValues = series.flatMap((entry) => [
    ...entry.values.filter((value): value is number => value !== null && value !== undefined),
    ...(showComparison ? entry.comparisonValues?.filter((value): value is number => value !== null && value !== undefined) || [] : []),
  ]);

  if (allValues.length === 0) {
    return <EmptyReportVisualState message={normalizeSeries ? 'Select at least one metric with chartable values for this range.' : 'The selected metric does not have chartable values in this range.'} />;
  }

  const width = 960;
  const height = 320;
  const padding = { top: 20, right: 24, bottom: 48, left: 24 };
  const innerHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(...allValues, 0);
  const safeMax = maxValue <= 0 ? 1 : maxValue * 1.08;
  const labelIndices = getTrendChartLabelIndices(labels.length);

  const activeBucket = hoveredIndex !== null ? buckets[hoveredIndex] || null : null;
  const activeLabel = hoveredIndex !== null ? labels[hoveredIndex] || 'Selected date' : 'Selected date';
  const tooltipTitle = activeBucket
    ? formatReportDateRange(activeBucket.startDate, activeBucket.endDate, activeLabel)
    : activeLabel;
  const tooltipSubtitle = activeBucket
    ? [
        `${formatCountLabel(activeBucket.rows.length)} in view`,
        scopeLabel,
      ].filter(Boolean).join(' · ')
    : scopeLabel;
  const tooltipRows = hoveredIndex !== null
    ? series.map((entry) => ({
        id: entry.id,
        label: entry.label,
        color: entry.color,
        value: formatMetricValue(entry.metric || metric, entry.values[hoveredIndex] ?? null, currency),
        comparison: showComparison
          ? {
              label: comparisonLabel,
              value: formatMetricValue(entry.metric || metric, entry.comparisonValues?.[hoveredIndex] ?? null, currency),
            }
          : null,
      }))
    : [];
  const metricLabel = getReportMetricLabel(metric, metricLabelOverrides);
  const conversionLabel = getReportMetricLabel('conversions', metricLabelOverrides);
  const tooltipStats = activeBucket ? buildReportTooltipStats(metric, activeBucket, currency, metricLabelOverrides) : [];
  const showMainTrendRibbon = summaryVariant === 'mainTrend';
  const mainTrendRibbonItems: Array<{ id: string; label: string; value: string; icon: IconType }> = activeBucket ? [
    { id: 'total', label: 'Total', value: formatMetricValue(metric, activeBucket.summary[metric], currency), icon: LuCircleDollarSign },
    { id: 'impressions', label: 'Impressions', value: formatMetricValue('impressions', activeBucket.summary.impressions, currency), icon: LuEye },
    { id: 'clicks', label: 'Clicks', value: formatMetricValue('clicks', activeBucket.summary.clicks, currency), icon: LuMousePointerClick },
    { id: 'conversions', label: conversionLabel, value: formatMetricValue('conversions', activeBucket.summary.conversions, currency), icon: LuCircleCheck },
  ] : [
    { id: 'total', label: 'Total', value: 'n/a', icon: LuCircleDollarSign },
    { id: 'impressions', label: 'Impressions', value: 'n/a', icon: LuEye },
    { id: 'clicks', label: 'Clicks', value: 'n/a', icon: LuMousePointerClick },
    { id: 'conversions', label: conversionLabel, value: 'n/a', icon: LuCircleCheck },
  ];
  const chartLegend = (
    <div className="report-chart-legend">
      {series.map((entry) => (
        <div className="report-chart-legend__item" key={entry.id}>
          <span className="report-chart-legend__swatch" style={getReportColorStyle(entry.color)} />
          <span>{entry.label}</span>
        </div>
      ))}
      {showComparison ? <span className="report-chart-legend__comparison">{comparisonLabel}</span> : null}
    </div>
  );
  const mainTrendRibbon = showMainTrendRibbon ? (
    <div className="report-line-chart__kpi-ribbon">
      <div className="report-line-chart__kpi-date">
        <span>Date</span>
        <strong>{tooltipTitle}</strong>
        {tooltipSubtitle ? <em>{tooltipSubtitle}</em> : null}
      </div>
      {mainTrendRibbonItems.map((item) => {
        const ItemIcon = item.icon;

        return (
          <div className="report-line-chart__kpi-item" key={item.id}>
            <span aria-hidden="true" className="report-line-chart__kpi-icon"><ItemIcon /></span>
            <span className="report-line-chart__kpi-copy">
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div className="report-line-chart">
      {showMainTrendRibbon ? null : chartLegend}
      {showMainTrendRibbon ? null : (
        <TrendChartTooltip
          action={hoveredIndex !== null && onBucketSelect
            ? {
                label: `Log change for ${tooltipTitle}`,
                onClick: () => onBucketSelect(hoveredIndex),
              }
            : null}
          rows={tooltipRows}
          stats={tooltipStats}
          subtitle={tooltipSubtitle}
          title={tooltipTitle}
        />
      )}
      {mainTrendRibbon}
      <TrendChartCanvas
        activeMarkerId={activeMarkerId}
        containerClassName="report-line-chart__canvas"
        height={height}
        labels={labels}
        markerGroups={markerGroups}
        onBucketHover={(bucketIndex) => setHoveredIndex(bucketIndex)}
        onBucketSelect={onBucketSelect}
        onMarkerSelect={onMarkerSelect}
        padding={padding}
        svgClassName="overview-chart"
        width={width}
      >
        {Array.from({ length: 4 }, (_, index) => {
          const y = padding.top + (innerHeight / 3) * index;
          return <line className="overview-chart__grid" key={y} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
        })}
        <line className="overview-chart__axis" x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} />
        {series.map((entry) => {
          const entryValues = normalizeSeries
            ? [
                ...entry.values.filter((value): value is number => value !== null && value !== undefined),
                ...(showComparison ? entry.comparisonValues?.filter((value): value is number => value !== null && value !== undefined) || [] : []),
              ]
            : [];
          const entryMax = normalizeSeries ? Math.max(...entryValues, 0) : safeMax;
          const entrySafeMax = normalizeSeries && entryMax > 0 ? entryMax * 1.08 : safeMax;
          const points = entry.values.map((value, index) => {
            if (value === null || value === undefined) {
              return null;
            }

            return {
              x: getTrendChartPointX(index, labels.length, width, padding.left, padding.right),
              y: padding.top + innerHeight - (value / entrySafeMax) * innerHeight,
            };
          });

          return (
            <path
              d={buildTrendChartLinePath(points)}
              fill="none"
              key={entry.id}
              stroke={entry.color}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="3"
              style={{ filter: `drop-shadow(0 0 8px ${entry.color}66)` }}
            />
          );
        })}
        {showComparison ? series.map((entry) => {
          const entryValues = normalizeSeries
            ? [
                ...entry.values.filter((value): value is number => value !== null && value !== undefined),
                ...(entry.comparisonValues?.filter((value): value is number => value !== null && value !== undefined) || []),
              ]
            : [];
          const entryMax = normalizeSeries ? Math.max(...entryValues, 0) : safeMax;
          const entrySafeMax = normalizeSeries && entryMax > 0 ? entryMax * 1.08 : safeMax;
          const values = labels.map((_, index) => entry.comparisonValues?.[index] ?? null);
          const points = values.map((value, index) => {
            if (value === null || value === undefined) {
              return null;
            }

            return {
              x: getTrendChartPointX(index, labels.length, width, padding.left, padding.right),
              y: padding.top + innerHeight - (value / entrySafeMax) * innerHeight,
            };
          });

          return (
            <path
              d={buildTrendChartLinePath(points)}
              fill="none"
              key={`${entry.id}-comparison`}
              stroke={entry.color}
              strokeDasharray="8 6"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity="0.55"
              strokeWidth="2"
            />
          );
        }) : null}
        {hoveredIndex !== null ? (
          <line
            className="overview-chart__crosshair"
            x1={getTrendChartPointX(hoveredIndex, labels.length, width, padding.left, padding.right)}
            x2={getTrendChartPointX(hoveredIndex, labels.length, width, padding.left, padding.right)}
            y1={padding.top}
            y2={height - padding.bottom}
          />
        ) : null}
        {series.map((entry) => {
          const value = hoveredIndex !== null ? entry.values[hoveredIndex] ?? null : null;
          if (value === null || hoveredIndex === null) {
            return null;
          }

          return (
            <circle
              cx={getTrendChartPointX(hoveredIndex, labels.length, width, padding.left, padding.right)}
              cy={padding.top + innerHeight - (value / safeMax) * innerHeight}
              fill={entry.color}
              key={`${entry.id}-point`}
              r="4.5"
              stroke="#07111f"
              strokeWidth="2"
            />
          );
        })}
        {showComparison ? series.map((entry) => {
          const value = hoveredIndex !== null ? entry.comparisonValues?.[hoveredIndex] ?? null : null;
          if (value === null || hoveredIndex === null) {
            return null;
          }

          return (
            <circle
              cx={getTrendChartPointX(hoveredIndex, labels.length, width, padding.left, padding.right)}
              cy={padding.top + innerHeight - (value / safeMax) * innerHeight}
              fill="#07111f"
              key={`${entry.id}-comparison-point`}
              r="3.5"
              stroke={entry.color}
              strokeOpacity="0.7"
              strokeWidth="2"
            />
          );
        }) : null}
        {labelIndices.map((index) => (
          <text
            className="overview-chart__label"
            key={`${labels[index]}-${index}`}
            textAnchor={index === 0 ? 'start' : index === labels.length - 1 ? 'end' : 'middle'}
            x={getTrendChartPointX(index, labels.length, width, padding.left, padding.right)}
            y={height - 18}
          >
            {labels[index]}
          </text>
        ))}
      </TrendChartCanvas>
      {showMainTrendRibbon ? chartLegend : null}
      <div className="report-chart-footer muted-text">
        {metricLabel} • {formatMetricValue(metric, maxValue, currency)} max in view
      </div>
    </div>
  );
}
