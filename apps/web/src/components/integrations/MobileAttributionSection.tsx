import { LuWorkflow } from 'react-icons/lu';
import type { useAppsFlyerActions } from '../../hooks/useAppsFlyerActions';
import { getIntegrationTargetId } from '../../lib/integrationReconnectWarnings';
import { getAggregateConnectionStatus } from '../../lib/integrationsPage';
import type { AttributionConnectionsOverview } from '../../lib/types';
import { AppsFlyerAttributionPanel } from './AppsFlyerAttributionPanel';
import { CollapsibleSection } from './CollapsibleIntegrationPanel';

export function MobileAttributionSection({ actions, activeProvider, error, focusedProvider, focusSignal, overview, readOnly, readOnlyMessage }: {
  actions: ReturnType<typeof useAppsFlyerActions>;
  activeProvider: string | null;
  error: string | null;
  focusedProvider: string | null;
  focusSignal: string | null;
  overview: AttributionConnectionsOverview | null;
  readOnly: boolean;
  readOnlyMessage: string;
}) {
  const status = overview?.statuses.find((item) => item.provider === 'appsflyer') || null;
  const isFocused = focusedProvider === 'appsflyer';

  return (
    <CollapsibleSection
      defaultExpanded={Boolean(focusedProvider)}
      expandSignal={focusedProvider ? focusSignal : null}
      headingId="mobile-attribution-integrations-heading"
      id="integration-section-attribution"
      icon={<LuWorkflow />}
      status={error ? 'UNAVAILABLE' : getAggregateConnectionStatus([status?.status])}
      subtitle="Connect attribution providers separately from ad platforms so AdPulse can normalize installs, purchases, and cohorts before matching them to spend."
      title="Mobile attribution"
    >
      {error ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Attribution integration error</strong>
          <p>{error}</p>
        </section>
      ) : null}
      <div className="page-grid two-up integration-service-grid">
        <AppsFlyerAttributionPanel
          apps={overview?.apps.filter((app) => app.provider === 'appsflyer') || []}
          focusSignal={isFocused ? focusSignal : null}
          isFocused={isFocused}
          isWorking={activeProvider === 'appsflyer'}
          onConnect={actions.handleAppsFlyerConnect}
          onDisconnect={actions.handleAppsFlyerDisconnect}
          onSync={actions.handleAppsFlyerSync}
          readOnly={readOnly}
          readOnlyMessage={readOnlyMessage}
          status={status}
          targetId={getIntegrationTargetId('attribution', 'appsflyer')}
        />
      </div>
    </CollapsibleSection>
  );
}
