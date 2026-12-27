import { Link } from 'react-router-dom';
import { formatReconnectWarningMessage, type IntegrationReconnectWarning } from '../lib/integrationReconnectWarnings';

export function IntegrationReconnectBanner({ warnings }: { warnings: IntegrationReconnectWarning[] }) {
  if (warnings.length === 0) {
    return null;
  }

  return (
    <aside aria-label="Integration reconnect required" className="integration-reconnect-banner" role="alert">
      <div className="integration-reconnect-banner__copy">
        <strong>Reconnect required</strong>
        <span>{formatReconnectWarningMessage(warnings)}</span>
      </div>
      <Link className="integration-reconnect-banner__link" to={warnings[0].href}>Open Integrations</Link>
    </aside>
  );
}
