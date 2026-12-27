import { endSentence } from '../lib/formatters';
import { InsightCardSkeleton } from './insights/InsightCardSkeleton';
import { buildChangeOutcomeSummary, buildInsightChangeOutcomes, groupInsightChangeOutcomes } from '../lib/changeMarkers';
import type { ChangeMarker, InsightRelatedChange } from '../lib/types';

type ChangeOutcomeListProps = {
  error?: string | null;
  currentContextAvailable?: boolean;
  groupByOutcome?: boolean;
  loading?: boolean;
  markers: ChangeMarker[];
  onLogChange?: () => void;
  relatedChanges?: InsightRelatedChange[];
  sortBy?: 'impact' | 'latest';
};

const emptyStateExamples = [
  'Changed landing page',
  'Started posting daily',
  'Worked from another country',
  'Launched a new feature',
  'Changed pricing',
  'Focused on sales',
];

export function ChangeOutcomeList({ currentContextAvailable = false, error = null, groupByOutcome = true, loading = false, markers, onLogChange, relatedChanges = [], sortBy = 'impact' }: ChangeOutcomeListProps) {
  const outcomes = buildInsightChangeOutcomes(markers, Number.POSITIVE_INFINITY, { currentContextAvailable, relatedChanges, sortBy });
  const groups = groupInsightChangeOutcomes(outcomes);
  const outcomeSummary = currentContextAvailable ? null : buildChangeOutcomeSummary(markers, outcomes.length);
  const renderOutcomeCard = (outcome: ReturnType<typeof buildInsightChangeOutcomes>[number]) => (
    <article className={`insight-card insight-card--${outcome.severity}`.trim()} key={outcome.id}>
      <div className="insight-card__header">
        <div>
          <h4>{outcome.markerLabel}</h4>
          <p className="insight-card__scope">{[outcome.dateLabel, outcome.scopeLabel].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="insight-card__badges">
          <span className={`insight-pill insight-pill--${outcome.severity}`}>{outcome.statusLabel}</span>
          <span className="insight-pill insight-pill--neutral">{outcome.confidenceLabel}</span>
        </div>
      </div>
      <div className="insight-card__copy">
        <p className="insight-card__summary"><strong>{outcome.outcomeLine}</strong></p>
        <p>{outcome.relatedChangeSummary || outcome.summary}</p>
        {outcome.relatedChangeSummary && outcome.relatedChangeSummary !== outcome.summary ? <p className="table-secondary">{outcome.summary}</p> : null}
        {outcome.action ? (
          <div className="insight-card__action">
            <span className="insight-card__action-label">Next step</span>
            <p className="insight-card__action-text">{outcome.action}</p>
          </div>
        ) : null}
        {outcome.metricSnapshots.length > 0 ? (
          <details className="change-outcome-details">
            <summary>View metric details</summary>
            <div className="change-outcome-metrics" role="list" aria-label={`${outcome.markerLabel} metric movement`}>
              {outcome.metricSnapshots.map((metric) => (
                <div className={`change-outcome-metric change-outcome-metric--${metric.tone}`.trim()} key={metric.key} role="listitem">
                  <span>{metric.label}</span>
                  <strong>{`${metric.beforeLabel} -> ${metric.afterLabel}`}</strong>
                  {metric.deltaLabel ? <em>{metric.deltaLabel}</em> : null}
                </div>
              ))}
            </div>
          </details>
        ) : null}
        {outcome.comparisonLabel ? <p className="table-secondary">{outcome.comparisonLabel}</p> : null}
        {outcome.baselineSummary ? <p className="table-secondary">{outcome.baselineSummary}</p> : null}
        {outcome.readinessSummary ? <p className="table-secondary">{outcome.readinessSummary}</p> : null}
        {outcome.limitationLabels.length > 0 ? <p className="table-secondary">{outcome.limitationLabels.join(' · ')}</p> : null}
        {outcome.confidenceNote ? <p className="table-secondary">{outcome.confidenceNote}</p> : null}
      </div>
    </article>
  );

  if (loading) {
    return (
      <div className="insights-grid insights-grid--compact">
        {[0, 1].map((index) => <InsightCardSkeleton key={index} />)}
      </div>
    );
  }

  if (error && outcomes.length === 0) {
    return <p className="muted-text">Business memory is unavailable right now: {endSentence(error)}</p>;
  }

  if (outcomes.length === 0) {
    if (currentContextAvailable && markers.some((marker) => marker.evaluation)) {
      return <p className="muted-text">No logged changes have a clear business-memory read yet.</p>;
    }

    return (
      <div className="business-memory-empty">
        <h4>Start building your business memory</h4>
        <p>Log important decisions and events so AdPulse can show what actually helped or hurt over time.</p>
        <div className="business-memory-empty__examples" aria-label="Business memory examples">
          {emptyStateExamples.map((example) => <span key={example}>{example}</span>)}
        </div>
        {onLogChange ? <button className="secondary-button" onClick={onLogChange} type="button">+ Log change</button> : null}
      </div>
    );
  }

  return (
    <>
      {error ? <p className="muted-text">Business memory may be stale: {endSentence(error)}</p> : null}
      {outcomeSummary ? <p className="report-section-intro">{outcomeSummary}</p> : null}
      {!groupByOutcome ? (
        <div className="insights-grid insights-grid--compact">
          {outcomes.map(renderOutcomeCard)}
        </div>
      ) : null}
      {groupByOutcome ? groups.map((group) => (
        <section className="change-outcome-group" key={group.key}>
          <div className="section-header section-header--compact">
            <div>
              <h4>{group.label}</h4>
              <p>{group.description}</p>
            </div>
          </div>
          <div className="insights-grid insights-grid--compact">
            {group.outcomes.map(renderOutcomeCard)}
          </div>
        </section>
      )) : null}
    </>
  );
}
