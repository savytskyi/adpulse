import { ReportRankingBars } from './ReportRankingBars';
import type { ReportDistributionItem, ReportMetricKey } from '../../lib/reportsDashboard';

export function DistributionRankingCard({
  currency,
  emptyMessage,
  items,
  metric,
  title,
}: {
  currency?: string;
  emptyMessage: string;
  items: ReportDistributionItem[];
  metric: ReportMetricKey;
  title: string;
}) {
  return (
    <article className="panel-card nested-panel report-visual-card">
      <h4>{title}</h4>
      <ReportRankingBars currency={currency} emptyMessage={emptyMessage} items={items} metric={metric} />
    </article>
  );
}
