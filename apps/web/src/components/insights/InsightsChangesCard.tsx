import { Link } from 'react-router-dom';
import { ChangeOutcomeList } from '../ChangeOutcomeList';
import type { ChangeMarker, InsightRelatedChange } from '../../lib/types';

export function InsightsChangesCard({
  error,
  hasInsightContext,
  isLoading,
  markers,
  onLogChange,
  promoteChangeLogging,
  readOnly = false,
  readOnlyMessage = 'Only the workspace owner can log changes.',
  relatedChanges,
  reportHref,
}: {
  error: string | null;
  hasInsightContext?: boolean;
  isLoading: boolean;
  markers: ChangeMarker[];
  onLogChange?: () => void;
  promoteChangeLogging: boolean;
  readOnly?: boolean;
  readOnlyMessage?: string;
  relatedChanges?: InsightRelatedChange[];
  reportHref: string;
}) {
  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <h3>Business memory</h3>
          <p>Logged decisions and events across this workspace, newest first, with the strongest read AdPulse has so far.</p>
        </div>
        {onLogChange && !readOnly ? (
          <button className="secondary-button" onClick={onLogChange} type="button">+ Log change</button>
        ) : (
          <Link className="secondary-button" to={reportHref}>
            {readOnly || !promoteChangeLogging ? 'Open in reports' : 'Log change in reports'}
          </Link>
        )}
      </div>
      {readOnly ? <p className="muted-text">{readOnlyMessage}</p> : null}
      <ChangeOutcomeList currentContextAvailable={hasInsightContext} error={error} groupByOutcome={false} loading={isLoading} markers={markers} onLogChange={readOnly ? undefined : onLogChange} relatedChanges={relatedChanges} sortBy="latest" />
    </section>
  );
}
