import { endSentence } from '../../../lib/formatters';
import type { FunnelImpactResponse } from '../../../services/reports/funnelImpactModels';

function getAttributionConfidenceCopy(confidence: FunnelImpactResponse['dataQuality']['attributionConfidence'] | undefined) {
  switch (confidence) {
    case 'direct':
      return 'Deterministic identity matches link some payments to audience members. Aggregate ratios still compare totals in this range.';
    case 'probable':
      return 'Some payment and audience signals match through deterministic attribution hints, but reports still avoid exact attribution claims.';
    case 'directional':
      return 'No person-level payment/audience identity match is available, so this view uses blended directional aggregates.';
    default:
      return 'Identity evidence is unavailable, so this view stays directional until real audience and payment signals can be matched.';
  }
}

export function FunnelDataQualityNote({
  dataQuality,
  errorMessages,
  id,
  onClose,
}: {
  dataQuality: FunnelImpactResponse['dataQuality'] | null | undefined;
  errorMessages: string[];
  id?: string;
  onClose?: () => void;
}) {
  return (
    <div className="funnel-impact-note" id={id}>
      <div className="funnel-impact-note__header">
        <p className="funnel-impact-note__headline">
          <strong>Attribution confidence: {dataQuality?.attributionConfidence || 'unknown'}.</strong> {getAttributionConfidenceCopy(dataQuality?.attributionConfidence)}
        </p>
        {onClose ? (
          <button aria-label="Hide directional view help" className="funnel-impact-note__close" onClick={onClose} type="button">
            <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
              <path d="m6 6 12 12" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
              <path d="m18 6-12 12" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
            </svg>
          </button>
        ) : null}
      </div>
      {errorMessages.map((message) => (
        <p className="muted-text" key={message}>Business impact data partially unavailable: {endSentence(message)}</p>
      ))}
      {(dataQuality?.notes || []).map((note) => (
        <p className="muted-text" key={note}>{note}</p>
      ))}
    </div>
  );
}
