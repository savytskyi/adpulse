import { formatRelativeDate } from '../../lib/formatters';
import type { AudienceWebhookSetupResponse } from '../../lib/types';

export function AudienceWebhookCard({
  onRotateSecret,
  rotating,
  webhook,
}: {
  onRotateSecret: () => void;
  rotating: boolean;
  webhook: AudienceWebhookSetupResponse;
}) {
  return (
    <section className="panel-card audience-webhook-card">
      <div className="section-header">
        <div>
          <h3>Webhook setup</h3>
          <p>Use this endpoint for website signups, lead forms, CSV/custom imports, purchases, refunds, joins, leaves, clicks, and custom events.</p>
        </div>
        <button className="secondary-button" disabled={rotating} onClick={onRotateSecret} type="button">
          {rotating ? 'Rotating...' : 'Rotate secret'}
        </button>
      </div>
      <div className="page-grid two-up">
        <article>
          <strong>Endpoint URL</strong>
          <p>{webhook.endpointUrl}</p>
        </article>
        <article>
          <strong>Project ID</strong>
          <p>{webhook.projectId}</p>
        </article>
        <article>
          <strong>Secret/token</strong>
          <p>{webhook.secretToken || webhook.secretPreview}</p>
          {!webhook.secretToken ? <p className="muted-text">For safety, the full token is shown only immediately after creation or rotation.</p> : null}
        </article>
        <article>
          <strong>Last used</strong>
          <p>{formatRelativeDate(webhook.lastUsedAt)}</p>
        </article>
      </div>
      <h4>Example curl</h4>
      <pre>{webhook.examples.curl}</pre>
      <h4>Example JS fetch</h4>
      <pre>{webhook.examples.js}</pre>
      <h4>Example payloads</h4>
      <pre>{JSON.stringify(webhook.examples.payloads, null, 2)}</pre>
    </section>
  );
}
