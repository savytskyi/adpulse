import { Link } from 'react-router-dom';
import type { ReportConfig, ReportScopeStatus } from '../../lib/types';

/** The scope never changes by itself. These buttons edit the form, and saving the form applies them. */
export function ReportScopeNotice({ canChange, onChangeScope, status }: {
  canChange: boolean;
  onChangeScope: (scope: Pick<ReportConfig, 'includedAccountIds' | 'includedPlatforms'>) => void;
  status: ReportScopeStatus;
}) {
  return (
    <div className="telegram-connect-callout" role="alert">
      <strong>{status.blocksScheduledDelivery ? 'Scheduled reports are paused' : 'Reports leave out an account'}</strong>
      <p>{status.message}</p>
      {status.blocksScheduledDelivery ? <p>Nothing is sent and your saved scope is unchanged. No other account is added to the report.</p> : null}
      <Link to="/app/integrations">Open Integrations</Link>
      {canChange && status.explicit ? (
        <div className="button-row">
          {status.availableAccountIds.length > 0 ? (
            <button className="secondary-button" onClick={() => onChangeScope({ includedAccountIds: status.availableAccountIds, includedPlatforms: [] })} type="button">
              Use only the available accounts
            </button>
          ) : null}
          <button className="secondary-button" onClick={() => onChangeScope({ includedAccountIds: [], includedPlatforms: [] })} type="button">
            Report on all connected accounts
          </button>
          <span className="muted-text">Save report settings to apply the change.</span>
        </div>
      ) : null}
    </div>
  );
}
