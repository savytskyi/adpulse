import type { InsightRowMetricKey, InsightRowViewModel } from './CommandCenter';
import { InsightDetailDrawer } from './InsightDetailDrawer';
import { InsightStatusBadge } from './InsightStatusBadge';

function renderMetric(value: number | string | undefined, fallback = '-') {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }

  return String(value);
}

type RowMetric = {
  key?: InsightRowMetricKey;
  label: string;
  value: number | string | undefined;
};

function getPrimaryMetric(row: InsightRowViewModel): RowMetric {
  if (row.metrics.messages !== undefined) return { key: 'messages', label: 'Messages', value: row.metrics.messages };
  if (row.metrics.profileVisits !== undefined) return { key: 'profileVisits', label: 'Profile visits', value: row.metrics.profileVisits };
  if (row.metrics.follows !== undefined) return { key: 'follows', label: 'Followers', value: row.metrics.follows };
  if (row.metrics.clicks !== undefined) return { key: 'clicks', label: 'Clicks', value: row.metrics.clicks };
  if (row.metrics.spend !== undefined) return { key: 'spend', label: 'Spend', value: row.metrics.spend };
  return { label: 'Result', value: undefined };
}

function getEfficiencyMetric(row: InsightRowViewModel): RowMetric {
  if (row.metrics.costPerMessage !== undefined) return { key: 'costPerMessage', label: 'Cost/message', value: row.metrics.costPerMessage };
  if (row.metrics.profileVisitCost !== undefined) return { key: 'profileVisitCost', label: 'CPV', value: row.metrics.profileVisitCost };
  if (row.metrics.followCost !== undefined) return { key: 'followCost', label: 'Cost/follow', value: row.metrics.followCost };
  if (row.metrics.clickCost !== undefined) return { key: 'clickCost', label: 'CPC', value: row.metrics.clickCost };
  if (row.metrics.roas !== undefined) return { key: 'roas', label: 'ROAS', value: row.metrics.roas };
  return { label: 'Efficiency', value: undefined };
}

function renderMetricCell(row: InsightRowViewModel, metric: RowMetric) {
  const trend = metric.key ? row.metricTrends?.[metric.key] : undefined;

  return (
    <>
      <span className="action-queue-row__metric-label">{metric.label}</span>
      <strong>{renderMetric(metric.value)}</strong>
      {trend ? (
        <span className="action-queue-row__metric-trend" aria-label={`${metric.label} changed from ${trend.previousValue} to ${trend.currentValue}`}>
          <span>{trend.previousValue} -&gt; {trend.currentValue}</span>
          {trend.percentChange ? <span className={`action-queue-row__metric-change action-queue-row__metric-change--${trend.sentiment}`}>{trend.percentChange}</span> : null}
        </span>
      ) : null}
    </>
  );
}

export function ActionQueueRow({
  isExpanded,
  onToggle,
  row,
}: {
  isExpanded: boolean;
  onToggle: () => void;
  row: InsightRowViewModel;
}) {
  const primaryMetric = getPrimaryMetric(row);
  const efficiencyMetric = getEfficiencyMetric(row);
  const rowClassName = `action-queue-row${row.isNested ? ' is-nested' : ''}${isExpanded ? ' is-expanded' : ''}`;

  return (
    <>
      <tr className={rowClassName} onClick={onToggle}>
        <td>
          <button className="action-queue-row__name-button" type="button" aria-expanded={isExpanded} onClick={(event) => { event.stopPropagation(); onToggle(); }}>
            <span className="table-primary action-queue-row__name" title={row.name}>{row.name}</span>
            <span className="table-secondary action-queue-row__meta">
              {row.platform ? <span className="action-queue-row__platform">{row.platform}</span> : null}
              {row.parentName ? <span>{row.entityType === 'adSet' ? `Under ${row.parentName}` : row.parentName}</span> : null}
              <span>{row.reason}</span>
              {row.badges?.map((badge) => <span className="action-queue-row__badge" key={badge}>{badge}</span>)}
            </span>
          </button>
        </td>
        <td><InsightStatusBadge status={row.status} /></td>
        <td>{renderMetricCell(row, primaryMetric)}</td>
        <td>{renderMetricCell(row, efficiencyMetric)}</td>
        <td><strong>{row.metrics.revenue || '-'}</strong></td>
        <td><span className="action-queue-row__action">{row.actionLabel}</span></td>
      </tr>
      <tr className={`action-queue-row__drawer-row${row.isNested ? ' is-nested' : ''}`}>
        <td colSpan={6}>
          <InsightDetailDrawer detail={row.detail} isOpen={isExpanded} />
        </td>
      </tr>
    </>
  );
}
