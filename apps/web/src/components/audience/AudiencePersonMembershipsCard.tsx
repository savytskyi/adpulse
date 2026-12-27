import { humanizeStatus } from '../../lib/formatters';
import type { AudiencePersonDetailResponse } from '../../lib/types';

export function AudiencePersonMembershipsCard({ memberships }: { memberships: AudiencePersonDetailResponse['memberships'] }) {
  return (
    <article className="panel-card">
      <h4>Community memberships</h4>
      {memberships.map((membership) => (
        <p key={membership.id}>{membership.source.name} · {humanizeStatus(membership.status)}</p>
      ))}
    </article>
  );
}
