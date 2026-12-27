import { useEffect, useId } from 'react';
import {
  buildChangeMarkerMetricSnapshots,
  buildChangeMarkerTitle,
  changeMarkerCategoryOptions,
  changeMarkerNoteMaxLength,
  changeMarkerStatusLabels,
  changeMarkerTypeOptions,
  inferChangeMarkerCategoryFromType,
  getChangeMarkerStatusTone,
} from '../lib/changeMarkers';
import { formatNumber } from '../lib/formatters';
import { getInsightConfidencePresentation } from '../lib/insightsPresentation';
import type { ReportAccountOption } from '../lib/reportAccounts';
import type { ChangeMarker, ChangeMarkerCategory, ChangeMarkerType } from '../lib/types';

export type ChangeMarkerFormScope = 'global' | 'campaign' | 'account';

export type ChangeMarkerFormState = {
  accountSelection: string;
  campaignId: string;
  category: ChangeMarkerCategory | '';
  date: string;
  note: string;
  scope: ChangeMarkerFormScope;
  type: ChangeMarkerType;
};

function buildEvaluationSnapshotLabel(marker: ChangeMarker) {
  if (!marker.evaluation?.windowDays || (!marker.evaluation.beforeMetrics && !marker.evaluation.afterMetrics)) {
    return null;
  }

  const beforeDays = marker.evaluation.beforeDays ?? marker.evaluation.windowDays;
  const afterDays = marker.evaluation.afterDays ?? marker.evaluation.windowDays;

  const beforeParts = [
    marker.evaluation.beforeMetrics?.conversions !== null && marker.evaluation.beforeMetrics?.conversions !== undefined
      ? `${formatNumber(marker.evaluation.beforeMetrics.conversions)}/day conv.`
      : null,
    marker.evaluation.beforeMetrics?.roas !== null && marker.evaluation.beforeMetrics?.roas !== undefined
      ? `ROAS ${formatNumber(marker.evaluation.beforeMetrics.roas)}`
      : null,
    marker.evaluation.beforeMetrics?.cpa !== null && marker.evaluation.beforeMetrics?.cpa !== undefined
      ? `CPA ${formatNumber(marker.evaluation.beforeMetrics.cpa)}`
      : null,
  ].filter(Boolean).join(' · ');
  const afterParts = [
    marker.evaluation.afterMetrics?.conversions !== null && marker.evaluation.afterMetrics?.conversions !== undefined
      ? `${formatNumber(marker.evaluation.afterMetrics.conversions)}/day conv.`
      : null,
    marker.evaluation.afterMetrics?.roas !== null && marker.evaluation.afterMetrics?.roas !== undefined
      ? `ROAS ${formatNumber(marker.evaluation.afterMetrics.roas)}`
      : null,
    marker.evaluation.afterMetrics?.cpa !== null && marker.evaluation.afterMetrics?.cpa !== undefined
      ? `CPA ${formatNumber(marker.evaluation.afterMetrics.cpa)}`
      : null,
  ].filter(Boolean).join(' · ');

  return beforeParts || afterParts
    ? `${beforeDays}/${marker.evaluation.windowDays} days before: ${beforeParts || 'n/a'} · ${afterDays}/${marker.evaluation.windowDays} days after: ${afterParts || 'n/a'}`
    : null;
}

export function ChangeMarkerDialog({
  accountOptions: _accountOptions,
  activeMarker,
  activeMarkerScopeSummary,
  editingMarker,
  endDate,
  isOpen,
  markerActionError,
  markerActionLoading,
  markerActionMessage,
  markerCampaignOptions = [],
  markerFormState,
  onClose,
  onDelete,
  onEdit,
  onFormStateChange,
  onSave,
  onSelectMarker,
  reportCurrency,
  selectedMarkerPeers,
  readOnly = false,
  readOnlyMessage = 'Only the workspace owner can change report markers.',
  showAccountField: _showAccountField = true,
  showCampaignField = false,
  startDate,
  viewScopeSummary,
}: {
  accountOptions: ReportAccountOption[];
  activeMarker: ChangeMarker | null;
  activeMarkerScopeSummary?: string | null;
  editingMarker: boolean;
  endDate: string;
  isOpen: boolean;
  markerActionError: string | null;
  markerActionLoading: 'idle' | 'saving' | 'deleting';
  markerActionMessage: string | null;
  markerCampaignOptions?: Array<{ id: string; label: string }>;
  markerFormState: ChangeMarkerFormState;
  onClose: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onFormStateChange: (next: Partial<ChangeMarkerFormState>) => void;
  onSave: () => void;
  onSelectMarker: (markerId: string) => void;
  reportCurrency?: string;
  selectedMarkerPeers: ChangeMarker[];
  readOnly?: boolean;
  readOnlyMessage?: string;
  showAccountField?: boolean;
  showCampaignField?: boolean;
  startDate: string;
  viewScopeSummary?: string | null;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const canDismiss = markerActionLoading === 'idle';

  useEffect(() => {
    if (!isOpen || !canDismiss) {
      return undefined;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }

      event.preventDefault();
      onClose();
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [canDismiss, isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const title = editingMarker ? 'Edit change' : activeMarker ? 'Change details' : 'Log change';
  const description = editingMarker
    ? 'Keep it short so this memory stays easy to scan later.'
    : activeMarker
      ? 'See what changed and what happened after.'
      : 'Remember what changed on this date so AdPulse can connect it to future results.';
  const metricSnapshots = activeMarker ? buildChangeMarkerMetricSnapshots(activeMarker, { currency: reportCurrency, limit: 4 }) : [];
  const evaluationSnapshotLabel = activeMarker ? buildEvaluationSnapshotLabel(activeMarker) : null;
  const evaluationConfidence = activeMarker?.evaluation
    ? getInsightConfidencePresentation(activeMarker.evaluation.confidence ?? 0)
    : null;
  const evaluationReadinessSummary = activeMarker?.evaluation?.status === 'too_early'
    ? null
    : activeMarker?.evaluation?.readiness?.explanation || activeMarker?.evaluation?.readinessSummary || null;
  const evaluationOverlapCount = activeMarker?.evaluation?.overlappingMarkerCount || 0;
  const evaluationLimitations = activeMarker?.evaluation
    ? [
        activeMarker.evaluation.usesPartialData ? 'Sparse reporting window' : null,
        evaluationOverlapCount > 0
          ? evaluationOverlapCount === 1
            ? '1 overlapping change'
            : `${evaluationOverlapCount} overlapping changes`
          : null,
      ].filter((item): item is string => Boolean(item))
    : [];
  const showScopeField = showCampaignField;
  const showCampaignSelection = showCampaignField && markerFormState.scope === 'campaign';
  const showLegacyAccountScopeOption = editingMarker && Boolean(activeMarker?.platform && activeMarker?.accountId && !activeMarker?.campaignId);

  return (
    <div
      className="change-marker-dialog-backdrop"
      onClick={() => {
        if (canDismiss) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        aria-describedby={descriptionId}
        aria-labelledby={titleId}
        aria-modal="true"
        className="panel-card change-marker-dialog"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="change-marker-dialog__header">
          <div>
            <span className="eyebrow">Business change</span>
            <h3 className="change-marker-dialog__title" id={titleId}>{title}</h3>
            <p id={descriptionId}>{description}</p>
            {viewScopeSummary ? <p className="table-secondary">{viewScopeSummary}</p> : null}
          </div>
          <button className="secondary-button" disabled={!canDismiss} onClick={onClose} type="button">Close</button>
        </div>

        {markerActionError ? <p className="error-text" role="alert">{markerActionError}</p> : null}
        {markerActionMessage ? <p role="status">{markerActionMessage}</p> : null}
        {readOnly ? <p className="table-secondary">{readOnlyMessage}</p> : null}

        {activeMarker && !editingMarker ? (
          <div className="report-change-marker-card__body">
            {selectedMarkerPeers.length > 1 ? (
              <div className="report-change-marker-list">
                {selectedMarkerPeers.map((marker) => (
                  <button
                    className={`secondary-button ${marker.id === activeMarker.id ? 'report-change-marker-list__button--active' : ''}`.trim()}
                    key={marker.id}
                    onClick={() => onSelectMarker(marker.id)}
                    type="button"
                  >
                    {buildChangeMarkerTitle(marker)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="report-change-marker-card__meta">
              <strong>{activeMarker.typeLabel}</strong>
              <span className={`trend-pill report-change-marker-status report-change-marker-status--${getChangeMarkerStatusTone(activeMarker.evaluation?.status)}`.trim()}>
                {changeMarkerStatusLabels[activeMarker.evaluation?.status || 'neutral']}
              </span>
              {evaluationConfidence ? <span className="trend-pill">{evaluationConfidence.label}</span> : null}
            </div>
            <p className="table-secondary">{activeMarker.date}{activeMarker.note ? ` · ${activeMarker.note}` : ''}</p>
            {activeMarkerScopeSummary ? <p className="table-secondary">{activeMarkerScopeSummary}</p> : null}
            <p>{activeMarker.evaluation?.summary || 'This change has not been evaluated yet.'}</p>
            {activeMarker.evaluation?.action ? (
              <div className="insight-card__action">
                <span className="insight-card__action-label">Next step</span>
                <p className="insight-card__action-text">{activeMarker.evaluation.action}</p>
              </div>
            ) : null}
            {evaluationSnapshotLabel ? <p className="table-secondary">{evaluationSnapshotLabel}</p> : null}
            {activeMarker.evaluation?.baselineSummary ? <p className="table-secondary">{activeMarker.evaluation.baselineSummary}</p> : null}
            {evaluationReadinessSummary ? <p className="table-secondary">{evaluationReadinessSummary}</p> : null}
            {evaluationLimitations.length > 0 ? <p className="table-secondary">{evaluationLimitations.join(' · ')}</p> : null}
            {evaluationConfidence?.note ? <p className="table-secondary">{evaluationConfidence.note}</p> : null}
            {metricSnapshots.length > 0 ? (
              <div className="report-change-marker-metrics">
                {metricSnapshots.map((metric) => (
                  <div className={`report-change-marker-metric report-change-marker-metric--${metric.tone}`.trim()} key={metric.key}>
                    <span>{metric.label}</span>
                    <strong>{`${metric.beforeLabel} -> ${metric.afterLabel}`}</strong>
                    {metric.deltaLabel ? <em>{metric.deltaLabel}</em> : null}
                  </div>
                ))}
              </div>
            ) : null}
            {!readOnly ? (
              <div className="button-row">
                <button className="secondary-button" onClick={onEdit} type="button">Edit</button>
                <button className="secondary-button" disabled={markerActionLoading === 'deleting'} onClick={onDelete} type="button">
                  {markerActionLoading === 'deleting' ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="report-change-marker-form">
            <div className="page-grid">
              <label>
                Date
                <input
                  max={endDate}
                  min={startDate}
                  onChange={(event) => onFormStateChange({ date: event.target.value })}
                  type="date"
                  value={markerFormState.date}
                />
              </label>
            </div>
            <div className="page-grid two-up">
              <label>
                Change type
                <select
                  onChange={(event) => {
                    const nextType = event.target.value as ChangeMarkerType;
                    const currentDefault = inferChangeMarkerCategoryFromType(markerFormState.type);
                    const nextDefault = inferChangeMarkerCategoryFromType(nextType);

                    onFormStateChange({
                      type: nextType,
                      ...(!markerFormState.category || markerFormState.category === currentDefault ? { category: nextDefault } : {}),
                    });
                  }}
                  value={markerFormState.type}
                >
                  {changeMarkerTypeOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select
                  onChange={(event) => onFormStateChange({ category: event.target.value as ChangeMarkerCategory | '' })}
                  value={markerFormState.category}
                >
                  <option value="">No category</option>
                  {changeMarkerCategoryOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
            {showScopeField ? (
              <div className="page-grid">
                <label>
                  Scope
                  <select
                    onChange={(event) => onFormStateChange({
                      scope: event.target.value as ChangeMarkerFormScope,
                      ...(event.target.value === 'global' ? { campaignId: '' } : {}),
                    })}
                    value={markerFormState.scope}
                  >
                    <option value="global">Global</option>
                    <option disabled={markerCampaignOptions.length === 0} value="campaign">Specific campaign</option>
                    {showLegacyAccountScopeOption ? <option value="account">This account only</option> : null}
                  </select>
                </label>
              </div>
            ) : null}
            {showCampaignSelection ? (
              <label>
                Campaign
                <select
                  onChange={(event) => onFormStateChange({ campaignId: event.target.value })}
                  value={markerFormState.campaignId}
                >
                  <option value="">Choose campaign</option>
                  {markerCampaignOptions.map((campaign) => (
                    <option key={campaign.id} value={campaign.id}>{campaign.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              What changed?
              <input
                maxLength={changeMarkerNoteMaxLength}
                onChange={(event) => onFormStateChange({ note: event.target.value })}
                placeholder="Worked from Italy, launched pricing page, started posting daily, changed landing page..."
                type="text"
                value={markerFormState.note}
              />
            </label>
            <div className="button-row">
              <button className="primary-button" disabled={readOnly || markerActionLoading === 'saving'} onClick={onSave} type="button">
                {markerActionLoading === 'saving' ? 'Saving...' : editingMarker ? 'Save change' : 'Add change'}
              </button>
              <button className="secondary-button" disabled={!canDismiss} onClick={onClose} type="button">Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
