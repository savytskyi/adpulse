import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AudienceGrowthMiniBarChart } from '../components/audience/AudienceGrowthMiniBarChart';
import { AudienceIdentitySplitCard } from '../components/audience/AudienceIdentitySplitCard';
import { AudienceMetricCard } from '../components/audience/AudienceMetricCard';
import { AudiencePersonAttributionCard } from '../components/audience/AudiencePersonAttributionCard';
import { AudiencePersonIdentitiesCard } from '../components/audience/AudiencePersonIdentitiesCard';
import { AudiencePersonJourneyCard } from '../components/audience/AudiencePersonJourneyCard';
import { AudiencePersonMembershipsCard } from '../components/audience/AudiencePersonMembershipsCard';
import { AudiencePersonProfileCard } from '../components/audience/AudiencePersonProfileCard';
import { AudiencePersonPurchasesCard } from '../components/audience/AudiencePersonPurchasesCard';
import { AudienceRawEventsCard } from '../components/audience/AudienceRawEventsCard';
import { AudienceSourceCard } from '../components/audience/AudienceSourceCard';
import { AudienceSourceMetricListCard } from '../components/audience/AudienceSourceMetricListCard';
import { AudienceWebhookCard } from '../components/audience/AudienceWebhookCard';
import { RecentAudienceEventsCard } from '../components/audience/RecentAudienceEventsCard';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { audienceApi } from '../lib/api';
import { formatLifetimeValue, formatMoney, formatNumber, formatRelativeDate, humanizeStatus } from '../lib/formatters';
import type { AudiencePersonDetailResponse } from '../lib/types';

function useAudienceDataset<T>(request: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const completedRequest = useRef<typeof request>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    void request().then(
      (result) => {
        if (!active) return;
        completedRequest.current = request;
        setData(result);
      },
      () => { if (active) setError(true); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, attempt]);

  return { data, currentData: completedRequest.current === request ? data : null, setData, loading, error, retry: () => setAttempt((previous) => previous + 1) };
}

function DatasetStatus({ label, dataset }: {
  label: string;
  dataset: { loading: boolean; error: boolean; retry: () => void };
}) {
  if (dataset.loading) return <p role="status">Loading {label}…</p>;
  if (!dataset.error) return null;
  return (
    <div role="alert">
      <p className="error-text">Unable to load {label}.</p>
      <button className="secondary-button" onClick={dataset.retry} type="button">Retry {label}</button>
    </div>
  );
}

type AudienceTab = 'overview' | 'people' | 'sources' | 'webhook';

const audienceTabs: Array<{ id: AudienceTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'people', label: 'People' },
  { id: 'sources', label: 'Sources' },
  { id: 'webhook', label: 'Webhook setup' },
];

const sourceProviderCatalog = [
  'telegram',
  'discord',
  'slack',
  'instagram',
  'facebook',
  'website',
  'stripe',
  'wayforpay',
  'shopify',
  'csv',
  'custom',
];

function ProviderPills({ providers }: { providers: string[] }) {
  if (providers.length === 0) {
    return <span className="muted-text">None yet</span>;
  }

  return (
    <div className="audience-provider-pills">
      {providers.map((provider) => (
        <span className="audience-provider-pill" key={provider}>{humanizeStatus(provider)}</span>
      ))}
    </div>
  );
}

function formatDays(value: number | null) {
  return value === null ? 'n/a' : `${formatNumber(value, 1)} days`;
}

export function AudiencePage() {
  const { token } = useAuth();
  const { selectedWorkspace } = useWorkspace();
  const [activeTab, setActiveTab] = useState<AudienceTab>('overview');
  // Reset retained data and request state as soon as the workspace or access changes.
  return token ? <WorkspaceAudience activeTab={activeTab} setActiveTab={setActiveTab} key={JSON.stringify([selectedWorkspace?.id, selectedWorkspace?.canWrite])} token={token} /> : null;
}

function WorkspaceAudience({ activeTab, setActiveTab, token }: {
  activeTab: AudienceTab;
  setActiveTab: (tab: AudienceTab) => void;
  token: string;
}) {
  const { user } = useAuth();
  const { selectedWorkspace } = useWorkspace();
  const [selectedPerson, setSelectedPerson] = useState<AudiencePersonDetailResponse | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [peopleQuery, setPeopleQuery] = useState<{ search?: string; cursors: string[] }>({ cursors: [] });
  const [error, setError] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const isWorkspaceReadOnly = selectedWorkspace ? !selectedWorkspace.canWrite : false;
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);

  const overviewDataset = useAudienceDataset(useCallback(() => audienceApi.getOverview(token), [token]));
  const peopleDataset = useAudienceDataset(useCallback(() => audienceApi.listPeople(token, {
    search: peopleQuery.search,
    ...(peopleQuery.cursors.length ? { cursor: peopleQuery.cursors[peopleQuery.cursors.length - 1] } : {}),
  }), [token, peopleQuery]));
  const sourcesDataset = useAudienceDataset(useCallback(() => audienceApi.listSources(token), [token]));
  const eventsDataset = useAudienceDataset(useCallback(() => audienceApi.listEvents(token), [token]));
  const webhookDataset = useAudienceDataset(useCallback(() => isWorkspaceReadOnly
    ? Promise.resolve(null) : audienceApi.getWebhookSetup(token), [isWorkspaceReadOnly, token]));
  const { data: overview } = overviewDataset;
  const { currentData: people } = peopleDataset;
  const { data: sources } = sourcesDataset;
  const { data: events } = eventsDataset;
  const { data: webhook, setData: setWebhook } = webhookDataset;

  useEffect(() => {
    if (!selectedPersonId) return;
    let active = true;
    void audienceApi.getPerson(token, selectedPersonId).then(
      (person) => {
        if (active) setSelectedPerson(person);
      },
      (failure) => {
        if (active) setDetailError(failure instanceof Error ? failure.message : 'Unable to load person');
      },
    );
    return () => { active = false; };
  }, [selectedPersonId, detailAttempt, token]);

  function openPersonDetail(personId: string) {
    if (personId === selectedPersonId && !detailError) return;
    setSelectedPerson(null);
    setDetailError(null);
    setSelectedPersonId(personId);
    setDetailAttempt((attempt) => attempt + 1);
  }

  function closePersonDetail() {
    setSelectedPerson(null);
    setSelectedPersonId(null);
    setDetailError(null);
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    closePersonDetail();
    setPeopleQuery({ search: search.trim() || undefined, cursors: [] });
  }

  async function handleRotateSecret() {
    if (!token) {
      return;
    }

    if (isWorkspaceReadOnly) {
      setError('Only the workspace owner can rotate audience webhook secrets. Guests can view audience data.');
      return;
    }

    setRotating(true);
    setError(null);
    try {
      setWebhook(await audienceApi.rotateWebhookSecret(token));
    } catch (rotateError) {
      setError(rotateError instanceof Error ? rotateError.message : 'Unable to rotate webhook secret');
    } finally {
      setRotating(false);
    }
  }

  const currency = overview?.cards.ltvCurrency || user?.preferredCurrency || 'EUR';
  const connectedProviderSet = new Set(sources?.sources.map((source) => source.provider));

  return (
    <div className="page-stack audience-page">
      <section className="panel-card audience-hero-card">
        <div className="section-header">
          <div>
            <span className="eyebrow">Audience CRM</span>
            <h2>People and customer journeys</h2>
            <p>Track identified people, anonymous/social-only people, matched identities, possible duplicates, and attribution confidence without claiming every platform exposes email or phone.</p>
          </div>
          <div className="audience-tab-row" role="tablist">
            {audienceTabs.map((tab) => (
              <button
                className={`metric-pill ${activeTab === tab.id ? 'is-active' : ''}`}
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        {error ? <p className="error-text">{error}</p> : null}
      </section>

      {activeTab === 'overview' ? <DatasetStatus dataset={overviewDataset} label="audience overview" /> : null}
      {activeTab === 'overview' && overview ? (
        <>
          {overview.warnings?.length ? (
            <section className="panel-card" role="status">
              {overview.warnings.map((warning) => <p key={warning.message}>{warning.message}</p>)}
            </section>
          ) : null}
          <section className="metric-card-grid metric-card-grid--compact">
            <AudienceMetricCard label="Total people" value={formatNumber(overview.cards.totalPeople, 0)} />
            <AudienceMetricCard label="New people this period" value={formatNumber(overview.cards.newPeopleThisPeriod, 0)} detail="Last 30 days" />
            <AudienceMetricCard label="Identified people" value={formatNumber(overview.cards.identifiedPeople, 0)} detail="Email or phone available" />
            <AudienceMetricCard label="Anonymous/social-only people" value={formatNumber(overview.cards.anonymousSocialOnlyPeople, 0)} />
            <AudienceMetricCard label="Customers" value={formatNumber(overview.cards.customers, 0)} />
            <AudienceMetricCard label="Total LTV" value={formatMoney(overview.cards.totalLtv, currency)} />
            <AudienceMetricCard label="Average time to purchase" value={formatDays(overview.cards.averageTimeToPurchaseDays)} />
            <AudienceMetricCard label="Best source by LTV" value={overview.cards.bestSourceByLtv?.name || 'n/a'} detail={overview.cards.bestSourceByLtv ? formatMoney(overview.cards.bestSourceByLtv.ltv, currency) : undefined} />
          </section>

          <section className="page-grid two-up audience-report-grid">
            <AudienceGrowthMiniBarChart points={overview.reports.audienceGrowthOverTime} />
            <AudienceIdentitySplitCard split={overview.reports.identifiedVsAnonymous} />
            <AudienceSourceMetricListCard
              items={overview.reports.ltvBySource.map((source) => ({ id: source.sourceId, label: source.sourceName, value: formatMoney(source.ltv, currency) }))}
              title="LTV by source"
            />
            <AudienceSourceMetricListCard
              items={overview.reports.purchasesBySource.map((source) => ({ id: source.sourceId, label: source.sourceName, value: formatNumber(source.purchases, 0) }))}
              title="Purchases by source"
            />
          </section>
        </>
      ) : null}

      {activeTab === 'people' ? (
        <section className="panel-card">
          <div className="section-header">
            <div>
              <h3>People list</h3>
              <p>Search by name, email, phone, or username. Raw message payloads stay redacted in customer-facing person details.</p>
            </div>
            <form className="audience-search-form" onSubmit={handleSearchSubmit}>
              <input aria-label="Search people" onChange={(event) => setSearch(event.target.value)} placeholder="Search people" value={search} />
              <button className="secondary-button" type="submit">Search</button>
            </form>
          </div>

          <DatasetStatus dataset={peopleDataset} label="people" />
          <div className="table-shell">
            <table className="campaign-table audience-people-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Contact</th>
                  <th>Identities</th>
                  <th>First seen</th>
                  <th>Last activity</th>
                  <th>Communities</th>
                  <th>Purchases</th>
                  <th>LTV</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(people?.people || []).map((person) => (
                  <tr className="integration-account-row" key={person.id} onClick={() => openPersonDetail(person.id)}>
                    <td>
                      <button
                        className="link-button"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPersonDetail(person.id);
                        }}
                        type="button"
                      >
                        {person.name}
                      </button>
                      <p><Link className="link-button" onClick={(event) => event.stopPropagation()} to={`/app/people/${person.id}`}>Open profile</Link></p>
                    </td>
                    <td>{person.email || person.phone || person.username || <span className="muted-text">No contact handle yet</span>}</td>
                    <td><ProviderPills providers={person.providers} /></td>
                    <td>{formatRelativeDate(person.firstSeenAt)}</td>
                    <td>{formatRelativeDate(person.lastSeenAt)}</td>
                    <td>{formatNumber(person.communitiesJoined, 0)}</td>
                    <td>{formatNumber(person.purchases, 0)}</td>
                    <td>{formatLifetimeValue({ amount: person.ltv, currency: person.ltvCurrency, exact: person.ltvExact, byCurrency: person.ltvByCurrency }, currency)}</td>
                    <td>{humanizeStatus(person.status)}</td>
                  </tr>
                ))}
                {people && !peopleDataset.loading && !peopleDataset.error && people.people.length === 0 ? (
                  <tr><td className="muted-text" colSpan={9}>No people found.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {peopleQuery.cursors.length > 0 || people?.nextCursor ? (
            <nav aria-label="People pages" className="audience-tab-row">
              <button className="secondary-button" disabled={!peopleQuery.cursors.length || peopleDataset.loading} onClick={() => {
                closePersonDetail();
                setPeopleQuery({ ...peopleQuery, cursors: peopleQuery.cursors.slice(0, -1) });
              }} type="button">Previous</button>
              <button className="secondary-button" disabled={!people?.nextCursor || peopleDataset.loading || peopleDataset.error} onClick={() => {
                closePersonDetail();
                if (people?.nextCursor) setPeopleQuery({ ...peopleQuery, cursors: [...peopleQuery.cursors, people.nextCursor] });
              }} type="button">Next</button>
            </nav>
          ) : null}

          {selectedPersonId && !selectedPerson ? (
            <div className="audience-person-detail">
              {detailError ? (
                <>
                  <p className="error-text" role="alert">{detailError}</p>
                  <button className="secondary-button" onClick={() => openPersonDetail(selectedPersonId)} type="button">Retry person detail</button>
                </>
              ) : <p role="status">Loading person detail…</p>}
              <button className="secondary-button" onClick={closePersonDetail} type="button">Close detail</button>
            </div>
          ) : null}
          {selectedPerson ? (
            <section className="audience-person-detail">
              <div className="section-header">
                <div>
                  <h3>{selectedPerson.profile.displayName || selectedPerson.profile.email || selectedPerson.profile.phone || 'Anonymous person'}</h3>
                  <p>Matched identities and attribution confidence are shown separately from raw event debugging.</p>
                </div>
                <div className="audience-tab-row">
                  <Link className="secondary-button" to={`/app/people/${selectedPerson.profile.id}`}>Open full profile</Link>
                  <button className="secondary-button" onClick={closePersonDetail} type="button">Close detail</button>
                </div>
              </div>
              <div className="page-grid two-up">
                <AudiencePersonProfileCard currency={currency} formatDays={formatDays} person={selectedPerson} />
                <AudiencePersonIdentitiesCard identities={selectedPerson.identities} />
                <AudiencePersonMembershipsCard memberships={selectedPerson.memberships} />
                <AudiencePersonAttributionCard attributionSummary={selectedPerson.attributionSummary} />
              </div>
              <AudiencePersonJourneyCard person={selectedPerson} />
              <AudiencePersonPurchasesCard purchases={selectedPerson.purchases} />
              <AudienceRawEventsCard rawEvents={selectedPerson.rawEvents} />
            </section>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'sources' ? (
        <section className="panel-card">
          <h3>Sources</h3>
          <p>Sources are provider-agnostic. Social platforms are treated as audience/profile/engagement sources unless they explicitly provide stronger identity data.</p>
          <DatasetStatus dataset={sourcesDataset} label="sources" />
          {sources ? <>
            <div className="audience-source-grid">
              {sourceProviderCatalog.map((provider) => (
                <AudienceSourceCard isConnected={connectedProviderSet.has(provider)} key={provider} provider={provider} />
              ))}
            </div>
            <div className="table-shell">
              <table className="campaign-table">
                <thead><tr><th>Name</th><th>Provider</th><th>Type</th><th>Members</th><th>Events</th><th>Status</th></tr></thead>
                <tbody>
                  {(sources?.sources || []).map((source) => (
                    <tr key={source.id}>
                      <td>{source.name}</td>
                      <td>{source.providerLabel}</td>
                      <td>{humanizeStatus(source.sourceType)}</td>
                      <td>{formatNumber(source.membershipCount, 0)}</td>
                      <td>{formatNumber(source.eventCount, 0)}</td>
                      <td>{humanizeStatus(source.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </> : null}
        </section>
      ) : null}

      {activeTab === 'webhook' && !isWorkspaceReadOnly ? <DatasetStatus dataset={webhookDataset} label="webhook setup" /> : null}
      {activeTab === 'webhook' ? (
        isWorkspaceReadOnly ? (
          <section className="panel-card">
            <h3>Webhook setup</h3>
            <p className="muted-text">Only the workspace owner can view or rotate audience webhook secrets. Guests can view audience data.</p>
          </section>
        ) : webhook ? <AudienceWebhookCard onRotateSecret={() => void handleRotateSecret()} rotating={rotating} webhook={webhook} /> : null
      ) : null}

      <DatasetStatus dataset={eventsDataset} label="recent audience events" />
      {events?.events?.length ? <RecentAudienceEventsCard events={events.events} /> : null}
    </div>
  );
}
