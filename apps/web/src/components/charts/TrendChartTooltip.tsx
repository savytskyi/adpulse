import type { CSSProperties } from 'react';

export interface TrendChartTooltipRow {
  id: string;
  label: string;
  value: string;
  color?: string;
  comparison?: {
    label: string;
    value: string;
  } | null;
}

export interface TrendChartTooltipStat {
  id: string;
  label: string;
  value: string;
  color?: string;
}

export function TrendChartTooltip({
  action,
  className,
  rows,
  stats = [],
  subtitle,
  title,
}: {
  action?: {
    label: string;
    onClick: () => void;
  } | null;
  className?: string;
  rows: TrendChartTooltipRow[];
  stats?: TrendChartTooltipStat[];
  subtitle?: string | null;
  title: string;
}) {
  const classes = ['trend-chart-tooltip', className].filter(Boolean).join(' ');

  return (
    <div className={classes}>
      <div className="trend-chart-tooltip__header">
        <div>
          <strong>{title}</strong>
          {subtitle ? <div className="table-secondary">{subtitle}</div> : null}
        </div>
      </div>
      <div className="trend-chart-tooltip__rows">
        {rows.map((row) => (
          <div className="trend-chart-tooltip__row" key={row.id}>
            <div className="trend-chart-tooltip__row-label">
              {row.color ? <span className="trend-chart-tooltip__swatch" style={{ '--trend-tooltip-color': row.color } as CSSProperties} /> : null}
              <span>{row.label}</span>
            </div>
            <div className="trend-chart-tooltip__row-values">
              <strong>{row.value}</strong>
              {row.comparison ? <span className="trend-chart-tooltip__comparison">{row.comparison.label}: {row.comparison.value}</span> : null}
            </div>
          </div>
        ))}
      </div>
      {stats.length > 0 ? (
        <div className="trend-chart-tooltip__stats">
          {stats.map((stat) => (
            <div className="trend-chart-tooltip__stat" key={stat.id}>
              <span className="trend-chart-tooltip__stat-label">
                {stat.color ? <span className="trend-chart-tooltip__swatch" style={{ '--trend-tooltip-color': stat.color } as CSSProperties} /> : null}
                <span>{stat.label}</span>
              </span>
              <strong>{stat.value}</strong>
            </div>
          ))}
        </div>
      ) : null}
      {action ? (
        <div className="trend-chart-tooltip__actions">
          <button className="secondary-button trend-chart-tooltip__action" onClick={action.onClick} type="button">
            {action.label}
          </button>
        </div>
      ) : null}
    </div>
  );
}
