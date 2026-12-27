import { formatMoney, formatRelativeDate, humanizeStatus } from '../../lib/formatters';
import type { AudiencePersonDetailResponse } from '../../lib/types';

const modelLabels: Record<string, string> = {
  community_aware: 'Recommended',
  first_touch: 'First touch',
  last_touch: 'Last touch',
  linear: 'Linear',
};

export function AudiencePersonAttributionCard({ attributionSummary }: { attributionSummary: AudiencePersonDetailResponse['attributionSummary'] }) {
  return (
    <article className="panel-card">
      <h4>Attribution/UTM data</h4>
      <p>First touch: {attributionSummary.firstTouch?.utmSource || attributionSummary.firstTouch?.sourceName || 'n/a'}</p>
      <p>Campaign: {attributionSummary.firstTouch?.utmCampaign || 'n/a'}</p>
      <p>First purchase: {formatRelativeDate(attributionSummary.firstPurchaseAt)}</p>
      <h5>Attribution model revenue</h5>
      {attributionSummary.modelCredits.length > 0 ? (
        <ul className="attribution-credit-list">
          {attributionSummary.modelCredits.map((credit) => (
            <li key={`${credit.model}-${credit.currency}`}>
              <span>{modelLabels[credit.model] || humanizeStatus(credit.model)}</span>
              <strong>
                {formatMoney(credit.revenueCredit, credit.currency)} · {credit.touchCount} touch{credit.touchCount === 1 ? '' : 'es'}
              </strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted-text">No model credits recorded yet.</p>
      )}
    </article>
  );
}
