import { InfoTooltip } from '../InfoTooltip';
import { ReportDonutChart } from './ReportDonutChart';
import type { ReportDistributionItem } from '../../lib/reportsDashboard';

export function SpendByPlatformCard({
  currency,
  items,
}: {
  currency?: string;
  items: ReportDistributionItem[];
}) {
  return (
    <article className="panel-card nested-panel report-visual-card">
      <div className="report-visual-card__header">
        <h4>Spend by platform</h4>
        <InfoTooltip content="Shows how much of the selected spend came from each ad platform." label="Platform spend" />
      </div>
      <ReportDonutChart currency={currency} items={items} />
    </article>
  );
}
