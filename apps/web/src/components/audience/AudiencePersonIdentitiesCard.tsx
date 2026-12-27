import type { AudiencePersonDetailResponse } from '../../lib/types';

export function AudiencePersonIdentitiesCard({ identities }: { identities: AudiencePersonDetailResponse['identities'] }) {
  return (
    <article className="panel-card">
      <h4>Connected identities</h4>
      {identities.length > 0 ? (
        <div className="audience-chip-list">
          {identities.map((identity) => (
            <span className="audience-provider-pill" key={identity.id}>
              <strong>{identity.provider} · {identity.identityConfidence}</strong>
              {[identity.displayName, identity.username, identity.email, identity.phone].filter(Boolean).length > 0 ? (
                <span>{[identity.displayName, identity.username, identity.email, identity.phone].filter(Boolean).join(' · ')}</span>
              ) : null}
            </span>
          ))}
        </div>
      ) : <p className="muted-text">No linked identities yet.</p>}
    </article>
  );
}
