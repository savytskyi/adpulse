import { formatLifetimeValue } from '../../lib/formatters';
import type { AudiencePersonDetailResponse } from '../../lib/types';

export function AudiencePersonProfileCard({
  currency,
  formatDays,
  person,
}: {
  currency: string;
  formatDays: (value: number | null) => string;
  person: AudiencePersonDetailResponse;
}) {
  const email = person.profile.email || person.identities.find((identity) => identity.email)?.email || null;
  const phone = person.profile.phone || person.identities.find((identity) => identity.phone)?.phone || null;
  const username = person.identities.find((identity) => identity.username)?.username || null;

  return (
    <article className="panel-card">
      <h4>Profile summary</h4>
      <p>Name: {person.profile.displayName || username || 'Not provided'}</p>
      <p>Email: {email || 'Not provided'}</p>
      <p>Phone: {phone || 'Not provided'}</p>
      <p>Username: {username || 'Not provided'}</p>
      <p>LTV: {formatLifetimeValue({ amount: person.profile.purchaseCount > 0 || person.profile.ltvCurrency ? person.profile.ltvAmount : null, currency: person.profile.ltvCurrency, exact: person.profile.ltvExact, byCurrency: person.profile.ltvByCurrency }, currency)}</p>
      <p>Time to purchase: {formatDays(person.attributionSummary.timeToPurchaseDays)}</p>
    </article>
  );
}
