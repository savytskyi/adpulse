import type { CSSProperties } from 'react';
import { formatMoney, formatNumber } from '../lib/formatters';
import { InfoTooltip } from './InfoTooltip';

type MetricTrendValue = number | null | undefined;
type MetricDeltaDirection = 'higher_is_better' | 'lower_is_better' | 'directional';

function buildSmoothTrendPath(points: Array<{ x: number; y: number }>) {
  return points.reduce((path, point, index) => {
    if (index === 0) {
      return `M ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
    }

    const previous = points[index - 1];
    const controlX = previous.x + (point.x - previous.x) / 2;
    return `${path} C ${controlX.toFixed(1)} ${previous.y.toFixed(1)}, ${controlX.toFixed(1)} ${point.y.toFixed(1)}, ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }, '');
}

function buildMetricTrendPaths(values: MetricTrendValue[]) {
  const finiteValues = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (finiteValues.length < 2) {
    return null;
  }

  const width = 180;
  const height = 82;
  const padding = 8;
  const minValue = Math.min(...finiteValues);
  const maxValue = Math.max(...finiteValues);
  const range = maxValue - minValue || 1;
  const points = values
    .map((value, index) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }

      return {
        x: padding + (index / Math.max(values.length - 1, 1)) * (width - padding * 2),
        y: height - padding - ((value - minValue) / range) * (height - padding * 2),
      };
    })
    .filter((point): point is { x: number; y: number } => point !== null);

  if (points.length < 2) {
    return null;
  }

  const linePath = buildSmoothTrendPath(points);
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const baseline = height - padding;

  return {
    areaPath: `${linePath} L ${lastPoint.x.toFixed(1)} ${baseline} L ${firstPoint.x.toFixed(1)} ${baseline} Z`,
    linePath,
    viewBox: `0 0 ${width} ${height}`,
  };
}

function MetricCardTrend({ values }: { values: MetricTrendValue[] }) {
  const paths = buildMetricTrendPaths(values);
  if (!paths) {
    return null;
  }

  return (
    <svg aria-hidden="true" className="metric-card__trend" focusable="false" preserveAspectRatio="none" viewBox={paths.viewBox}>
      <path className="metric-card__trend-fill" d={paths.areaPath} />
      <path className="metric-card__trend-glow" d={paths.linePath} />
      <path className="metric-card__trend-line" d={paths.linePath} />
    </svg>
  );
}

function MetricValueArrow({ direction, tone }: { direction: 'up' | 'down' | 'right'; tone: 'positive' | 'negative' | 'neutral' }) {
  return (
    <span aria-hidden="true" className={`metric-card__value-arrow metric-card__value-arrow--${direction} metric-card__value-arrow--${tone}`}>
      <svg focusable="false" viewBox="0 0 16 16">
        <path d="M8 2.5 13.5 8h-3.4v5.5H5.9V8H2.5L8 2.5Z" />
      </svg>
    </span>
  );
}

function getArrowTone(change: number, deltaDirection: MetricDeltaDirection) {
  if (change === 0) {
    return 'neutral' as const;
  }

  if (deltaDirection === 'lower_is_better') {
    return change < 0 ? 'positive' as const : 'negative' as const;
  }

  return change > 0 ? 'positive' as const : 'negative' as const;
}

function getArrowDirection(change: number) {
  return change > 0 ? 'up' as const : change < 0 ? 'down' as const : 'right' as const;
}

export function MetricCard({
  accentColor,
  comparisonLabel = 'previous period',
  delta,
  deltaDirection = 'higher_is_better',
  detail,
  label,
  labelTooltip,
  value,
  kind = 'number',
  currency,
  loading = false,
  trendValues,
}: {
  accentColor?: string;
  comparisonLabel?: string;
  delta?: number;
  deltaDirection?: MetricDeltaDirection;
  detail?: string;
  label: string;
  labelTooltip?: string;
  value: number | null;
  kind?: 'currency' | 'number' | 'percent';
  currency?: string;
  loading?: boolean;
  trendValues?: MetricTrendValue[];
}) {
  const formattedValue =
    kind === 'currency' ? formatMoney(value, currency) : kind === 'percent' && value !== null ? `${formatNumber(value)}%` : formatNumber(value);
  const deltaTone: 'neutral' | 'positive' | 'negative' = delta === undefined || delta === 0 || deltaDirection === 'directional'
    ? 'neutral'
    : deltaDirection === 'lower_is_better'
      ? delta < 0 ? 'positive' : 'negative'
      : delta > 0 ? 'positive' : 'negative';
  const formattedDelta = delta === undefined ? null : `Overall ${delta > 0 ? '+' : ''}${formatNumber(delta)}%`;
  const arrowChange = typeof delta === 'number' ? delta : null;
  const valueArrow = typeof arrowChange === 'number'
    ? {
        direction: getArrowDirection(arrowChange),
        tone: getArrowTone(arrowChange, deltaDirection),
      }
    : null;
  const style = accentColor ? { '--metric-card-color': accentColor } as CSSProperties : undefined;

  return (
    <article aria-busy={loading || undefined} className={`metric-card${labelTooltip ? ' metric-card--has-tooltip' : ''}${loading ? ' metric-card--loading' : ''}`} style={style}>
      {!loading && trendValues ? <MetricCardTrend values={trendValues} /> : null}
      {labelTooltip ? (
        <InfoTooltip className="metric-card__label" content={labelTooltip} label={label}>
          {label}
        </InfoTooltip>
      ) : (
        <span className="metric-card__label">{label}</span>
      )}
      {loading ? (
        <>
          <div aria-hidden="true" className="metric-card__value metric-card__value--loading">
            <div className="loading-skeleton loading-skeleton--value" />
          </div>
          <div aria-hidden="true" className="metric-card__detail metric-card__detail--loading loading-skeleton loading-skeleton--detail" />
        </>
      ) : (
        <>
          <div className="metric-card__value">
            <strong>{formattedValue}</strong>
            {valueArrow ? <MetricValueArrow direction={valueArrow.direction} tone={valueArrow.tone} /> : null}
          </div>
          {formattedDelta ? <div className={`metric-card__delta metric-card__delta--${deltaTone}`}>{formattedDelta} vs {comparisonLabel}</div> : null}
          {detail ? <div className="metric-card__detail">{detail}</div> : null}
        </>
      )}
    </article>
  );
}
