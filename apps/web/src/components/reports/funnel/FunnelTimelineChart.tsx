import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  buildTrendChartLinePath,
  getTrendChartBucketRect,
  getTrendChartGroupedBarLayout,
  getTrendChartLabelIndices,
  getTrendChartPointX,
  TrendChartCanvas,
} from '../../charts/TrendChart';
import { ChartSkeleton } from '../../LoadingSkeleton';
import { TrendChartTooltip } from '../../charts/TrendChartTooltip';
import { formatAxisDate, formatAxisMoney, formatCount, formatMoney } from '../../../lib/formatters';
import { appDataTypePalette, metricColors } from '../../../lib/dataTypePalette';
import { formatReportDateLabel } from '../../../lib/reportDateRange';
import type { AudienceCalculationMode, FunnelDailyRow, FunnelImpactResponse } from '../../../services/reports/funnelImpactModels';
import { funnelLagDays } from '../../../services/reports/funnelLagService';
import { defaultAudienceCalculationMode, getAudienceCalculationCopy, readAudienceMovement } from '../../../services/reports/funnelAudienceCalculation';

type TimelineSeriesDefinition = {
  color: string;
  display: 'bar' | 'line';
  id: 'spend' | 'audience' | 'netRevenue' | 'paymentsCount';
  kind: 'count' | 'currency';
  label: string;
  values: Array<number | null>;
};

type TimelineAxisScale = {
  maxValue: number;
  minValue: number;
  range: number;
  zeroY: number;
};

type TimelineAxisLabel = {
  label: string;
  top: string;
};

const movingAverageWindowDays = 10;

function EmptyState({ message }: { message: string }) {
  return <div className="overview-chart overview-chart--empty">{message}</div>;
}

function formatSeriesValue(kind: TimelineSeriesDefinition['kind'], value: number | null, currency?: string) {
  return kind === 'currency' ? formatMoney(value, currency) : formatCount(value, 0);
}

function formatAxisTick(kind: TimelineSeriesDefinition['kind'] | 'normalized', value: number, currency?: string) {
  if (kind === 'normalized') {
    return `${Math.round(value)}%`;
  }

  if (kind === 'currency') {
    return formatAxisMoney(value, currency);
  }

  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Math.abs(value) >= 100 ? 1 : 0,
    notation: 'compact',
  }).format(value);
}

function buildTimelineAxisScale(values: number[], padding: { top: number; bottom: number }, height: number): TimelineAxisScale {
  const innerHeight = height - padding.top - padding.bottom;
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(0, ...values) || 1;
  const range = maxValue === minValue ? 1 : maxValue - minValue;
  const zeroY = padding.top + innerHeight - ((0 - minValue) / range) * innerHeight;

  return { maxValue, minValue, range, zeroY };
}

function getTimelineY(value: number, axis: TimelineAxisScale, padding: { top: number; bottom: number }, height: number) {
  const innerHeight = height - padding.top - padding.bottom;
  return padding.top + innerHeight - ((value - axis.minValue) / axis.range) * innerHeight;
}

function buildAxisTicks(axis: TimelineAxisScale) {
  return [0, 0.5, 1].map((ratio) => axis.maxValue - axis.range * ratio);
}

function buildTimelineAxisLabels(axis: TimelineAxisScale, kind: TimelineSeriesDefinition['kind'] | 'normalized', height: number, padding: { top: number; bottom: number }, currency?: string): TimelineAxisLabel[] {
  return buildAxisTicks(axis).map((tick) => ({
    label: formatAxisTick(kind, tick, currency),
    top: `${(getTimelineY(tick, axis, padding, height) / height) * 100}%`,
  }));
}

function buildValueNormalizer(values: Array<number | null>) {
  const validValues = values.filter((value): value is number => value !== null);

  if (validValues.length === 0) {
    return (value: number | null) => value;
  }

  const minValue = Math.min(...validValues);
  const maxValue = Math.max(...validValues);
  const range = maxValue - minValue;

  if (range === 0) {
    return (value: number | null) => (value === null ? null : 50);
  }

  return (value: number | null) => (value === null ? null : ((value - minValue) / range) * 100);
}

function buildMovingAverage(values: Array<number | null>, windowSize: number) {
  return values.map((_, index) => {
    const windowValues = values
      .slice(Math.max(0, index - windowSize + 1), index + 1)
      .filter((value): value is number => value !== null);

    if (windowValues.length === 0) {
      return null;
    }

    return windowValues.reduce((sum, value) => sum + value, 0) / windowValues.length;
  });
}

function shiftValues(values: Array<number | null>, lagDays: number) {
  if (lagDays === 0) {
    return values;
  }

  return values.map((_, index) => values[index + lagDays] ?? null);
}

export function FunnelTimelineChart({
  audienceCalculationMode = defaultAudienceCalculationMode,
  bestLag,
  currency,
  daily,
  hasPaymentsData,
  hasSignalsData,
  hasAudienceData,
  isLoading,
}: {
  audienceCalculationMode?: AudienceCalculationMode;
  bestLag?: FunnelImpactResponse['bestLag'];
  currency?: string;
  daily: FunnelDailyRow[];
  hasPaymentsData: boolean;
  hasSignalsData: boolean;
  hasAudienceData: boolean;
  isLoading: boolean;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(daily.length > 0 ? daily.length - 1 : null);
  const [normalizeSeries, setNormalizeSeries] = useState(false);
  const [paymentLagDays, setPaymentLagDays] = useState(0);
  const [showMovingAverage, setShowMovingAverage] = useState(false);
  const [visibleSeries, setVisibleSeries] = useState<Record<TimelineSeriesDefinition['id'], boolean>>({
    spend: true,
    audience: true,
    netRevenue: true,
    paymentsCount: true,
  });
  const dates = useMemo(() => daily.map((row) => row.date), [daily]);
  const labels = useMemo(() => dates.map((date) => formatAxisDate(date)), [dates]);
  const hoverResetKey = dates.join('|');

  useEffect(() => {
    setHoveredIndex(daily.length > 0 ? daily.length - 1 : null);
  }, [daily.length, hoverResetKey]);

  if (isLoading) {
    return <ChartSkeleton ariaLabel="Loading business impact timeline" />;
  }

  if (daily.length === 0) {
    return <EmptyState message="No daily business-impact data is available for this range yet." />;
  }

  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const audienceLabel = audienceCalculationCopy.chartLabel;
  const audienceValues = daily.map((row) => readAudienceMovement(row, audienceCalculationMode === 'new_audience' ? 'newAudience' : 'netAudienceChange'));
  const baseSeries: TimelineSeriesDefinition[] = [
    {
      id: 'spend',
      label: 'Ad spend',
      color: metricColors.spend,
      display: 'bar',
      kind: 'currency',
      values: hasSignalsData ? daily.map((row) => row.spend) : daily.map(() => null),
    },
    {
      id: 'audience',
      label: audienceLabel,
      color: appDataTypePalette.audience.base,
      display: 'line',
      kind: 'count',
      values: hasSignalsData && hasAudienceData ? audienceValues : daily.map(() => null),
    },
    {
      id: 'netRevenue',
      label: paymentLagDays > 0 ? `Net received (+${paymentLagDays}d)` : 'Net received',
      color: appDataTypePalette.sales.accent,
      display: 'bar',
      kind: 'currency',
      values: hasPaymentsData ? shiftValues(daily.map((row) => row.cashMeasured === false ? null : row.netRevenue), paymentLagDays) : daily.map(() => null),
    },
    {
      id: 'paymentsCount',
      label: paymentLagDays > 0 ? `Payments # (+${paymentLagDays}d)` : 'Payments #',
      color: appDataTypePalette.sales.base,
      display: 'line',
      kind: 'count',
      values: hasPaymentsData ? shiftValues(daily.map((row) => row.cashMeasured === false ? null : row.paymentsCount), paymentLagDays) : daily.map(() => null),
    },
  ];
  const plottedSeries = baseSeries
    .filter((series) => visibleSeries[series.id])
    .map((series) => {
      const rawMovingAverageValues = showMovingAverage && series.display === 'bar'
        ? buildMovingAverage(series.values, movingAverageWindowDays)
        : null;
      const normalizeValue = normalizeSeries
        ? buildValueNormalizer(series.values)
        : (value: number | null) => value;

      return {
        ...series,
        plottedValues: series.values.map((value) => normalizeValue(value)),
        plottedMovingAverageValues: rawMovingAverageValues?.map((value) => normalizeValue(value)) ?? null,
        rawMovingAverageValues,
      };
    });
  const allValues = plottedSeries.flatMap((series) => ([
    ...series.plottedValues,
    ...(series.plottedMovingAverageValues ?? []),
  ].filter((value): value is number => value !== null)));

  if (plottedSeries.length === 0) {
    return <EmptyState message="Select at least one series to compare the timeline." />;
  }

  if (allValues.length === 0) {
    return <EmptyState message="The selected business-impact series do not have chartable values in this range." />;
  }

  const width = 960;
  const height = 320;
  const padding = { top: 24, right: 24, bottom: 48, left: 24 };
  const innerHeight = height - padding.top - padding.bottom;
  const availableWidth = width - padding.left - padding.right;
  const normalizedAxis = buildTimelineAxisScale(allValues, padding, height);
  const currencyValues = plottedSeries
    .filter((series) => series.kind === 'currency')
    .flatMap((series) => ([...series.plottedValues, ...(series.plottedMovingAverageValues ?? [])].filter((value): value is number => value !== null)));
  const countValues = plottedSeries
    .filter((series) => series.kind === 'count')
    .flatMap((series) => series.plottedValues.filter((value): value is number => value !== null));
  const currencyAxis = normalizeSeries ? normalizedAxis : buildTimelineAxisScale(currencyValues, padding, height);
  const countAxis = normalizeSeries ? normalizedAxis : buildTimelineAxisScale(countValues, padding, height);
  const hasCurrencyAxis = normalizeSeries || currencyValues.length > 0;
  const hasCountAxis = !normalizeSeries && countValues.length > 0;
  const primaryAxis = hasCurrencyAxis ? currencyAxis : countAxis;
  const zeroY = primaryAxis.zeroY;
  const labelIndices = getTrendChartLabelIndices(labels.length);
  const activeIndex = hoveredIndex === null ? Math.max(daily.length - 1, 0) : hoveredIndex;
  const barSeries = plottedSeries.filter((series) => series.display === 'bar');
  const lineSeries = plottedSeries.filter((series) => series.display === 'line');
  const bucketWidth = dates.length <= 1 ? availableWidth * 0.4 : availableWidth / Math.max(dates.length - 1, 1);
  const { barGap, barWidth } = getTrendChartGroupedBarLayout(bucketWidth, barSeries.length);
  const activeBucketRect = getTrendChartBucketRect(activeIndex, dates.length, width, padding.left, padding.right);
  const tooltipRows = plottedSeries.map((series) => ({
    id: series.id,
    label: series.label,
    value: formatSeriesValue(series.kind, series.values[activeIndex] ?? null, currency),
    color: series.color,
    comparison: series.rawMovingAverageValues?.[activeIndex] === null || series.rawMovingAverageValues?.[activeIndex] === undefined
      ? null
      : {
          label: '10-day trend',
          value: formatSeriesValue(series.kind, series.rawMovingAverageValues[activeIndex] ?? null, currency),
        },
  }));
  const footerNotes = [
    normalizeSeries ? 'Normalized to compare movement shape.' : 'Raw daily values.',
    normalizeSeries ? null : 'Left axis shows money; right axis shows counts.',
    showMovingAverage ? '10-day trend lines are shown for spend and net received.' : null,
    bestLag ? `Reliable positive lag: ${bestLag.lagDays} days.` : null,
    paymentLagDays > 0 ? `Payments # shifted by ${paymentLagDays} days for visual comparison.` : 'Payments # shown on their recorded day.',
  ].filter(Boolean) as string[];
  const getSeriesAxis = (series: Pick<TimelineSeriesDefinition, 'kind'>) => {
    if (normalizeSeries) {
      return normalizedAxis;
    }

    return series.kind === 'currency' ? currencyAxis : countAxis;
  };
  const leftAxisTitle = normalizeSeries ? 'Normalized' : 'Money';
  const leftAxisLabels = hasCurrencyAxis
    ? buildTimelineAxisLabels(currencyAxis, normalizeSeries ? 'normalized' : 'currency', height, padding, currency)
    : [];
  const rightAxisLabels = hasCountAxis
    ? buildTimelineAxisLabels(countAxis, 'count', height, padding, currency)
    : [];

  return (
    <div className="report-line-chart funnel-impact-chart">
      <div className="overview-controls-row report-chart-controls funnel-impact-chart__controls">
        <div className="metric-pill-row">
          {baseSeries.map((series) => (
            <label className={`metric-pill ${visibleSeries[series.id] ? 'is-active' : ''}`} key={series.id} style={{ '--metric-color': series.color } as CSSProperties}>
              <input
                checked={visibleSeries[series.id]}
                onChange={(event) => setVisibleSeries((current) => ({
                  ...current,
                  [series.id]: event.target.checked,
                }))}
                type="checkbox"
              />
              <span>{series.label}</span>
            </label>
          ))}
        </div>
        <div className="overview-filter-row report-chart-controls__secondary">
          <label className="report-inline-toggle">
            <input checked={normalizeSeries} onChange={(event) => setNormalizeSeries(event.target.checked)} type="checkbox" />
            <span>Normalize series</span>
          </label>
          <label className="report-inline-toggle">
            <input checked={showMovingAverage} onChange={(event) => setShowMovingAverage(event.target.checked)} type="checkbox" />
            <span>Show 10-day trend (MA10)</span>
          </label>
          <label>
            Shift payments by
            <select onChange={(event) => setPaymentLagDays(Number(event.target.value))} value={paymentLagDays}>
              {funnelLagDays.map((lagDays) => (
                <option key={lagDays} value={lagDays}>{lagDays} days</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <TrendChartTooltip
        className="funnel-impact-chart__summary-ribbon"
        rows={tooltipRows}
        subtitle="Directional comparison only. This view does not provide exact attribution."
        title={dates[activeIndex] ? formatReportDateLabel(dates[activeIndex]) : 'Selected date'}
      />

      <div className="funnel-impact-chart__plot-frame">
        <div aria-hidden="true" className="funnel-impact-chart__axis-gutter funnel-impact-chart__axis-gutter--left">
          {hasCurrencyAxis ? (
            <>
              <span className="funnel-impact-chart__axis-title funnel-impact-chart__axis-title--left">{leftAxisTitle}</span>
              {leftAxisLabels.map((tick) => <span className="funnel-impact-chart__axis-label" key={`left-${tick.label}-${tick.top}`} style={{ top: tick.top }}>{tick.label}</span>)}
            </>
          ) : null}
        </div>
        <TrendChartCanvas
          containerClassName="report-line-chart__canvas funnel-impact-chart__canvas"
          height={height}
          labels={labels}
          onBucketHover={(bucketIndex) => setHoveredIndex(bucketIndex)}
          padding={padding}
          svgClassName="overview-chart"
          width={width}
        >
        <rect
          className="funnel-impact-chart__selection-band"
          data-selected-day={dates[activeIndex] || ''}
          height={innerHeight}
          rx="10"
          width={activeBucketRect.width}
          x={activeBucketRect.x}
          y={padding.top}
        />
        {Array.from({ length: 4 }, (_, index) => {
          const y = padding.top + (innerHeight / 3) * index;
          return <line className="overview-chart__grid" key={y} x1={padding.left} x2={width - padding.right} y1={y} y2={y} />;
        })}
        <line className="overview-chart__axis" x1={padding.left} x2={width - padding.right} y1={zeroY} y2={zeroY} />
        {hasCountAxis && Math.abs(countAxis.zeroY - zeroY) > 1 ? <line className="overview-chart__axis overview-chart__axis--secondary" x1={padding.left} x2={width - padding.right} y1={countAxis.zeroY} y2={countAxis.zeroY} /> : null}
        {barSeries.flatMap((series, seriesIndex) => series.plottedValues.map((value, index) => {
          if (value === null) {
            return null;
          }

          const axis = getSeriesAxis(series);
          const x = getTrendChartPointX(index, dates.length, width, padding.left, padding.right);
          const totalBarWidth = barSeries.length * barWidth + Math.max(barSeries.length - 1, 0) * barGap;
          const startX = x - totalBarWidth / 2;
          const y = getTimelineY(value, axis, padding, height);
          const rawBarHeight = Math.abs(axis.zeroY - y);
          const barHeight = value === 0 ? 0 : Math.max(rawBarHeight, 4);
          const isPositive = y <= axis.zeroY;
          const isActive = hoveredIndex === index;

          return (
            <rect
              className={`funnel-impact-chart__bar ${isActive ? 'funnel-impact-chart__bar--active' : 'funnel-impact-chart__bar--muted'}`}
              data-active={isActive ? 'true' : 'false'}
              data-date={dates[index]}
              data-series-id={series.id}
              data-series-role="bar"
              fill={series.color}
              height={barHeight}
              key={`${series.id}:${dates[index]}`}
              opacity={isActive ? 0.96 : 0.22}
              rx="6"
              stroke={isActive ? '#ffffff' : 'none'}
              strokeOpacity={isActive ? 0.58 : 0}
              strokeWidth={isActive ? 1.5 : 0}
              style={isActive ? { filter: `drop-shadow(0 0 8px ${series.color}88)` } : undefined}
              width={barWidth}
              x={startX + seriesIndex * (barWidth + barGap)}
              y={barHeight === 0 ? axis.zeroY : isPositive ? axis.zeroY - barHeight : axis.zeroY}
            />
          );
        }))}
        {showMovingAverage ? barSeries.map((series) => {
          const axis = getSeriesAxis(series);
          const points = series.plottedMovingAverageValues?.map((value, index) => {
            if (value === null) {
              return null;
            }

            return {
              x: getTrendChartPointX(index, dates.length, width, padding.left, padding.right),
              y: getTimelineY(value, axis, padding, height),
            };
          }) ?? [];

          if (points.every((point) => point === null)) {
            return null;
          }

          return (
            <path
              data-series-id={series.id}
              data-series-role="moving-average"
                d={buildTrendChartLinePath(points)}
                fill="none"
                key={`${series.id}:moving-average`}
                stroke={series.color}
                strokeDasharray="6 8"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity="0.28"
                strokeWidth="2"
                style={{ filter: `drop-shadow(0 0 6px ${series.color}55)` }}
              />
          );
        }) : null}
        {lineSeries.map((series) => {
          const axis = getSeriesAxis(series);
          const points = series.plottedValues.map((value, index) => {
            if (value === null) {
              return null;
            }

            return {
              x: getTrendChartPointX(index, dates.length, width, padding.left, padding.right),
              y: getTimelineY(value, axis, padding, height),
            };
          });

          const activeValue = hoveredIndex === null ? null : series.plottedValues[hoveredIndex] ?? null;

          return (
            <g key={series.id}>
              <path
                data-series-id={series.id}
                data-series-role="line"
                d={buildTrendChartLinePath(points)}
                fill="none"
                stroke={series.color}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="3"
                style={{ filter: `drop-shadow(0 0 8px ${series.color}66)` }}
              />
              {hoveredIndex !== null && activeValue !== null ? (
                <circle
                  cx={getTrendChartPointX(hoveredIndex, dates.length, width, padding.left, padding.right)}
                  cy={getTimelineY(activeValue, axis, padding, height)}
                  fill={series.color}
                  r="4.5"
                  stroke="#07111f"
                  strokeWidth="2"
                />
              ) : null}
            </g>
          );
        })}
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
        <div aria-hidden="true" className="funnel-impact-chart__axis-gutter funnel-impact-chart__axis-gutter--right">
          {hasCountAxis ? (
            <>
              <span className="funnel-impact-chart__axis-title funnel-impact-chart__axis-title--right">Counts</span>
              {rightAxisLabels.map((tick) => <span className="funnel-impact-chart__axis-label" key={`right-${tick.label}-${tick.top}`} style={{ top: tick.top }}>{tick.label}</span>)}
            </>
          ) : null}
        </div>
      </div>

      <div className="report-chart-footer muted-text">{footerNotes.join(' ')} Spend, audience, and payments may move together without exact attribution.</div>
    </div>
  );
}
