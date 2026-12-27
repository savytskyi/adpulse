import { formatMoney, formatNumber } from '../../lib/formatters';
import type { ReportDistributionItem } from '../../lib/reportsDashboard';
import { EmptyReportVisualState, getReportColorStyle } from './ReportVisualsUtils';

export function ReportDonutChart({
  currency,
  items,
}: {
  currency?: string;
  items: ReportDistributionItem[];
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);

  if (items.length === 0 || total <= 0) {
    return <EmptyReportVisualState message="No spend distribution data is available for the selected filters." />;
  }

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="report-donut-layout">
      <svg className="report-donut-chart" viewBox="0 0 220 220">
        <circle cx="110" cy="110" fill="none" opacity="0.16" r={radius} stroke="currentColor" strokeWidth="24" />
        {items.map((item) => {
          const length = (item.value / total) * circumference;
          const dashOffset = -offset;
          offset += length;

          return (
            <circle
              cx="110"
              cy="110"
              fill="none"
              key={item.id}
              r={radius}
              stroke={item.color}
              strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              strokeWidth="24"
              transform="rotate(-90 110 110)"
            />
          );
        })}
        <text className="report-donut-chart__value" textAnchor="middle" x="110" y="104">
          {formatMoney(total, currency)}
        </text>
        <text className="report-donut-chart__label" textAnchor="middle" x="110" y="126">
          Total Spend
        </text>
      </svg>
      <div className="report-donut-chart__legend">
        {items.map((item) => (
          <div className="report-donut-chart__legend-item" key={item.id}>
            <span className="report-chart-legend__swatch" style={getReportColorStyle(item.color)} />
            <div>
              <strong>{item.label}</strong>
              <div className="table-secondary">{formatMoney(item.value, currency)} · {formatNumber((item.value / total) * 100)}%</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
