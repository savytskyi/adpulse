import { useEffect, useState } from 'react';
import { SmartLinkAnalyticsCard } from './SmartLinkAnalyticsCard';
import { formatMoney, formatRelativeDate } from '../../lib/formatters';
import { adPulseApi } from '../../lib/api';
import { captureFrontendException } from '../../lib/telemetry';
import type { SmartLinkPageDetail } from '../../lib/types';

function formatObservationTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

type PanelResponse<T> = { state: 'loading' | 'failed'; data?: undefined } | { state: 'ready'; data: T };

function usePagePanel<T>(
  load: (token: string, pageId: string, workspaceId: string) => Promise<T>,
  area: string,
  token: string,
  pageId: string,
  workspaceId: string,
  revision: number,
): PanelResponse<T> {
  const [response, setResponse] = useState<PanelResponse<T>>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    load(token, pageId, workspaceId).then((data) => {
      if (current) setResponse({ state: 'ready', data });
    }).catch((error) => {
      if (!current) return;
      captureFrontendException(error, { area, pageId });
      setResponse({ state: 'failed' });
    });
    return () => { current = false; };
  }, [load, area, token, pageId, workspaceId, revision]);
  return response;
}

export function SmartLinkPageAnalyticsPanels({
  pageDetail, token, workspaceId, revision,
}: {
  pageDetail: SmartLinkPageDetail;
  token: string;
  workspaceId: string;
  revision: number;
}) {
  const { id } = pageDetail;
  const { data: analytics, state: analyticsState } = usePagePanel(adPulseApi.getSmartLinkPageAnalytics, 'smart_link_page_analytics', token, id, workspaceId, revision);
  const { data: events, state: eventsState } = usePagePanel(adPulseApi.getSmartLinkPageEvents, 'smart_link_page_events', token, id, workspaceId, revision);
  const { data: insights, state: insightsState } = usePagePanel(adPulseApi.getSmartLinkPageInsights, 'smart_link_page_insights', token, id, workspaceId, revision);
  const { data: experiment } = usePagePanel(adPulseApi.getCurrentSmartLinkPageExperiment, 'smart_link_page_experiment', token, id, workspaceId, revision);
  const metricsByVariant = new Map(analytics?.byVariant.map((row) => [row.variantId, row]));
  const observation = insights?.[0]?.observation;

  return (
    <>
      {analytics ? <SmartLinkAnalyticsCard analytics={analytics} /> : null}
      {analyticsState === 'failed' ? <section className="panel-card" role="status">Page analytics unavailable.</section> : null}

      <section className="panel-card">
        <div className="section-header">
          <div>
            <p className="eyebrow">A/B Test</p>
            <h3>{experiment?.name ?? (experiment === null ? 'No active experiment' : 'Experiment status unavailable')}</h3>
            <p className="muted-text">{experiment ? `Primary goal: ${experiment.primaryGoal} · ` : ''}Traffic mode: {pageDetail.trafficMode}</p>
          </div>
        </div>
        <div className="table-shell"><table className="campaign-table"><thead><tr><th>Variant</th><th>Weight</th><th>Visitors</th><th>CTR</th><th>Purchases</th><th>Revenue / visitor</th></tr></thead><tbody>{pageDetail.variants.map((variant) => {
          const row = metricsByVariant.get(variant.id);
          return <tr key={variant.id}><td>{variant.name}</td><td>{variant.trafficWeight}</td><td>{row?.visits ?? 'n/a'}</td><td>{row ? `${row.ctr.toFixed(1)}%` : 'n/a'}</td><td>{row?.payments ?? 'n/a'}</td><td>{formatMoney(row?.revenuePerVisitor ?? null, analytics?.currency)}</td></tr>;
        })}</tbody></table></div>
      </section>

      <section className="panel-card">
        <div className="section-header">
          <div>
            <p className="eyebrow">Events</p>
            <h3>Latest Smart Page events</h3>
          </div>
        </div>
        <div className="table-shell"><table className="campaign-table"><thead><tr><th>Event</th><th>Variant</th><th>Source</th><th>Click ID</th><th>Created</th></tr></thead><tbody>{(events ?? []).map((event) => <tr key={event.id}><td>{event.eventName}</td><td>{event.variantId || 'unknown'}</td><td>{event.utmSource || 'Direct / unknown'}</td><td>{event.clickId || 'none'}</td><td>{formatRelativeDate(event.createdAt)}</td></tr>)}</tbody></table></div>
        {eventsState === 'loading' ? <p className="muted-text">Loading events…</p> : null}
        {eventsState === 'failed' ? <p className="muted-text" role="status">Events unavailable.</p> : null}
        {events?.length === 0 ? <p className="muted-text">No raw events recorded yet.</p> : null}
      </section>

      <section className="panel-card">
        <div className="section-header">
          <div>
            <p className="eyebrow">Insights</p>
            <h3>Recorded event activity</h3>
          </div>
        </div>
        {insightsState === 'loading' ? <p className="muted-text">Loading event activity…</p> : null}
        {insightsState === 'failed' ? <p className="muted-text" role="status">Recorded event activity unavailable.</p> : null}
        {observation ? (
          <div className="muted-text">
            <p>All recorded history through {formatObservationTime(observation.end)} inclusive.
              {observation.firstEventAt ? ` First event ${formatObservationTime(observation.firstEventAt)}.` : ''}
            </p>
            <p>Recorded totals · {observation.eventCount.toLocaleString()} events · {observation.views.toLocaleString()} views
              {' '}· {observation.clicks.toLocaleString()} CTA clicks · {observation.conversions.toLocaleString()} outcome events (leads, signups and purchases).
            </p>
          </div>
        ) : insights?.length ? <p className="muted-text">Observation window and sample completeness unavailable.</p> : null}
        <div className="smart-link-pages__variant-grid">
          {(insights ?? []).map((insight) => (
            <article className="smart-link-pages__variant-card" key={insight.id}>
              {insight.type !== 'RECORDED_EVENT_ACTIVITY' ? <strong>{insight.title}</strong> : null}
              <span>{insight.description}</span>
            </article>
          ))}
        </div>
      </section>    </>
  );
}
