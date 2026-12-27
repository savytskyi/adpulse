import type { CSSProperties } from 'react';
import { PlatformIcon } from '../PlatformIcon';
import { getPlatformLabel } from '../../lib/reportTable';
import type { ReportDistributionItem, ReportMetricKey } from '../../lib/reportsDashboard';
import { EmptyReportVisualState, formatMetricValue } from './ReportVisualsUtils';

export function ReportRankingBars({
  currency,
  items,
  metric,
  emptyMessage,
}: {
  currency?: string;
  items: ReportDistributionItem[];
  metric: ReportMetricKey;
  emptyMessage: string;
}) {
  const maxValue = Math.max(...items.map((item) => item.value), 0);

  if (items.length === 0 || maxValue <= 0) {
    return <EmptyReportVisualState message={emptyMessage} />;
  }

  return (
    <div className="report-ranking-list">
      {items.slice(0, 5).map((item) => (
        <div className="report-ranking-list__row" key={item.id}>
          <div className="report-ranking-list__label-row">
            <strong>
              {item.platform ? <PlatformIcon platform={item.platform} size={14} /> : null}
              <span>{item.label}</span>
            </strong>
            <span>{formatMetricValue(metric, item.value, currency)}</span>
          </div>
          <div className="report-ranking-list__track">
            <div className="report-ranking-list__fill" style={{ width: `${(item.value / maxValue) * 100}%`, '--report-color': item.color } as CSSProperties} />
          </div>
          {item.platform ? <div className="table-secondary">{getPlatformLabel(item.platform)}</div> : null}
        </div>
      ))}
    </div>
  );
}
