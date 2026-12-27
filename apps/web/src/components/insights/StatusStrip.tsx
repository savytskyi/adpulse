import type { InsightsViewModel } from './CommandCenter';

function buildFlags(viewModel: InsightsViewModel) {
  const flags = [
    viewModel.globalFlags.learningCount > 0 ? `${viewModel.globalFlags.learningCount} learning` : null,
    viewModel.globalFlags.decliningCount > 0 ? `${viewModel.globalFlags.decliningCount} declining` : null,
    viewModel.globalFlags.alertCount > 0 ? `${viewModel.globalFlags.alertCount} alert${viewModel.globalFlags.alertCount === 1 ? '' : 's'}` : null,
    viewModel.globalFlags.revenueAttributionWeak ? 'Revenue attribution weak - using traffic efficiency first' : null,
    viewModel.globalFlags.messagesConnected === false ? 'Messages not connected' : null,
    viewModel.globalFlags.paymentsConnected === false ? 'Payments not connected' : null,
  ];

  return flags.filter((flag): flag is string => Boolean(flag));
}

export function StatusStrip({ rowCount, viewModel }: { rowCount: number; viewModel: InsightsViewModel }) {
  const flags = buildFlags(viewModel);
  const accountParts = [viewModel.account.platform, viewModel.account.name].filter(Boolean);

  return (
    <section className="insights-status-strip" aria-label="Account insight status">
      <div className="insights-status-strip__item insights-status-strip__account">
        <span>Account</span>
        <strong>{accountParts.join(' - ') || 'Reporting scope'}</strong>
      </div>
      {viewModel.account.reportingScope ? (
        <div className="insights-status-strip__item">
          <span>Scope</span>
          <strong>{viewModel.account.reportingScope}</strong>
        </div>
      ) : null}
      {viewModel.account.latestCompleteWindow ? (
        <div className="insights-status-strip__item">
          <span>Window</span>
          <strong>{viewModel.account.latestCompleteWindow}</strong>
        </div>
      ) : null}
      {viewModel.account.lastUpdated ? (
        <div className="insights-status-strip__item">
          <span>Updated</span>
          <strong>{viewModel.account.lastUpdated}</strong>
        </div>
      ) : null}
      <div className="insights-status-strip__item">
        <span>Analyzed</span>
        <strong>{rowCount === 1 ? '1 item' : `${rowCount} items`}</strong>
      </div>
      {flags.length > 0 ? (
        <div className="insights-status-strip__flags" aria-label="Global insight flags">
          {flags.map((flag) => <span className="insights-status-flag" key={flag}>{flag}</span>)}
        </div>
      ) : null}
    </section>
  );
}
