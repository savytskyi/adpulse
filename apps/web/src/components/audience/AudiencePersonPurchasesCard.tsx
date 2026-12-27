import { formatMoney, formatRelativeDate } from '../../lib/formatters';
import type { AudiencePersonDetailResponse } from '../../lib/types';

export function AudiencePersonPurchasesCard({ purchases }: { purchases: AudiencePersonDetailResponse['purchases'] }) {
  return (
    <section className="panel-card">
      <h4>Purchases</h4>
      {purchases.map((purchase) => (
        <p key={purchase.id}>{purchase.provider} · {formatMoney(purchase.amount, purchase.currency)} · {formatRelativeDate(purchase.occurredAt)}</p>
      ))}
    </section>
  );
}
