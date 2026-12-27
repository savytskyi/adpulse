import { useEffect, useId, useState, type ReactNode } from 'react';
import { LuBadgeDollarSign, LuCircleDollarSign, LuCreditCard, LuUsersRound, LuWalletCards } from 'react-icons/lu';
import { MetricCardSkeletonGrid, TableSkeleton } from '../LoadingSkeleton';
import { buildTrendChartLinePath, getTrendChartBucketRect, getTrendChartLabelIndices, getTrendChartPointX } from '../charts/TrendChart';
import { TrendChartTooltip } from '../charts/TrendChartTooltip';
import { ReportSectionState } from './ReportSectionState';
import { endSentence, formatAxisDate, formatAxisMoney, formatMoney, formatNumber } from '../../lib/formatters';
import { formatReportDateLabel } from '../../lib/reportDateRange';
import { appDataTypePalette } from '../../lib/dataTypePalette';
import type { PaymentBreakdownRow, PaymentInsightItem, PaymentReportPoint, PaymentsReportResponse } from '../../lib/types';

type PaymentDeltaDirection = 'higher_is_better' | 'lower_is_better';
type PaymentMetricTone = 'blue' | 'orange' | 'purple' | 'green' | 'pink';

type PaymentContributionItem = {
  id: string;
  label: string;
  color: string;
  value: number;
  row: PaymentBreakdownRow;
};

const paymentSeriesColors = {
  gross: appDataTypePalette.adSpend.base,
  net: appDataTypePalette.audience.strong,
  refunds: '#990f3d',
  payments: appDataTypePalette.sales.base,
};

const paymentContributionColors = appDataTypePalette.sales.variants;

function hasPaymentActivity(point: PaymentReportPoint) {
  return point.paymentCount > 0 || point.refundCount > 0 || point.grossReceived !== 0 || point.refunds !== 0 || point.netReceived !== 0;
}

function hasBreakdownActivity(row: PaymentBreakdownRow) {
  return row.paymentCount > 0 || row.refundCount > 0 || row.grossReceived !== 0 || row.refunds !== 0 || row.netReceived !== 0;
}

function formatSourceAxisLabel(label: string) {
  const normalized = label.trim();

  if (normalized.length <= 12) {
    return normalized;
  }

  const compact = normalized.split(/\s+/).filter(Boolean).slice(0, 2).join(' ') || normalized;
  return compact.length <= 12 ? compact : `${compact.slice(0, 10)}...`;
}

function formatPaymentDelta(delta: number | undefined) {
  return delta === undefined ? null : `${delta > 0 ? '+' : ''}${formatNumber(delta)}%`;
}

function getPaymentDeltaTone(delta: number | undefined, direction: PaymentDeltaDirection = 'higher_is_better') {
  if (delta === undefined || delta === 0) {
    return 'neutral';
  }

  if (direction === 'lower_is_better') {
    return delta < 0 ? 'positive' : 'negative';
  }

  return delta > 0 ? 'positive' : 'negative';
}

function getPaymentSourceColor(row: PaymentBreakdownRow, index: number) {
  const label = `${row.label} ${row.sourceType || ''}`.toLowerCase();

  if (label.includes('apple')) return appDataTypePalette.sales.accent;
  if (label.includes('google')) return appDataTypePalette.sales.strong;
  if (label.includes('wayforpay')) return appDataTypePalette.sales.base;

  return paymentContributionColors[index % paymentContributionColors.length];
}

function getPaymentSourceKey(row: Pick<PaymentBreakdownRow, 'label' | 'sourceType'>) {
  return `${row.sourceType || 'source'}:${row.label}`;
}

function getPaymentSourceTone(row: PaymentBreakdownRow) {
  const label = `${row.label} ${row.sourceType || ''}`.toLowerCase();

  if (label.includes('apple')) return 'apple';
  if (label.includes('google')) return 'google';
  if (label.includes('wayforpay')) return 'wayforpay';

  return 'default';
}

function getPaymentSourceInitials(label: string) {
  const normalized = label.trim();
  const lower = normalized.toLowerCase();

  if (lower.includes('apple')) return 'AP';
  if (lower.includes('google')) return 'G';
  if (lower.includes('wayforpay')) return 'W';

  return normalized
    .split(/\s+|_|-/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'P';
}

function PaymentSummaryMetric({
  delta,
  deltaDirection = 'higher_is_better',
  icon,
  label,
  tone,
  value,
}: {
  delta?: number;
  deltaDirection?: PaymentDeltaDirection;
  icon: ReactNode;
  label: string;
  tone: PaymentMetricTone;
  value: string;
}) {
  const formattedDelta = formatPaymentDelta(delta);
  const deltaTone = getPaymentDeltaTone(delta, deltaDirection);

  return (
    <div className={`sales-summary-metric sales-summary-metric--${tone}`}>
      <span aria-hidden="true" className="sales-summary-metric__icon">{icon}</span>
      <div className="sales-summary-metric__body">
        <span>{label}</span>
        <strong>{value}</strong>
        {formattedDelta ? <em className={`sales-summary-metric__delta sales-summary-metric__delta--${deltaTone}`}>{formattedDelta} vs comparison range</em> : null}
      </div>
    </div>
  );
}

function PaymentInsightList({ insights }: { insights: PaymentInsightItem[] }) {
  if (insights.length === 0) {
    return null;
  }

  return (
    <div className="sales-payment-insights">
      {insights.map((insight) => (
        <div className="sales-payment-insight" key={insight.type}>
          <span className={`trend-pill trend-pill--${insight.tone === 'positive' ? 'good' : 'bad'}`}>{insight.title}</span>
          <p>{insight.description}</p>
        </div>
      ))}
    </div>
  );
}

function buildPaymentTrendTooltipTitle(point: PaymentReportPoint, currency: string) {
  return [
    formatReportDateLabel(point.date),
    ...(point.availability?.state === 'partial' ? ['Partial cash coverage'] : []),
    `Gross received: ${formatMoney(point.grossReceived, currency)}`,
    `Net received: ${formatMoney(point.netReceived, currency)}`,
    `Refunds: ${formatMoney(point.refunds, currency)}`,
    `Payments: ${formatNumber(point.paymentCount, 0)}`,
    `Unique payers: ${formatNumber(point.uniquePayerCount ?? 0, 0)}`,
  ].join('\n');
}

function PaymentTrendChart({ currency, points, dayAvailability }: {
  currency: string;
  points: PaymentReportPoint[];
  dayAvailability?: PaymentsReportResponse['dayAvailability'];
}) {
  const chartId = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const gradientId = `${chartId.replace(/:/g, '')}-gross-bars`;
  const pointsByDate = new Map(points.map((point) => [point.date, point]));
  const chartPoints = (dayAvailability ?? points).map(({ date }) => ({ date, point: pointsByDate.get(date) }));
  const resetKey = chartPoints.map((point) => point.date).join('|');

  useEffect(() => {
    setActiveIndex(Math.max(0, chartPoints.length - 1));
  }, [chartPoints.length, resetKey]);

  if (points.length === 0) {
    return <ReportSectionState message="No payment trend rows were recorded for this range yet." />;
  }

  const width = 900;
  const height = 260;
  const padding = { top: 24, right: 48, bottom: 40, left: 56 };
  const innerHeight = height - padding.top - padding.bottom;
  const innerWidth = width - padding.left - padding.right;
  const grossValues = points.map((point) => Math.max(0, point.grossReceived));
  const netValues = points.map((point) => point.netReceived);
  const refundValues = points.map((point) => Math.max(0, point.refunds));
  const paymentValues = points.map((point) => Math.max(0, point.paymentCount));
  const hasRefundSeries = refundValues.some((value) => value > 0);
  const moneyAxisMax = Math.max(1, Math.max(...grossValues, ...netValues, ...refundValues) * 1.2);
  const moneyAxisMin = Math.min(0, ...netValues) * 1.2;
  const paymentAxisMax = Math.max(1, Math.ceil(Math.max(...paymentValues) * 1.2));
  const labelIndices = getTrendChartLabelIndices(chartPoints.length);
  const slotWidth = chartPoints.length > 1 ? innerWidth / (chartPoints.length - 1) : innerWidth;
  const barWidth = Math.min(44, Math.max(16, slotWidth * 0.28));
  const safeActiveIndex = Math.min(Math.max(activeIndex, 0), chartPoints.length - 1);
  const { date: activeDate, point: activePoint } = chartPoints[safeActiveIndex];
  const tooltipRows = activePoint ? [{
    id: 'gross',
    label: 'Gross received',
    value: formatMoney(activePoint.grossReceived, currency),
    color: paymentSeriesColors.gross,
  }, {
    id: 'net',
    label: 'Net received',
    value: formatMoney(activePoint.netReceived, currency),
    color: paymentSeriesColors.net,
  }, {
    id: 'refunds',
    label: 'Refunds',
    value: formatMoney(activePoint.refunds, currency),
    color: paymentSeriesColors.refunds,
  }, {
    id: 'payments',
    label: 'Payments',
    value: formatNumber(activePoint.paymentCount, 0),
    color: paymentSeriesColors.payments,
  }, ...(activePoint.uniquePayerCount !== undefined ? [{
    id: 'unique-payers',
    label: 'Unique payers',
    value: formatNumber(activePoint.uniquePayerCount, 0),
    color: appDataTypePalette.sales.strong,
  }] : [])] : [{
    id: 'unavailable', label: 'Cash measurement', value: 'Unavailable',
  }];

  function getX(index: number) {
    return getTrendChartPointX(index, chartPoints.length, width, padding.left, padding.right);
  }

  function getMoneyY(value: number) {
    return padding.top + ((moneyAxisMax - value) / (moneyAxisMax - moneyAxisMin)) * innerHeight;
  }

  function getPaymentsY(value: number) {
    return padding.top + innerHeight - (Math.max(0, value) / paymentAxisMax) * innerHeight;
  }

  function buildPath(valueOf: (point: PaymentReportPoint) => number, scale: (value: number) => number) {
    return buildTrendChartLinePath(chartPoints.map(({ point }, index) => point ? { x: getX(index), y: scale(valueOf(point)) } : null));
  }

  return (
    <div className="sales-payment-chart-shell">
      <TrendChartTooltip
        className="sales-chart-tooltip sales-payment-tooltip"
        rows={tooltipRows}
        subtitle={activePoint?.availability?.state === 'partial' ? 'Partial cash coverage' : undefined}
        title={formatReportDateLabel(activeDate)}
      />
      <div className="sales-payment-chart" role="img" aria-label="Payments over time">
        <svg viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={paymentSeriesColors.gross} stopOpacity="0.78" />
              <stop offset="100%" stopColor={paymentSeriesColors.gross} stopOpacity="0.08" />
            </linearGradient>
          </defs>
          {[1, 2 / 3, 1 / 3, 0].map((ratio) => {
            const y = padding.top + innerHeight - ratio * innerHeight;

            return (
              <g key={`money-grid-${ratio}`}>
                <line className="sales-payment-chart__grid" x1={padding.left} x2={width - padding.right} y1={y} y2={y} />
                <text className="sales-payment-chart__axis-label" textAnchor="end" x={padding.left - 10} y={y + 4}>{formatAxisMoney(moneyAxisMin + (moneyAxisMax - moneyAxisMin) * ratio, currency)}</text>
                <text className="sales-payment-chart__axis-label sales-payment-chart__axis-label--right" textAnchor="start" x={width - padding.right + 10} y={y + 4}>{formatNumber(paymentAxisMax * ratio, 0)}</text>
              </g>
            );
          })}
          <line className="sales-payment-chart__active-line" x1={getX(safeActiveIndex)} x2={getX(safeActiveIndex)} y1={padding.top} y2={height - padding.bottom} />
          <text className="sales-payment-chart__axis-title" textAnchor="start" x={padding.left} y={padding.top - 10}>{currency}</text>
          <text className="sales-payment-chart__axis-title sales-payment-chart__axis-title--right" textAnchor="end" x={width - padding.right} y={padding.top - 10}>Payments</text>
          {chartPoints.map(({ point }, index) => {
            if (!point) return null;
            const x = getX(index);
            const y = getMoneyY(Math.max(0, point.grossReceived));
            const barHeight = getMoneyY(0) - y;
            const barClassName = ['sales-payment-chart__bar', index === safeActiveIndex ? 'sales-payment-chart__bar--active' : null].filter(Boolean).join(' ');

            return (
              <rect
                className={barClassName}
                fill={`url(#${gradientId})`}
                height={Math.max(0, barHeight)}
                key={`gross-bar-${point.date}`}
                rx="6"
                width={barWidth}
                x={x - barWidth / 2}
                y={y}
              />
            );
          })}
          {hasRefundSeries ? chartPoints.map(({ point }, index) => {
            if (!point) return null;
            const refundValue = Math.max(0, point.refunds);

            if (refundValue <= 0) {
              return null;
            }

            const x = getX(index);
            const y = getMoneyY(refundValue);
            const refundBarWidth = Math.min(16, Math.max(8, barWidth * 0.42));
            const barHeight = getMoneyY(0) - y;

            return (
              <rect
                className="sales-payment-chart__bar sales-payment-chart__bar--refunds"
                height={Math.max(3, barHeight)}
                key={`refund-bar-${point.date}`}
                rx="5"
                width={refundBarWidth}
                x={x + barWidth / 2 - refundBarWidth}
                y={getMoneyY(0) - Math.max(3, barHeight)}
              />
            );
          }) : null}
          <path className="sales-payment-chart__line sales-payment-chart__line--gross" d={buildPath((point) => Math.max(0, point.grossReceived), getMoneyY)} />
          <path className="sales-payment-chart__line sales-payment-chart__line--net" d={buildPath((point) => point.netReceived, getMoneyY)} />
          <path className="sales-payment-chart__line sales-payment-chart__line--payments" d={buildPath((point) => point.paymentCount, getPaymentsY)} />
          {chartPoints.map(({ point }, index) => point ? (
            <g key={`points-${point.date}`}>
              <circle className="sales-payment-chart__point sales-payment-chart__point--gross" cx={getX(index)} cy={getMoneyY(Math.max(0, point.grossReceived))} r={index === safeActiveIndex ? '5' : '4'} />
              <circle className="sales-payment-chart__point sales-payment-chart__point--net" cx={getX(index)} cy={getMoneyY(point.netReceived)} r={index === safeActiveIndex ? '5' : '4'} />
              <circle className="sales-payment-chart__point sales-payment-chart__point--payments" cx={getX(index)} cy={getPaymentsY(Math.max(0, point.paymentCount))} r={index === safeActiveIndex ? '5' : '4'} />
            </g>
          ) : null)}
          <line className="sales-payment-chart__axis" x1={padding.left} x2={width - padding.right} y1={getMoneyY(0)} y2={getMoneyY(0)} />
          {labelIndices.map((index) => (
            <text className="sales-payment-chart__x-label" key={`x-${chartPoints[index].date}`} textAnchor="middle" x={getX(index)} y={height - 14}>{formatAxisDate(chartPoints[index].date)}</text>
          ))}
          {chartPoints.map(({ date, point }, index) => {
            const bucket = getTrendChartBucketRect(index, chartPoints.length, width, padding.left, padding.right);

            return (
              <rect
                aria-label={`Inspect ${formatAxisDate(date)} payments`}
                className="sales-payment-chart__hitbox"
                height={innerHeight}
                key={`payment-hitbox-${date}`}
                onFocus={() => setActiveIndex(index)}
                onMouseEnter={() => setActiveIndex(index)}
                tabIndex={0}
                width={bucket.width}
                x={bucket.x}
                y={padding.top}
              >
                <title>{point ? buildPaymentTrendTooltipTitle(point, currency) : `${formatReportDateLabel(date)}: Cash measurement unavailable`}</title>
              </rect>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function PaymentSourceIdentity({ detail, row }: { detail: string; row: PaymentBreakdownRow }) {
  const tone = getPaymentSourceTone(row);

  return (
    <div className="sales-source-cell">
      <span className={`sales-source-icon sales-source-icon--${tone}`}>{getPaymentSourceInitials(row.label)}</span>
      <div>
        <div className="table-primary" title={row.label}>{row.label}</div>
        <div className="table-secondary" title={detail}>{detail}</div>
      </div>
    </div>
  );
}

function PaymentBreakdownTable({
  detailLabel,
  emptyMessage,
  rows,
  title,
  currency,
}: {
  detailLabel: (row: PaymentBreakdownRow) => string;
  emptyMessage: string;
  rows: PaymentBreakdownRow[];
  title: string;
  currency: string;
}) {
  return (
    <article className="report-subsection-card sales-table-card">
      <h4>{title}</h4>
      {rows.length > 0 ? (
        <div className="table-shell sales-table-shell">
          <table className="campaign-table sales-table">
            <thead>
              <tr>
                <th scope="col">{title.includes('provider') ? 'Provider' : 'Source'}</th>
                <th scope="col">Gross</th>
                <th scope="col">Refunds</th>
                <th scope="col">Net</th>
                <th scope="col">Payments</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.sourceType || title}:${row.label}`}>
                  <td><PaymentSourceIdentity detail={detailLabel(row)} row={row} /></td>
                  <td>{formatMoney(row.grossReceived, currency)}</td>
                  <td>{formatMoney(row.refunds, currency)}</td>
                  <td>{formatMoney(row.netReceived, currency)}</td>
                  <td>{formatNumber(row.paymentCount, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted-text">{emptyMessage}</p>
      )}
    </article>
  );
}

function getRefundAmount(row: Pick<PaymentBreakdownRow, 'refunds'>) {
  return Math.abs(Number(row.refunds) || 0);
}

function getNetContributionAmount(row: Pick<PaymentBreakdownRow, 'netReceived'>) {
  return row.netReceived;
}

function getContributableBreakdownRows(rows: PaymentBreakdownRow[]) {
  return rows
    .filter((row) => row.paymentCount > 0 || row.refundCount > 0 || row.netReceived !== 0)
    .sort((left, right) => {
      const rightMax = Math.max(Math.abs(getNetContributionAmount(right)), getRefundAmount(right));
      const leftMax = Math.max(Math.abs(getNetContributionAmount(left)), getRefundAmount(left));

      return rightMax - leftMax || right.paymentCount + right.refundCount - (left.paymentCount + left.refundCount) || left.label.localeCompare(right.label);
    });
}

function getPaymentContributionItems(rows: PaymentBreakdownRow[], colorOffset = 0): PaymentContributionItem[] {
  return rows.map((row, index) => ({
    id: getPaymentSourceKey(row),
    label: row.label,
    color: getPaymentSourceColor(row, colorOffset + index),
    value: row.netReceived,
    row,
  }));
}

function formatContributionShare(value: number, total: number) {
  if (total === 0) return 'n/a';
  return value === 0 ? '0%' : `${formatNumber((value / total) * 100, 1)}%`;
}

function buildBreakdownTooltipRows(item: PaymentContributionItem, currency: string) {
  return [{
    id: 'net',
    label: 'Net received',
    value: formatMoney(item.row.netReceived, currency),
    color: item.color,
  }, {
    id: 'gross',
    label: 'Gross received',
    value: formatMoney(item.row.grossReceived, currency),
    color: appDataTypePalette.sales.accent,
  }, {
    id: 'payments',
    label: 'Payments',
    value: formatNumber(item.row.paymentCount, 0),
    color: appDataTypePalette.sales.soft,
  }, {
    id: 'refunds',
    label: 'Refunds',
    value: formatMoney(getRefundAmount(item.row), currency),
    color: '#fb7185',
  }];
}

function buildBreakdownTooltipStats(item: PaymentContributionItem, total: number) {
  return [{
    id: 'share',
    label: 'Share of net',
    value: formatContributionShare(getNetContributionAmount(item.row), total),
  }, ...(item.row.uniquePayerCount !== undefined ? [{
    id: 'unique-payers',
    label: 'Unique payers',
    value: formatNumber(item.row.uniquePayerCount, 0),
  }] : [])];
}

function buildBreakdownTitle(item: PaymentContributionItem, total: number, currency: string, scope: string) {
  return [
    item.label,
    `${scope}: ${formatMoney(item.value, currency)}`,
    `Refunds: ${formatMoney(getRefundAmount(item.row), currency)}`,
    `Share of net: ${formatContributionShare(getNetContributionAmount(item.row), total)}`,
    `Payments: ${formatNumber(item.row.paymentCount, 0)}`,
  ].join('\n');
}

function PaymentSourceContributionBarChart({ currency, items, totalValue }: { currency: string; items: PaymentContributionItem[]; totalValue: number }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const resetKey = items.map((item) => `${item.id}:${item.value}`).join('|');

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, resetKey]);

  if (items.length === 0) {
    return <ReportSectionState message="No source contribution was recorded for this range yet." />;
  }

  const safeActiveIndex = Math.min(Math.max(activeIndex, 0), items.length - 1);
  const activeItem = items[safeActiveIndex];
  const tooltipRows = buildBreakdownTooltipRows(activeItem, currency);
  const tooltipStats = buildBreakdownTooltipStats(activeItem, totalValue);
  const maxValue = Math.max(1, ...items.flatMap((item) => [getNetContributionAmount(item.row), getRefundAmount(item.row)]));
  const minValue = Math.min(0, ...items.map((item) => item.value));
  const hasRefundBars = items.some((item) => getRefundAmount(item.row) > 0);
  const width = Math.max(460, items.length * 58);
  const height = 256;
  // The names are angled, so that neighbours do not run into each other.
  const padding = { top: 12, right: 10, bottom: 64, left: 52 };
  const innerHeight = height - padding.top - padding.bottom;
  const innerWidth = width - padding.left - padding.right;
  const slotWidth = innerWidth / items.length;
  const barWidth = Math.min(hasRefundBars ? 22 : 34, Math.max(10, slotWidth * (hasRefundBars ? 0.22 : 0.42)));
  const barGap = hasRefundBars ? Math.min(4, Math.max(2, slotWidth * 0.045)) : 0;
  const groupWidth = hasRefundBars ? barWidth * 2 + barGap : barWidth;

  function getX(index: number) {
    return padding.left + slotWidth * index + slotWidth / 2;
  }

  function getY(value: number) {
    return padding.top + ((maxValue - value) / (maxValue - minValue)) * innerHeight;
  }

  return (
    <div className="sales-contribution-bar-shell">
      <TrendChartTooltip
        className="sales-chart-tooltip sales-contribution-tooltip"
        rows={tooltipRows}
        stats={tooltipStats}
        title={activeItem.label}
      />
      <div aria-label="Source contribution" className="sales-source-bar-chart" role="img">
        <svg viewBox={`0 0 ${width} ${height}`}>
          {[1, 2 / 3, 1 / 3, 0].map((ratio) => {
            const y = padding.top + innerHeight - ratio * innerHeight;

            return (
              <g key={`source-grid-${ratio}`}>
                <line className="sales-source-bar-chart__grid" x1={padding.left} x2={width - padding.right} y1={y} y2={y} />
                {ratio > 0 ? (
                  <text
                    className="sales-source-bar-chart__y-tick"
                    textAnchor="end"
                    x={padding.left - 6}
                    y={y + 3}
                  >
                    {formatAxisMoney(minValue + (maxValue - minValue) * ratio, currency)}
                  </text>
                ) : null}
              </g>
            );
          })}
          <line className="sales-source-bar-chart__axis" x1={padding.left} x2={padding.left} y1={padding.top} y2={height - padding.bottom} />
          <line className="sales-source-bar-chart__axis" x1={padding.left} x2={width - padding.right} y1={getY(0)} y2={getY(0)} />
          {items.map((item, index) => {
            const x = getX(index);
            const netValue = getNetContributionAmount(item.row);
            const refundValue = getRefundAmount(item.row);
            const y = getY(netValue);
            const refundY = getY(refundValue);
            const barHeight = Math.abs(getY(0) - y);
            const refundBarHeight = getY(0) - refundY;
            const barClassName = ['sales-source-bar-chart__bar', index === safeActiveIndex ? 'sales-source-bar-chart__bar--active' : null].filter(Boolean).join(' ');
            const refundBarClassName = ['sales-source-bar-chart__bar', 'sales-source-bar-chart__bar--refund', index === safeActiveIndex ? 'sales-source-bar-chart__bar--active' : null].filter(Boolean).join(' ');
            const netBarX = x - groupWidth / 2;
            const refundBarX = netBarX + barWidth + barGap;

            return (
              <g key={item.id}>
                {netValue !== 0 ? (
                  <rect
                    className={barClassName}
                    fill={item.color}
                    height={barHeight}
                    rx="8"
                    width={barWidth}
                    x={hasRefundBars ? netBarX : x - barWidth / 2}
                    y={Math.min(y, getY(0))}
                  />
                ) : null}
                {hasRefundBars && refundValue > 0 ? (
                  <rect
                    className={refundBarClassName}
                    height={refundBarHeight}
                    rx="8"
                    width={barWidth}
                    x={refundBarX}
                    y={refundY}
                  />
                ) : null}
                <rect
                  aria-label={`Inspect ${item.label} source contribution`}
                  className="sales-source-bar-chart__hitbox"
                  height={innerHeight}
                  onFocus={() => setActiveIndex(index)}
                  onMouseEnter={() => setActiveIndex(index)}
                  tabIndex={0}
                  width={slotWidth}
                  x={padding.left + slotWidth * index}
                  y={padding.top}
                >
                  <title>{buildBreakdownTitle(item, totalValue, currency, 'Net received')}</title>
                </rect>
                <text className="sales-source-bar-chart__x-label" textAnchor="end" transform={`rotate(-40 ${x} ${height - padding.bottom + 14})`} x={x} y={height - padding.bottom + 14}>{formatSourceAxisLabel(item.label)}</text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function PaymentProviderDoughnutChart({ currency, items, totalValue }: { currency: string; items: PaymentContributionItem[]; totalValue: number }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const resetKey = items.map((item) => `${item.id}:${item.value}`).join('|');

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, resetKey]);

  if (items.length === 0) {
    return <ReportSectionState message="No payment providers were recorded for this range yet." />;
  }

  const totalGross = items.reduce((sum, item) => sum + item.row.grossReceived, 0);
  const safeActiveIndex = Math.min(Math.max(activeIndex, 0), items.length - 1);
  const activeItem = items[safeActiveIndex];
  const tooltipRows = buildBreakdownTooltipRows(activeItem, currency);
  const tooltipStats = buildBreakdownTooltipStats(activeItem, totalValue);
  const totalRefunds = items.reduce((sum, item) => sum + getRefundAmount(item.row), 0);
  const radius = 80;
  const refundRadius = 50;
  const circumference = 2 * Math.PI * radius;
  const refundCircumference = 2 * Math.PI * refundRadius;
  let offset = 0;
  let refundOffset = 0;

  return (
    <div className="sales-provider-doughnut-shell">
      <TrendChartTooltip
        className="sales-chart-tooltip sales-provider-tooltip"
        rows={tooltipRows}
        stats={tooltipStats}
        title={activeItem.label}
      />
      <div className="sales-provider-doughnut-layout">
        <svg aria-label="Payment providers" className="sales-provider-doughnut" role="img" viewBox="0 0 220 220">
          <desc>Outer ring shows gross receipts. Inner ring shows refunds. The center shows signed net receipts.</desc>
          <circle className="sales-provider-doughnut__track" cx="110" cy="110" fill="none" r={radius} strokeWidth="28" />
          {totalGross > 0 ? items.map((item, index) => {
            const grossValue = item.row.grossReceived;

            if (grossValue <= 0) {
              return null;
            }

            const length = (grossValue / totalGross) * circumference;
            const dashOffset = -offset;
            const segmentClassName = ['sales-provider-doughnut__segment', index === safeActiveIndex ? 'sales-provider-doughnut__segment--active' : null].filter(Boolean).join(' ');
            offset += length;

            return (
              <circle
                aria-label={`${item.label} provider gross receipts`}
                className={segmentClassName}
                cx="110"
                cy="110"
                fill="none"
                key={item.id}
                onFocus={() => setActiveIndex(index)}
                onMouseEnter={() => setActiveIndex(index)}
                r={radius}
                stroke={item.color}
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="round"
                strokeWidth="28"
                tabIndex={0}
                transform="rotate(-90 110 110)"
              >
                <title>{buildBreakdownTitle(item, totalValue, currency, 'Provider net')}</title>
              </circle>
            );
          }) : null}
          {totalRefunds > 0 ? (
            <g className="sales-provider-doughnut__refund-ring">
              <circle className="sales-provider-doughnut__refund-track" cx="110" cy="110" fill="none" r={refundRadius} strokeWidth="10" />
              {items.map((item, index) => {
                const refundValue = getRefundAmount(item.row);

                if (refundValue <= 0) {
                  return null;
                }

                const length = (refundValue / totalRefunds) * refundCircumference;
                const dashOffset = -refundOffset;
                const refundSegmentClassName = ['sales-provider-doughnut__refund-segment', index === safeActiveIndex ? 'sales-provider-doughnut__refund-segment--active' : null].filter(Boolean).join(' ');
                refundOffset += length;

                return (
                  <circle
                    aria-label={`${item.label} provider refunds`}
                    className={refundSegmentClassName}
                    cx="110"
                    cy="110"
                    fill="none"
                    key={`${item.id}:refunds`}
                    onFocus={() => setActiveIndex(index)}
                    onMouseEnter={() => setActiveIndex(index)}
                    r={refundRadius}
                    strokeDasharray={`${length} ${refundCircumference - length}`}
                    strokeDashoffset={dashOffset}
                    strokeLinecap="round"
                    strokeWidth="10"
                    tabIndex={0}
                    transform="rotate(-90 110 110)"
                  >
                    <title>{buildBreakdownTitle(item, totalValue, currency, 'Provider net')}</title>
                  </circle>
                );
              })}
            </g>
          ) : null}
          <text className="sales-provider-doughnut__value" textAnchor="middle" x="110" y="104">{formatMoney(totalValue, currency)}</text>
          <text className="sales-provider-doughnut__label" textAnchor="middle" x="110" y="128">Provider net</text>
        </svg>
      </div>
    </div>
  );
}

function PaymentProviderBreakdownCard({ currency, rows, title, totalValue }: { currency: string; rows: PaymentBreakdownRow[]; title: string; totalValue: number }) {
  const items = getPaymentContributionItems(getContributableBreakdownRows(rows));

  return (
    <article className="report-subsection-card sales-table-card sales-provider-doughnut-card">
      <h4>{title}</h4>
      <PaymentProviderDoughnutChart currency={currency} items={items} totalValue={totalValue} />
    </article>
  );
}

function PaymentContributionPanel({ currency, providerRows, sourceRows, totalValue }: { currency: string; providerRows: PaymentBreakdownRow[]; sourceRows: PaymentBreakdownRow[]; totalValue: number }) {
  const sourceContributionRows = getContributableBreakdownRows(sourceRows);
  const providerContributionRows = getContributableBreakdownRows(providerRows);
  const contributionRows = sourceContributionRows.length > 0 ? sourceContributionRows : providerContributionRows;
  const contributionItems = getPaymentContributionItems(contributionRows);

  return (
    <article className="report-subsection-card sales-contribution-card">
      <h4>Sources contribution</h4>
      <PaymentSourceContributionBarChart currency={currency} items={contributionItems} totalValue={totalValue} />
    </article>
  );
}

function PaymentHistoryTable({ currency, points }: { currency: string; points: PaymentReportPoint[] }) {
  return (
    <article className="report-subsection-card sales-table-card sales-table-card--history">
      <h4>Payment activity</h4>
      {points.length > 0 ? (
        <div className="table-shell sales-table-shell">
          <table className="campaign-table sales-table">
            <thead>
              <tr>
                <th scope="col">Payment activity</th>
                <th scope="col">Gross</th>
                <th scope="col">Refunds</th>
                <th scope="col">Net</th>
                <th scope="col">Payments</th>
                <th scope="col">Unique payers</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={`payment-history:${point.date}`}>
                  <td>
                    <div className="table-primary">{point.date}</div>
                    <div className="table-secondary">all payments</div>
                  </td>
                  <td>{formatMoney(point.grossReceived, currency)}</td>
                  <td>{formatMoney(point.refunds, currency)}</td>
                  <td>{formatMoney(point.netReceived, currency)}</td>
                  <td>{formatNumber(point.paymentCount, 0)}</td>
                  <td>{formatNumber(point.uniquePayerCount ?? 0, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted-text">No payment history rows were recorded for this range yet.</p>
      )}
    </article>
  );
}

function WayForPayTrendTable({ currency, error, loading, points }: { currency: string; error?: string | null; loading?: boolean; points: PaymentReportPoint[] }) {
  if (loading) {
    return <TableSkeleton columns={4} rows={3} />;
  }

  if (error) {
    return <p className="error-text" role="alert">The WayForPay daily payer trend could not be loaded: {error}</p>;
  }

  if (points.length === 0) {
    return null;
  }

  return (
    <article className="report-subsection-card sales-table-card sales-table-card--history">
      <h4>WayForPay daily payer trend</h4>
      <p className="muted-text">WayForPay daily payer trend shows how many distinct people paid through WayForPay each day in the selected range.</p>
      <div className="table-shell sales-table-shell">
        <table className="campaign-table sales-table">
          <thead>
            <tr>
              <th scope="col">WayForPay day</th>
              <th scope="col">Net</th>
              <th scope="col">Payments</th>
              <th scope="col">Unique payers</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={`wayforpay:${point.date}`}>
                <td>
                  <div className="table-primary">{point.date}</div>
                  <div className="table-secondary">WayForPay payer trend</div>
                </td>
                <td>{formatMoney(point.netReceived, currency)}</td>
                <td>{formatNumber(point.paymentCount, 0)}</td>
                <td>{formatNumber(point.uniquePayerCount ?? 0, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

export function PaymentsReceivedSection({
  collapsed = false,
  headerAction = null,
  onRetry,
  paymentsDateError,
  paymentsReportError,
  paymentsReportLoading,
  paymentsReportResponse,
  reportCurrency,
  wayForPayTrendError,
  wayForPayTrendLoading,
  wayForPayTrendResponse,
}: {
  collapsed?: boolean;
  headerAction?: ReactNode;
  onRetry?: () => void;
  paymentsDateError?: string | null;
  paymentsReportError: string | null;
  paymentsReportLoading: boolean;
  paymentsReportResponse: PaymentsReportResponse | null;
  reportCurrency?: string;
  wayForPayTrendError?: string | null;
  wayForPayTrendLoading?: boolean;
  wayForPayTrendResponse?: PaymentsReportResponse | null;
}) {
  const summary = paymentsReportResponse?.availability?.data === 'unavailable' ? null : paymentsReportResponse?.summary;
  const wayForPayTrendPoints = (wayForPayTrendResponse?.points || []).filter((point) => (
    point.paymentCount > 0 || point.refundCount > 0 || point.netReceived !== 0
  ));
  const hasWayForPayTrend = Boolean(
    wayForPayTrendResponse?.providerBreakdown.some((row) => row.label.toLowerCase() === 'wayforpay')
    && wayForPayTrendPoints.length > 0,
  );
  const paymentHistoryPoints = [...(paymentsReportResponse?.points || [])]
    .filter(hasPaymentActivity)
    .reverse();
  const providerRows = (paymentsReportResponse?.providerBreakdown || []).filter(hasBreakdownActivity);
  const sourceRows = (paymentsReportResponse?.sourceBreakdown || []).filter(hasBreakdownActivity);
  const currency = paymentsReportResponse?.currency || reportCurrency || 'EUR';

  return (
    <div className="sales-report-stack">
      <section className="sales-payments-section">
        <div className="section-header">
          <div>
            <h3>Payments Received</h3>
            <p>Charges and settled refunds from your payment providers. Net cash is charges less those refunds.</p>
          </div>
          {headerAction}
        </div>
        {collapsed ? null : (
          <>
            {paymentsDateError ? (
              <ReportSectionState message={paymentsDateError} />
            ) : paymentsReportLoading ? (
              <MetricCardSkeletonGrid count={5} />
            ) : paymentsReportError ? (
              <div role="alert">
                <p>Payments unavailable: {endSentence(paymentsReportError)}</p>
                {onRetry ? <button className="secondary-button" onClick={onRetry} type="button">Retry payments</button> : null}
              </div>
            ) : paymentsReportResponse && summary ? (
              <div className="sales-payments-overview-grid">
                <article className="report-subsection-card sales-summary-card">
                  <div className="sales-subsection-heading">
                    <h4>Summary</h4>
                    <p>{paymentsReportResponse.timezone ? `First-party payment totals in ${paymentsReportResponse.timezone}.` : 'Range totals from first-party payment records.'}</p>
                  </div>
                  <div className="sales-summary-metric-grid">
                    <PaymentSummaryMetric
                      delta={paymentsReportResponse.comparison?.deltas.grossReceived}
                      icon={<LuBadgeDollarSign />}
                      label="Gross received"
                      tone="blue"
                      value={formatMoney(summary.grossReceived, currency)}
                    />
                    <PaymentSummaryMetric
                      delta={paymentsReportResponse.comparison?.deltas.refunds}
                      deltaDirection="lower_is_better"
                      icon={<LuCircleDollarSign />}
                      label="Refunds"
                      tone="orange"
                      value={formatMoney(summary.refunds, currency)}
                    />
                    <PaymentSummaryMetric
                      delta={paymentsReportResponse.comparison?.deltas.netReceived}
                      icon={<LuWalletCards />}
                      label="Net received"
                      tone="purple"
                      value={formatMoney(summary.netReceived, currency)}
                    />
                    <PaymentSummaryMetric
                      delta={paymentsReportResponse.comparison?.deltas.paymentCount}
                      icon={<LuCreditCard />}
                      label="Payments"
                      tone="green"
                      value={formatNumber(summary.paymentCount, 0)}
                    />
                    {summary.uniquePayerCount !== undefined ? (
                      <PaymentSummaryMetric
                        delta={paymentsReportResponse.comparison?.deltas.uniquePayerCount}
                        icon={<LuUsersRound />}
                        label="Unique payers"
                        tone="pink"
                        value={formatNumber(summary.uniquePayerCount, 0)}
                      />
                    ) : null}
                    {Boolean(summary.unidentifiedPaymentCount) && (
                      <PaymentSummaryMetric
                        icon={<LuUsersRound />}
                        label="Unidentified payments"
                        tone="pink"
                        value={formatNumber(summary.unidentifiedPaymentCount ?? 0, 0)}
                      />
                    )}
                  </div>
                  <PaymentInsightList insights={paymentsReportResponse.insights} />
                  {paymentsReportResponse.availability?.state === 'verified_zero' ? <p>No payments or refunds in this period.</p> : null}
                  {paymentsReportResponse.comparisonAvailability && !paymentsReportResponse.comparison ? <p className="muted-text">Cash comparison unavailable. Both periods need verified coverage.</p> : null}
                </article>

                <article className="report-subsection-card sales-chart-card">
                  <div className="sales-chart-card__header">
                    <h4>Payments over time</h4>
                  </div>
                  <PaymentTrendChart currency={currency} points={paymentsReportResponse.points} dayAvailability={paymentsReportResponse.dayAvailability} />
                </article>

                <PaymentContributionPanel
                  currency={currency}
                  providerRows={providerRows}
                  sourceRows={sourceRows}
                  totalValue={summary.netReceived}
                />
              </div>
            ) : (
              <ReportSectionState message={paymentsReportResponse
                ? paymentsReportResponse.insights.find(({ type }) => type === 'payment_coverage')?.description ?? 'Payments unavailable for this period.'
                : 'Payments unavailable for this period.'} />
            )}
          </>
        )}
      </section>

      {!collapsed && paymentsReportResponse && summary && !paymentsReportLoading ? (
        <>
          <section className="panel-card sales-sources-section">
            <div className="section-header">
              <div>
                <h3>Payments Sources</h3>
                {paymentsReportResponse.omittedSourceCount ? (
                  <p>{paymentsReportResponse.omittedSourceCount} {paymentsReportResponse.omittedSourceCount === 1 ? 'source grouped' : 'sources grouped'} under Other sources.</p>
                ) : null}
              </div>
            </div>
            <div className="sales-sources-grid">
              <PaymentBreakdownTable
                currency={currency}
                detailLabel={(row) => row.sourceType || 'source'}
                emptyMessage="No payment sources were recorded for this range yet."
                rows={sourceRows}
                title="By payment source"
              />
              <PaymentProviderBreakdownCard
                currency={currency}
                rows={providerRows}
                totalValue={summary.netReceived}
                title="By provider"
              />
            </div>
          </section>

          <section className="panel-card sales-history-section">
            <div className="section-header">
              <div>
                <h3>History</h3>
                <p>All payment activity available from the payments report.</p>
              </div>
            </div>
            <div className="sales-history-grid">
              <PaymentHistoryTable currency={currency} points={paymentHistoryPoints} />
              <WayForPayTrendTable
                currency={wayForPayTrendResponse?.currency || currency}
                error={wayForPayTrendError}
                loading={wayForPayTrendLoading}
                points={hasWayForPayTrend ? [...wayForPayTrendPoints].reverse() : []}
              />
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
