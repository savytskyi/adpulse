import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PlatformIcon } from '../components/PlatformIcon';
import { useAuth } from '../context/AuthContext';
import { adPulseApi } from '../lib/api';
import { isReportDateValue } from '../lib/reportDateRange';
import { useReportRequest } from '../hooks/useReportRequest';
import { formatCount, formatNumber, formatRelativeDate, humanizeStatus } from '../lib/formatters';
import type {
  ConversationEventItem,
  ConversationEventsResponse,
  ConversationSummaryResponse,
} from '../lib/types';

const TABLE_EMPTY_VALUE = 'N/A';
const combinedStartInboundProviders = new Set([
  'facebook_messenger',
  'instagram_messaging',
  'whatsapp_business',
  'whatsapp_business_messaging',
]);

function formatDays(value: number | null) {
  return value === null ? 'n/a' : `${formatNumber(value, 1)} days`;
}

function formatPercent(value: number | null) {
  return value === null ? 'n/a' : `${formatNumber(value, 1)}%`;
}

function combinesConversationStartAndInbound(provider: string) {
  return combinedStartInboundProviders.has(provider);
}

function normalizeConversationEventTypeForDisplay(eventType: string, provider?: string) {
  return provider && combinesConversationStartAndInbound(provider) && eventType === 'first_inbound_message'
    ? 'conversation_started'
    : eventType;
}

function conversationEventTypeLabel(eventType: string, provider?: string) {
  switch (normalizeConversationEventTypeForDisplay(eventType, provider)) {
    case 'conversation_started':
      return 'Conversation started';
    case 'first_inbound_message':
      return 'First customer message';
    case 'first_outbound_message':
      return 'First team reply';
    default:
      return humanizeStatus(eventType);
  }
}

function conversationEventTypeTitle(eventType: string, provider?: string) {
  switch (normalizeConversationEventTypeForDisplay(eventType, provider)) {
    case 'conversation_started':
      return 'The conversation record was opened for this person. For Messenger, Instagram, and WhatsApp this is created from the first received message.';
    case 'first_inbound_message':
      return 'The first message received from the customer in this conversation.';
    case 'first_outbound_message':
      return 'The first message sent by your team or account in this conversation.';
    default:
      return humanizeStatus(eventType);
  }
}

function ConversationEventType({ event }: { event: ConversationEventItem }) {
  return <span className="audience-provider-pill" title={conversationEventTypeTitle(event.eventType, event.provider)}>{conversationEventTypeLabel(event.eventType, event.provider)}</span>;
}

const conversationProviderLabels: Record<string, string> = {
  facebook_messenger: 'Facebook Messenger',
  instagram_messaging: 'Instagram Messaging',
  telegram: 'Telegram',
  telegram_messaging: 'Telegram',
  whatsapp_business: 'WhatsApp Business',
  whatsapp_business_messaging: 'WhatsApp Business',
};

function conversationProviderLabel(provider: string) {
  return conversationProviderLabels[provider] || humanizeStatus(provider);
}

function ConversationProviderIcon({ provider }: { provider: string }) {
  const label = conversationProviderLabel(provider);

  return (
    <span aria-label={label} className="conversation-provider-icon" role="img" title={label}>
      <PlatformIcon platform={provider} size={18} />
    </span>
  );
}

function formatProviderAccount(event: ConversationEventItem) {
  return event.providerAccountLabel || event.providerAccountId || null;
}

function providerAccountOptionLabel(account: { provider: string; providerAccountId: string; displayName: string | null; count: number }, includeProvider: boolean) {
  const label = account.displayName || account.providerAccountId;
  const provider = includeProvider ? `${conversationProviderLabel(account.provider)} · ` : '';
  const count = account.count > 0 ? ` (${formatCount(account.count, 0)})` : '';

  return `${provider}${label}${count}`;
}

function shortId(value: string) {
  return value.length > 8 ? value.slice(0, 8) : value;
}

function formatConversationPerson(event: ConversationEventItem) {
  if (event.personLabel) {
    return event.personLabel;
  }

  if (!event.personId) {
    return 'Unknown person';
  }

  if (event.provider === 'instagram_messaging') {
    return `Instagram user ${shortId(event.personId)}`;
  }

  if (event.provider === 'facebook_messenger') {
    return `Messenger user ${shortId(event.personId)}`;
  }

  if (event.provider === 'whatsapp_business' || event.provider === 'whatsapp_business_messaging') {
    return `WhatsApp user ${shortId(event.personId)}`;
  }

  return `Person ${shortId(event.personId)}`;
}

function formatConversationPersonContact(event: ConversationEventItem) {
  return event.personEmail || event.personPhone || event.personUsername || null;
}

function formatConversationSource(event: ConversationEventItem) {
  if (event.sourceCampaign) {
    return event.sourceCampaign;
  }

  if (event.sourceToken) {
    return event.sourceToken;
  }

  if (event.sourceType && event.sourceType !== 'unknown') {
    return humanizeStatus(event.sourceType);
  }

  return TABLE_EMPTY_VALUE;
}

function formatConversationConfidence(event: ConversationEventItem) {
  if (event.converted !== true) {
    return TABLE_EMPTY_VALUE;
  }

  return event.attributionConfidence && event.attributionConfidence !== 'unknown'
    ? humanizeStatus(event.attributionConfidence)
    : 'unknown';
}

function conversationStartPairKey(event: ConversationEventItem) {
  const eventKey = event.conversationId
    ? `conversation:${event.conversationId}`
    : `person:${event.personId || ''}|account:${event.providerAccountId || ''}|at:${event.occurredAt}`;

  return `${event.provider}|${eventKey}`;
}

function conversationStartPairKeyByTimestamp(event: ConversationEventItem) {
  return [
    event.provider,
    event.personId || '',
    event.providerAccountId || '',
    event.occurredAt,
  ].join('|');
}

function collapseCombinedConversationEvents(events: ConversationEventItem[]) {
  const startedKeys = new Set(events
    .filter((event) => combinesConversationStartAndInbound(event.provider) && event.eventType === 'conversation_started')
    .map(conversationStartPairKey));

  const startedTimestampKeys = new Set(events
    .filter((event) => combinesConversationStartAndInbound(event.provider) && event.eventType === 'conversation_started')
    .map(conversationStartPairKeyByTimestamp));

  return events.filter((event) => !(combinesConversationStartAndInbound(event.provider)
    && event.eventType === 'first_inbound_message'
    && (startedKeys.has(conversationStartPairKey(event))
      || (!event.conversationId && startedTimestampKeys.has(conversationStartPairKeyByTimestamp(event))))));
}

export function ConversationsPage() {
  const { token } = useAuth();
  const [providerFilter, setProviderFilter] = useState('');
  const [providerAccountFilter, setProviderAccountFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [startDateFilter, setStartDateFilter] = useState('');
  const [endDateFilter, setEndDateFilter] = useState('');
  const [convertedOnly, setConvertedOnly] = useState(false);
  const [settledSource, setSettledSource] = useState('');
  const search = sourceFilter.trim();

  useEffect(() => {
    const timeout = window.setTimeout(() => setSettledSource(search), 350);
    return () => window.clearTimeout(timeout);
  }, [search]);

  const invalidDate = (startDateFilter && !isReportDateValue(startDateFilter)) || (endDateFilter && !isReportDateValue(endDateFilter));
  const reversedDates = Boolean(startDateFilter && endDateFilter && endDateFilter < startDateFilter);
  const dateError = invalidDate ? 'Enter valid conversation dates.' : reversedDates ? 'End date must be on or after start date.' : null;
  const filters = {
    provider: providerFilter || undefined,
    providerAccountId: providerAccountFilter || undefined,
    source: settledSource || undefined,
    startDate: startDateFilter || undefined,
    endDate: endDateFilter || undefined,
    convertedOnly: convertedOnly || undefined,
  };
  const searchPending = search !== settledSource;
  const { response, loading, error } = useReportRequest<{ summary: ConversationSummaryResponse; events: ConversationEventsResponse }>({
    key: token && !dateError && !searchPending ? JSON.stringify([token, filters]) : null,
    load: async (signal) => {
      const [summary, events] = await Promise.all([
        adPulseApi.getConversationSummary(token!, filters, signal),
        adPulseApi.getConversationEvents(token!, 50, filters, signal),
      ]);
      return { summary, events };
    },
    fallbackError: 'Unable to load conversations',
    context: { area: 'conversations' },
  });
  const { summary, events } = response || {};

  const recentEvents = events?.events || summary?.recentConversationEvents;
  const displayedRecentEvents = useMemo(() => collapseCombinedConversationEvents(recentEvents || []), [recentEvents]);
  const conversionRate = useMemo(() => {
    if (!summary || summary.totalConversationsStarted === 0) {
      return null;
    }

    return summary.conversionRateFromConversation ?? (summary.convertedConversations / summary.totalConversationsStarted) * 100;
  }, [summary]);
  const bestChannel = summary?.bestChannel || summary?.topChannel || null;
  const providerAccountOptions = (summary?.providerAccounts || [])
    .filter((account) => !providerFilter || account.provider === providerFilter);
  const showCampaignSourceColumn = displayedRecentEvents.some((event) => formatConversationSource(event) !== TABLE_EMPTY_VALUE);
  const showPaymentMatchConfidenceColumn = displayedRecentEvents.some((event) => formatConversationConfidence(event) !== TABLE_EMPTY_VALUE);
  const hero = (
    <section className="panel-card conversations-hero-card">
      <div className="section-header">
        <div>
          <span className="eyebrow">Conversation tracking</span>
          <h2>First messages to revenue</h2>
          <p>Track private customer conversations without storing message text. Payments stay in payment systems and are matched here for analytics.</p>
        </div>
      </div>
    </section>
  );

  return (
    <div className="page-stack conversations-page">
      {hero}

      <section className="panel-card">
        <div className="section-header">
          <div>
            <h3>Filters</h3>
            <p>Filter by metadata only. Message bodies are not stored or shown.</p>
          </div>
        </div>
        <div className="page-grid report-filters">
          <label>Provider
            <select onChange={(event) => {
              setProviderFilter(event.target.value);
              setProviderAccountFilter('');
            }} value={providerFilter}>
              <option value="">All providers</option>
              <option value="telegram">Telegram</option>
              <option value="whatsapp_business">WhatsApp Business</option>
              <option value="instagram_messaging">Instagram Messaging</option>
              <option value="facebook_messenger">Facebook Messenger</option>
            </select>
          </label>
          <label>Account
            <select onChange={(event) => setProviderAccountFilter(event.target.value)} value={providerAccountFilter}>
              <option value="">All accounts</option>
              {providerAccountOptions.map((account) => (
                <option key={`${account.provider}:${account.providerAccountId}`} value={account.providerAccountId}>
                  {providerAccountOptionLabel(account, !providerFilter)}
                </option>
              ))}
            </select>
          </label>
          <label>Source/campaign
            <input onChange={(event) => setSourceFilter(event.target.value)} placeholder="token or campaign" value={sourceFilter} />
          </label>
          <label>Start date
            <input onChange={(event) => setStartDateFilter(event.target.value)} type="date" value={startDateFilter} />
          </label>
          <label>End date
            <input onChange={(event) => setEndDateFilter(event.target.value)} type="date" value={endDateFilter} />
          </label>
          <label className="checkbox-row">
            <input checked={convertedOnly} onChange={(event) => setConvertedOnly(event.target.checked)} type="checkbox" />
            Converted only
          </label>
        </div>
      </section>

      {dateError || error ? <p className="error-text" role="alert">{dateError || error}</p> : null}
      {loading || searchPending ? <p role="status">Loading conversations...</p> : null}
      {response ? <>
      <section className="metric-card-grid metric-card-grid--compact conversations-metric-grid">
        <article className="metric-card">
          <span className="metric-card__label">Conversations started</span>
          <strong>{formatCount(summary?.totalConversationsStarted ?? 0, 0)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Converted conversations</span>
          <strong>{formatCount(summary?.convertedConversations ?? 0, 0)}</strong>
          <span className="metric-card__detail">{formatPercent(conversionRate)} conversion rate</span>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Avg time to purchase</span>
          <strong>{formatDays(summary?.averageTimeToPurchaseDays ?? null)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Median time to purchase</span>
          <strong>{formatDays(summary?.medianTimeToPurchaseDays ?? null)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-card__label">Best channel</span>
          <strong>{bestChannel ? humanizeStatus(bestChannel) : 'n/a'}</strong>
        </article>
      </section>

      <section className="page-grid two-up">
        <section className="panel-card">
          <div className="section-header">
            <div>
              <h3>Conversation sources</h3>
              <p>Known source tokens are kept for attribution, not for reading message contents.</p>
            </div>
          </div>
          {summary?.topSources.length ? (
            <div className="table-shell">
              <table className="campaign-table">
                <thead>
                  <tr>
                    <th scope="col">Source/campaign</th>
                    <th scope="col">Type</th>
                    <th scope="col">Conversations</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.topSources.map((source) => (
                    <tr key={source.sourceToken}>
                      <td><code>{source.sourceToken}</code></td>
                      <td>{source.sourceType ? humanizeStatus(source.sourceType) : 'unknown'}</td>
                      <td>{formatCount(source.count, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted-text">No tracked conversation source tokens yet.</p>}
        </section>

        <section className="panel-card">
          <div className="section-header">
            <div>
              <h3>Provider mix</h3>
              <p>Telegram and WhatsApp can send normalized events. Meta messaging remains separate from ads and audience connections.</p>
            </div>
          </div>
          {summary?.conversationsByProvider.length ? (
            <div className="audience-provider-pills">
              {summary.conversationsByProvider.map((provider) => (
                <span
                  aria-label={`${conversationProviderLabel(provider.provider)}: ${formatCount(provider.count, 0)}`}
                  className="audience-provider-pill conversation-provider-pill"
                  key={provider.provider}
                  title={conversationProviderLabel(provider.provider)}
                >
                  <ConversationProviderIcon provider={provider.provider} />
                  <span>{formatCount(provider.count, 0)}</span>
                </span>
              ))}
            </div>
          ) : <p className="muted-text">No conversation providers have sent events yet.</p>}
        </section>
      </section>

      <section className="panel-card">
        <div className="section-header">
          <div>
            <h3>Recent conversation events</h3>
            <p>Click a person name to open the profile.</p>
          </div>
        </div>
        {displayedRecentEvents.length ? (
          <div className="table-shell">
            <table className="campaign-table conversations-events-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Provider</th>
                  <th scope="col">Person</th>
                  <th scope="col">Event</th>
                  {showCampaignSourceColumn ? <th scope="col"><span title="Campaign, source token, tracked link, smart link, or UTM metadata captured for the conversation.">Campaign/Source</span></th> : null}
                  {showPaymentMatchConfidenceColumn ? <th scope="col"><span title="How strongly this conversation was matched to a payment. Conversations without a payment match are N/A.">Payment Match Confidence</span></th> : null}
                  <th scope="col">Converted</th>
                  <th scope="col">Time to purchase</th>
                </tr>
              </thead>
              <tbody>
                {displayedRecentEvents.map((event) => {
                  const personLabel = formatConversationPerson(event);
                  const personContact = formatConversationPersonContact(event);

                  return (
                    <tr key={event.id}>
                      <td>{formatRelativeDate(event.occurredAt)}</td>
                      <td>
                        <span className="conversation-provider-cell">
                          <ConversationProviderIcon provider={event.provider} />
                          {formatProviderAccount(event) ? (
                            <span className="conversation-provider-account" title={event.providerAccountId || formatProviderAccount(event) || undefined}>
                              {formatProviderAccount(event)}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        {event.personId ? (
                          <div>
                            <Link className="link-button" to={`/app/people/${event.personId}`}>
                              {personLabel}
                            </Link>
                            {personContact ? <p className="muted-text">{personContact}</p> : null}
                          </div>
                        ) : personLabel}
                      </td>
                      <td><ConversationEventType event={event} /></td>
                      {showCampaignSourceColumn ? <td>{formatConversationSource(event)}</td> : null}
                      {showPaymentMatchConfidenceColumn ? <td>{formatConversationConfidence(event)}</td> : null}
                      <td>{event.converted === null ? 'unknown' : event.converted ? 'yes' : 'no'}</td>
                      <td>{formatDays(event.timeToPurchaseDays ?? null)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted-text">
            No conversation events yet. Connect messaging integrations in <Link to="/app/integrations?integrationType=messaging#integration-section-messaging">Integrations</Link> to start tracking first messages.
          </p>
        )}
      </section>

      </> : null}
    </div>
  );
}
