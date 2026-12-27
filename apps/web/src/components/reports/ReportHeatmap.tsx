import type { CSSProperties } from 'react';
import { formatMoney } from '../../lib/formatters';
import type { ReportHourlyCell } from '../../lib/types';
import { EmptyReportVisualState } from './ReportVisualsUtils';

export function ReportHeatmap({ cells, currency }: { cells: ReportHourlyCell[]; currency?: string }) {
  if (cells.length === 0) {
    return <EmptyReportVisualState message="Hourly breakdown is not yet available for this data source." />;
  }

  const maxValue = Math.max(...cells.map((cell) => cell.summary.spend), 1);
  const days = [
    { dayOfWeek: 1, label: 'Mon' },
    { dayOfWeek: 2, label: 'Tue' },
    { dayOfWeek: 3, label: 'Wed' },
    { dayOfWeek: 4, label: 'Thu' },
    { dayOfWeek: 5, label: 'Fri' },
    { dayOfWeek: 6, label: 'Sat' },
    { dayOfWeek: 0, label: 'Sun' },
  ];
  const cellMap = new Map(cells.map((cell) => [`${cell.dayOfWeek}:${cell.hour}`, cell]));

  return (
    <div className="report-heatmap-shell">
      <div className="report-heatmap__hours">
        <span />
        {Array.from({ length: 24 }, (_, hour) => (
          <span key={hour}>{String(hour).padStart(2, '0')}</span>
        ))}
      </div>
      <div className="report-heatmap__rows">
        {days.map(({ dayOfWeek, label }) => (
          <div className="report-heatmap__row" key={label}>
            <strong>{label}</strong>
            {Array.from({ length: 24 }, (_, hour) => {
              const cell = cellMap.get(`${dayOfWeek}:${hour}`);
              const intensity = cell ? Math.max(0.08, cell.summary.spend / maxValue) : 0.04;

              return (
                <div
                  className="report-heatmap__cell"
                  key={`${label}-${hour}`}
                  style={{ '--report-intensity': `${intensity}` } as CSSProperties}
                  title={cell ? `${label} ${String(hour).padStart(2, '0')}:00 - Spend ${formatMoney(cell.summary.spend, currency)}` : `${label} ${String(hour).padStart(2, '0')}:00 - no data`}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="report-heatmap__legend muted-text">
        <span>Lower spend</span>
        <div className="report-heatmap__legend-scale" />
        <span>Higher spend</span>
      </div>
    </div>
  );
}
