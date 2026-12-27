import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  buildTrendChartLinePath,
  getTrendChartGroupedBarLayout,
  getTrendChartLabelIndices,
  getTrendChartPointX,
  TrendChartCanvas,
} from '../../charts/TrendChart';
import { TrendChartTooltip } from '../../charts/TrendChartTooltip';
import { formatAxisDate, formatCount } from '../../../lib/formatters';
import { audienceMovementColors } from '../../../lib/dataTypePalette';
import { formatReportDateLabel } from '../../../lib/reportDateRange';
import type { FunnelDailyRow } from '../../../services/reports/funnelImpactModels';

function EmptyState({ message }: { message: string }) {
  return <div className="overview-chart overview-chart--empty">{message}</div>;
}

export function FunnelAcquisitionChurnChart({
  compact = false,
  daily,
  hasAudienceData,
}: {
  compact?: boolean;
  daily: FunnelDailyRow[];
  hasAudienceData: boolean;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(daily.length > 0 ? daily.length - 1 : null);
  const dates = useMemo(() => daily.map((row) => row.date), [daily]);
  const labels = useMemo(() => dates.map((date) => formatAxisDate(date)), [dates]);
  const hoverResetKey = dates.join('|');

  useEffect(() => {
    setHoveredIndex(daily.length > 0 ? daily.length - 1 : null);
  }, [daily.length, hoverResetKey]);

  if (daily.length === 0) {
    return <EmptyState message="No audience acquisition and churn data is available for this range yet." />;
  }

  if (!hasAudienceData) {
    return <EmptyState message="Audience movement is unavailable for part or all of this range." />;
  }

  const newAudienceValues = daily.map((row) => row.newAudience);
  const lossValues = daily.map((row) => -row.audienceLoss);
  const netValues = daily.map((row) => row.netAudienceChange);
  const allValues = [...newAudienceValues, ...lossValues, ...netValues];

  if (allValues.every((value) => value === 0)) {
    return <EmptyState message="No new audience or audience loss was recorded in this range." />;
  }

  const width = 960;
  const height = compact ? 236 : 280;
  const padding = compact
    ? { top: 16, right: 24, bottom: 42, left: 28 }
    : { top: 20, right: 24, bottom: 48, left: 24 };
  const innerHeight = height - padding.top - padding.bottom;
  const minValue = Math.min(0, ...allValues);
  const maxValue = Math.max(0, ...allValues);
  const safeRange = maxValue === minValue ? 1 : maxValue - minValue;
  const zeroY = padding.top + innerHeight - ((0 - minValue) / safeRange) * innerHeight;
  const labelIndices = getTrendChartLabelIndices(labels.length);
  const activeIndex = hoveredIndex === null ? Math.max(daily.length - 1, 0) : hoveredIndex;
  const availableWidth = width - padding.left - padding.right;
  const bucketWidth = dates.length <= 1 ? availableWidth * 0.4 : availableWidth / Math.max(dates.length - 1, 1);
  const { barGap, barWidth } = getTrendChartGroupedBarLayout(bucketWidth, 2, {
    maxBarWidth: 30,
    maxGroupWidth: 68,
  });
  const series = [
    { id: 'newAudience', label: 'New audience', color: audienceMovementColors.newAudience },
    { id: 'audienceLoss', label: 'Audience loss', color: audienceMovementColors.audienceLoss },
    { id: 'netAudienceChange', label: 'Net audience change', color: audienceMovementColors.netAudienceChange },
  ];
  const tooltipRows = [
    {
      id: 'newAudience',
      label: 'New audience',
      value: formatCount(daily[activeIndex]?.newAudience ?? null, 0),
      color: audienceMovementColors.newAudience,
    },
    {
      id: 'audienceLoss',
      label: 'Audience loss',
      value: formatCount(daily[activeIndex]?.audienceLoss ?? null, 0),
      color: audienceMovementColors.audienceLoss,
    },
    {
      id: 'netAudienceChange',
      label: 'Net audience change',
      value: formatCount(daily[activeIndex]?.netAudienceChange ?? null, 0),
      color: audienceMovementColors.netAudienceChange,
    },
  ];
  const netLinePoints = netValues.map((value, index) => ({
    x: getTrendChartPointX(index, dates.length, width, padding.left, padding.right),
    y: padding.top + innerHeight - ((value - minValue) / safeRange) * innerHeight,
  }));

  const chartClassName = ['report-line-chart funnel-impact-chart funnel-acquisition-churn-chart', compact ? 'funnel-acquisition-churn-chart--compact' : null].filter(Boolean).join(' ');

  return (
    <div className={chartClassName}>
      <div className="section-header">
        <div>
          <h4>Acquisition vs Churn</h4>
          <p>New audience is plotted above zero, audience loss below zero, and net change as a line.</p>
        </div>
      </div>

      <div className="report-chart-legend audience-growth-vs-spend-chart__legend">
        {series.map((item) => (
          <div className="report-chart-legend__item" key={item.id}>
            <span className="report-chart-legend__swatch" style={{ '--report-color': item.color } as CSSProperties} />
            <span>{item.label}</span>
          </div>
        ))}
      </div>

      <TrendChartTooltip
        rows={tooltipRows}
        subtitle="Audience movement is directional and may combine exact joins with inferred loss from audience snapshots."
        title={dates[activeIndex] ? formatReportDateLabel(dates[activeIndex]) : 'Selected date'}
      />

      <TrendChartCanvas
        containerClassName="report-line-chart__canvas"
        height={height}
        labels={labels}
        onBucketHover={(bucketIndex) => setHoveredIndex(bucketIndex)}
        padding={padding}
        svgClassName="overview-chart"
        width={width}
      >
        {Array.from({ length: 4 }, (_, index) => {
          const y = padding.top + (innerHeight / 3) * index;
          return <line className="overview-chart__grid" key={y} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
        })}
        <line className="overview-chart__axis" x1={padding.left} x2={width - padding.right} y1={zeroY} y2={zeroY} />
        {daily.flatMap((row, index) => {
          const x = getTrendChartPointX(index, dates.length, width, padding.left, padding.right);
          const newY = padding.top + innerHeight - ((row.newAudience - minValue) / safeRange) * innerHeight;
          const lossY = padding.top + innerHeight - ((-row.audienceLoss - minValue) / safeRange) * innerHeight;
          const newBarHeight = row.newAudience === 0 ? 0 : Math.max(Math.abs(zeroY - newY), 4);
          const lossBarHeight = row.audienceLoss === 0 ? 0 : Math.max(Math.abs(zeroY - lossY), 4);
          const isActive = hoveredIndex === index;

          return [
            <rect
              data-series-id="newAudience"
              data-series-role="bar"
              fill={audienceMovementColors.newAudience}
              height={newBarHeight}
              key={`new:${row.date}`}
              opacity={isActive ? 0.9 : 0.64}
              rx="6"
              width={barWidth}
              x={x - barWidth - barGap / 2}
              y={newBarHeight === 0 ? zeroY : zeroY - newBarHeight}
            />,
            <rect
              data-series-id="audienceLoss"
              data-series-role="bar"
              fill={audienceMovementColors.audienceLoss}
              height={lossBarHeight}
              key={`loss:${row.date}`}
              opacity={isActive ? 0.9 : 0.64}
              rx="6"
              width={barWidth}
              x={x + barGap / 2}
              y={zeroY}
            />,
          ];
        })}
        <path
          data-series-id="netAudienceChange"
          data-series-role="line"
          d={buildTrendChartLinePath(netLinePoints)}
          fill="none"
          stroke={audienceMovementColors.netAudienceChange}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3"
        />
        {hoveredIndex !== null ? (
          <circle
            cx={getTrendChartPointX(hoveredIndex, dates.length, width, padding.left, padding.right)}
            cy={padding.top + innerHeight - (((daily[hoveredIndex]?.netAudienceChange ?? 0) - minValue) / safeRange) * innerHeight}
            fill={audienceMovementColors.netAudienceChange}
            r="4.5"
            stroke="#07111f"
            strokeWidth="2"
          />
        ) : null}
        {hoveredIndex !== null ? (
          <line
            className="overview-chart__crosshair"
            x1={getTrendChartPointX(hoveredIndex, dates.length, width, padding.left, padding.right)}
            x2={getTrendChartPointX(hoveredIndex, dates.length, width, padding.left, padding.right)}
            y1={padding.top}
            y2={height - padding.bottom}
          />
        ) : null}
        {labelIndices.map((index) => (
          <text
            className="overview-chart__label"
            key={`${dates[index]}-${index}`}
            textAnchor={index === 0 ? 'start' : index === labels.length - 1 ? 'end' : 'middle'}
            x={getTrendChartPointX(index, dates.length, width, padding.left, padding.right)}
            y={height - 18}
          >
            {labels[index]}
          </text>
        ))}
      </TrendChartCanvas>
    </div>
  );
}
