import { formatMoney } from '../../lib/formatters';
import { SmartLinkAnalyticsMetricCard } from './SmartLinkAnalyticsMetricCard';
import type { SmartLinkPageAnalytics } from '../../lib/types';

function formatPercent(value: number) {
  return `${value.toFixed(1)}%`;
}

const attributionModelLabels: Record<string, string> = {
  community_aware: 'Recommended',
  first_touch: 'First touch',
  last_click: 'Last click',
  last_touch: 'Last touch',
  linear: 'Linear',
};

function getMessagingStarts(value: { messagingStarts?: number; telegramStarts: number }) {
  return value.messagingStarts ?? value.telegramStarts;
}

export function SmartLinkAnalyticsCard({ analytics }: { analytics: SmartLinkPageAnalytics }) {
  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <p className="eyebrow">Analytics</p>
          <h3>Attribution summary</h3>
        </div>
      </div>
      <div className="metric-card-grid">
        <SmartLinkAnalyticsMetricCard label="Visits" value={analytics.summary.visits} />
        <SmartLinkAnalyticsMetricCard label="CTA clicks" value={analytics.summary.clicks} />
        <SmartLinkAnalyticsMetricCard label="CTR" value={formatPercent(analytics.summary.ctr)} />
        <SmartLinkAnalyticsMetricCard label="Messaging starts" value={getMessagingStarts(analytics.summary)} />
        <SmartLinkAnalyticsMetricCard label="Payments" value={analytics.summary.payments} />
        <SmartLinkAnalyticsMetricCard label="Attributed revenue" value={formatMoney(analytics.summary.revenue, analytics.currency)} />
      </div>
      {analytics.warnings?.length ? (
        <ul className="muted-text" aria-label="Smart Link revenue warnings">
          {analytics.warnings.map((warning) => <li key={warning.message}>{warning.message}</li>)}
          {analytics.excludedPayments ? <li>{analytics.excludedPayments} payment{analytics.excludedPayments === 1 ? ' is' : 's are'} counted but not included in revenue.</li> : null}
        </ul>
      ) : null}
      {analytics.attributionModels.length > 0 ? (
        <section className="smart-link-analytics__models">
          <h4>Attribution model comparison</h4>
          <div className="metric-card-grid">
            {analytics.attributionModels.map((model) => (
              <SmartLinkAnalyticsMetricCard
                detail={`${model.payments} credited payment${model.payments === 1 ? '' : 's'}`}
                key={model.model}
                label={attributionModelLabels[model.model] || model.model}
                value={formatMoney(model.revenue, analytics.currency)}
              />
            ))}
          </div>
        </section>
      ) : null}
      <div className="page-grid two-up">
        <section>
          <h4>By variant</h4>
          <div className="table-shell"><table className="campaign-table"><thead><tr><th>Variant</th><th>Visits</th><th>Clicks</th><th>CTR</th></tr></thead><tbody>{analytics.byVariant.map((row, index) => <tr key={row.variantId ?? index}><td><div className="table-primary">{row.label}</div><div className="table-secondary">Starts {getMessagingStarts(row)} · Payments {row.payments}</div></td><td>{row.visits}</td><td>{row.clicks}</td><td>{formatPercent(row.ctr)}</td></tr>)}</tbody></table></div>
        </section>
        <section>
          <h4>By CTA</h4>
          <div className="table-shell"><table className="campaign-table"><thead><tr><th>CTA</th><th>Clicks</th><th>Starts</th><th>Revenue</th></tr></thead><tbody>{analytics.byCta.map((row, index) => <tr key={`${row.label}:${index}`}><td>{row.label}</td><td>{row.clicks}</td><td>{getMessagingStarts(row)}</td><td>{formatMoney(row.revenue, analytics.currency)}</td></tr>)}</tbody></table></div>
        </section>
        <section>
          <h4>Visits by UTM source</h4>
          <div className="table-shell"><table className="campaign-table"><thead><tr><th>Source</th><th>Visits</th></tr></thead><tbody>{analytics.byUtmSource.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.visits}</td></tr>)}</tbody></table></div>
        </section>
        <section>
          <h4>Visits by campaign</h4>
          <div className="table-shell"><table className="campaign-table"><thead><tr><th>Campaign</th><th>Visits</th></tr></thead><tbody>{analytics.byUtmCampaign.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.visits}</td></tr>)}</tbody></table></div>
        </section>
        <section>
          <h4>Visits by device</h4>
          <div className="table-shell"><table className="campaign-table"><thead><tr><th>Device</th><th>Visits</th></tr></thead><tbody>{analytics.byDevice.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.events}</td></tr>)}</tbody></table></div>
        </section>
      </div>
    </section>
  );
}
