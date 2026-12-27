import { useState } from 'react';
import type { InsightRowViewModel } from './CommandCenter';
import { ActionQueueRow } from './ActionQueueRow';

type QueueFilter = 'all' | 'needs-action' | 'opportunities' | 'watch' | 'learning';

const filters: Array<{ id: QueueFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'needs-action', label: 'Needs action' },
  { id: 'opportunities', label: 'Opportunities' },
  { id: 'watch', label: 'Watch' },
  { id: 'learning', label: 'Learning' },
];

function matchesFilter(row: InsightRowViewModel, filter: QueueFilter) {
  switch (filter) {
    case 'needs-action':
      return row.status === 'problem'
        || row.status === 'declining'
        || row.status === 'weakening'
        || row.status === 'data-issue'
        || row.actionLabel === 'Review'
        || row.actionLabel === 'Review creative'
        || row.actionLabel === 'Review tracking'
        || row.actionLabel === 'Hold, do not scale'
        || row.actionLabel === 'Hold / review'
        || row.actionLabel === 'Pause'
        || row.actionLabel === 'Pause candidate';
    case 'opportunities':
      return row.status === 'winning' || row.status === 'rising' || row.status === 'emerging' || row.actionLabel === 'Scale' || row.actionLabel === 'Keep live';
    case 'watch':
      return row.status === 'watch';
    case 'learning':
      return row.status === 'learning';
    case 'all':
    default:
      return true;
  }
}

export function ActionQueueTable({ rows }: { rows: InsightRowViewModel[] }) {
  const [activeFilter, setActiveFilter] = useState<QueueFilter>('all');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const visibleRows = rows.filter((row) => matchesFilter(row, activeFilter));

  if (rows.length === 0) {
    return null;
  }

  return (
    <section className="panel-card action-queue" aria-labelledby="action-queue-title">
      <div className="section-header action-queue__header">
        <div>
          <span className="eyebrow">Action queue</span>
          <h2 id="action-queue-title">Every campaign and ad set</h2>
        </div>
        <div className="action-queue__filters" role="tablist" aria-label="Filter action queue">
          {filters.map((filter) => (
            <button
              aria-selected={activeFilter === filter.id}
              className={`action-queue__filter${activeFilter === filter.id ? ' is-active' : ''}`}
              key={filter.id}
              onClick={() => setActiveFilter(filter.id)}
              role="tab"
              type="button"
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      <div className="table-shell action-queue__table-shell">
        <table className="campaign-table action-queue__table">
          <thead>
            <tr>
              <th>Campaign/ad set</th>
              <th>Status</th>
              <th>Main result</th>
              <th>Efficiency</th>
              <th>Revenue</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length > 0 ? visibleRows.map((row) => (
              <ActionQueueRow
                isExpanded={expandedRowId === row.id}
                key={row.id}
                onToggle={() => setExpandedRowId((current) => (current === row.id ? null : row.id))}
                row={row}
              />
            )) : (
              <tr>
                <td colSpan={6}>
                  <p className="muted-text action-queue__empty">No rows match this filter.</p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
