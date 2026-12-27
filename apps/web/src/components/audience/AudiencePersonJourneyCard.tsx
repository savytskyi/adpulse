import { formatMoney, formatRelativeDate, humanizeStatus } from '../../lib/formatters';
import type { AudiencePersonDetailResponse } from '../../lib/types';

type JourneyItem = {
  id: string;
  occurredAt: string;
  title: string;
  detail: string;
  amount?: string | null;
};

function eventDetail(event: AudiencePersonDetailResponse['timeline'][number]) {
  const parts = [
    event.provider,
    event.sourceName,
    event.utmSource ? `source: ${event.utmSource}` : null,
    event.utmCampaign ? `campaign: ${event.utmCampaign}` : null,
  ].filter(Boolean);

  return parts.join(' · ') || 'Audience event';
}

function buildJourneyItems(person: AudiencePersonDetailResponse): JourneyItem[] {
  const items: JourneyItem[] = [
    {
      id: `first-seen:${person.profile.id}`,
      occurredAt: person.profile.firstSeenAt,
      title: 'First seen',
      detail: 'Person record created',
    },
    ...person.identities.map((identity) => ({
      id: `identity:${identity.id}`,
      occurredAt: identity.firstSeenAt,
      title: `${humanizeStatus(identity.provider)} identity linked`,
      detail: [identity.displayName, identity.username, identity.email, identity.phone, humanizeStatus(identity.identityConfidence)].filter(Boolean).join(' · '),
    })),
    ...person.memberships.flatMap((membership) => [
      membership.joinedAt ? {
        id: `membership-joined:${membership.id}`,
        occurredAt: membership.joinedAt,
        title: `Joined ${membership.source.name}`,
        detail: `${humanizeStatus(membership.provider)} · ${humanizeStatus(membership.status)}`,
      } : null,
      membership.leftAt ? {
        id: `membership-left:${membership.id}`,
        occurredAt: membership.leftAt,
        title: `Left ${membership.source.name}`,
        detail: humanizeStatus(membership.provider),
      } : null,
    ].filter((item): item is JourneyItem => Boolean(item))),
    ...person.timeline.map((event) => ({
      id: `event:${event.id}`,
      occurredAt: event.occurredAt,
      title: humanizeStatus(event.eventType),
      detail: eventDetail(event),
      amount: event.amount !== null ? formatMoney(event.amount, event.currency || person.profile.ltvCurrency || undefined) : null,
    })),
    ...person.purchases.map((purchase) => ({
      id: `purchase:${purchase.id}`,
      occurredAt: purchase.occurredAt,
      title: 'Purchase recorded',
      detail: [purchase.provider, purchase.productId, purchase.planId, purchase.attributionMethod ? `attribution: ${humanizeStatus(purchase.attributionMethod)}` : null].filter(Boolean).join(' · '),
      amount: formatMoney(purchase.amount, purchase.currency),
    })),
    ...person.revenue.map((payment) => ({
      id: `revenue:${payment.id}`,
      occurredAt: payment.occurredAt,
      title: 'Payment record linked',
      detail: [payment.provider, payment.sourceLabel, payment.productName].filter(Boolean).join(' · '),
      amount: formatMoney(payment.amount, payment.currency),
    })),
  ];

  return items.sort((left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime());
}

export function AudiencePersonJourneyCard({ person }: { person: AudiencePersonDetailResponse }) {
  const items = buildJourneyItems(person);

  return (
    <section className="panel-card">
      <h4>Complete path</h4>
      <p className="muted-text">Chronological view of the profile, identities, audience events, conversation milestones, and linked payments we have for this person.</p>
      {items.length > 0 ? (
        <div className="conversation-timeline-list">
          {items.map((item) => (
            <article className="conversation-timeline-item" key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <p>{formatRelativeDate(item.occurredAt)} · {item.detail || 'No extra detail'}</p>
              </div>
              {item.amount ? <span>{item.amount}</span> : null}
            </article>
          ))}
        </div>
      ) : <p className="muted-text">No journey events recorded yet.</p>}
    </section>
  );
}
