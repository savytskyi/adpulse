import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AudiencePersonAttributionCard } from '../components/audience/AudiencePersonAttributionCard';
import { AudiencePersonIdentitiesCard } from '../components/audience/AudiencePersonIdentitiesCard';
import { AudiencePersonJourneyCard } from '../components/audience/AudiencePersonJourneyCard';
import { AudiencePersonMembershipsCard } from '../components/audience/AudiencePersonMembershipsCard';
import { AudiencePersonProfileCard } from '../components/audience/AudiencePersonProfileCard';
import { AudiencePersonPurchasesCard } from '../components/audience/AudiencePersonPurchasesCard';
import { AudienceRawEventsCard } from '../components/audience/AudienceRawEventsCard';
import { useAuth } from '../context/AuthContext';
import { audienceApi } from '../lib/api';
import { formatLifetimeValue, formatNumber, formatRelativeDate } from '../lib/formatters';
import type { AudiencePersonDetailResponse } from '../lib/types';

function formatDays(value: number | null) {
  return value === null ? 'n/a' : `${formatNumber(value, 1)} days`;
}

function personTitle(person: AudiencePersonDetailResponse) {
  const username = person.identities.find((identity) => identity.username)?.username || null;
  const email = person.profile.email || person.identities.find((identity) => identity.email)?.email || null;
  const phone = person.profile.phone || person.identities.find((identity) => identity.phone)?.phone || null;
  return person.profile.displayName || email || phone || username || 'Anonymous person';
}

function contactLine(person: AudiencePersonDetailResponse) {
  const email = person.profile.email || person.identities.find((identity) => identity.email)?.email || null;
  const phone = person.profile.phone || person.identities.find((identity) => identity.phone)?.phone || null;
  const username = person.identities.find((identity) => identity.username)?.username || null;
  return [email, phone, username].filter(Boolean).join(' · ') || 'No contact handle recorded yet';
}

export function PersonProfilePage() {
  const { personId } = useParams();
  const { token, user } = useAuth();
  const [person, setPerson] = useState<AudiencePersonDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const currency = user?.preferredCurrency || 'EUR';

  useEffect(() => {
    if (!token || !personId) {
      setPerson(null);
      setLoading(false);
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);
    audienceApi.getPerson(token, personId)
      .then((nextPerson) => {
        if (requestIdRef.current === requestId) {
          setPerson(nextPerson);
        }
      })
      .catch((loadError) => {
        if (requestIdRef.current === requestId) {
          setPerson(null);
          setError(loadError instanceof Error ? loadError.message : 'Unable to load person profile');
        }
      })
      .finally(() => {
        if (requestIdRef.current === requestId) {
          setLoading(false);
        }
      });
  }, [personId, token]);

  if (loading) {
    return <p>Loading person profile...</p>;
  }

  if (!person) {
    return (
      <div className="page-stack audience-page">
        <section className="panel-card audience-hero-card">
          <span className="eyebrow">Person profile</span>
          <h2>Person not available</h2>
          {error ? <p className="error-text">{error}</p> : <p className="muted-text">No person id was provided.</p>}
          <Link className="secondary-button" to="/app/audience">Back to Audience</Link>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack audience-page">
      <section className="panel-card audience-hero-card">
        <div className="section-header">
          <div>
            <span className="eyebrow">Person profile</span>
            <h2>{personTitle(person)}</h2>
            <p>{contactLine(person)}</p>
          </div>
          <div className="audience-tab-row">
            <Link className="secondary-button" to="/app/audience">Audience</Link>
            <Link className="secondary-button" to="/app/conversations">Conversations</Link>
          </div>
        </div>
      </section>

      <section className="metric-card-grid metric-card-grid--compact">
        <article className="metric-card">
          <span className="metric-card__label">Lifetime value</span>
          <strong>{formatLifetimeValue({ amount: person.profile.ltvAmount, currency: person.profile.ltvCurrency, exact: person.profile.ltvExact, byCurrency: person.profile.ltvByCurrency }, currency)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Purchases</span>
          <strong>{formatNumber(person.profile.purchaseCount, 0)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">First seen</span>
          <strong>{formatRelativeDate(person.profile.firstSeenAt)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Last activity</span>
          <strong>{formatRelativeDate(person.profile.lastSeenAt)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Time to first purchase</span>
          <strong>{formatDays(person.attributionSummary.timeToPurchaseDays)}</strong>
        </article>
      </section>

      <div className="page-grid two-up">
        <AudiencePersonProfileCard currency={currency} formatDays={formatDays} person={person} />
        <AudiencePersonIdentitiesCard identities={person.identities} />
        <AudiencePersonMembershipsCard memberships={person.memberships} />
        <AudiencePersonAttributionCard attributionSummary={person.attributionSummary} />
      </div>
      <AudiencePersonJourneyCard person={person} />
      <AudiencePersonPurchasesCard purchases={person.purchases} />
      <AudienceRawEventsCard rawEvents={person.rawEvents} />
    </div>
  );
}
