import type { InsightRowStatus } from './CommandCenter';

const statusLabels: Record<InsightRowStatus, string> = {
  winning: 'Winning',
  rising: 'Rising',
  emerging: 'Emerging',
  learning: 'Learning',
  watch: 'Watch',
  weakening: 'Weakening',
  declining: 'Declining',
  problem: 'Problem',
  'data-issue': 'Data issue',
  paused: 'Paused',
};

export function InsightStatusBadge({ status }: { status: InsightRowStatus }) {
  return <span className={`insight-status-badge insight-status-badge--${status}`}>{statusLabels[status]}</span>;
}
