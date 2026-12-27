import { formatRelativeDate, humanizeStatus } from '../../lib/formatters';
import type { AudienceEventsResponse } from '../../lib/types';

export function RecentAudienceEventsCard({ events }: { events: AudienceEventsResponse['events'] }) {
  if (events.length === 0) {
    return null;
  }

  return (
    <section className="panel-card">
      <h3>Recent audience events</h3>
      <div className="audience-timeline">
        {events.slice(0, 8).map((event) => (
          <p key={event.id}><strong>{humanizeStatus(event.eventType)}</strong><span>{event.personName || 'Unresolved person'} · {formatRelativeDate(event.occurredAt)}</span></p>
        ))}
      </div>
    </section>
  );
}
