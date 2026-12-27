import type { AudiencePersonDetailResponse } from '../../lib/types';

export function AudienceRawEventsCard({ rawEvents }: { rawEvents: AudiencePersonDetailResponse['rawEvents'] }) {
  return (
    <details className="panel-card audience-raw-debug">
      <summary>Event diagnostics</summary>
      <p className="muted-text">Raw payloads and event properties are redacted from customer-facing person details.</p>
      {rawEvents.length > 0 ? (
        <ul className="audience-diagnostics-list">
          {rawEvents.map((event) => (
            <li key={event.id}>{event.eventType} - {event.id}</li>
          ))}
        </ul>
      ) : (
        <p className="muted-text">No event diagnostics available.</p>
      )}
    </details>
  );
}
