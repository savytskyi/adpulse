import type { InsightCardViewModel } from './CommandCenter';

export function InsightMetricDelta({ chip }: { chip: NonNullable<InsightCardViewModel['chips']>[number] }) {
  return (
    <span className={`insight-metric-delta insight-metric-delta--${chip.sentiment}`} data-direction={chip.direction}>
      {chip.label}
    </span>
  );
}
