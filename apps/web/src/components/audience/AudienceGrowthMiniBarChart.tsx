import type { AudienceOverviewResponse } from '../../lib/types';

export function AudienceGrowthMiniBarChart({ points }: { points: AudienceOverviewResponse['reports']['audienceGrowthOverTime'] }) {
  return (
    <article className="panel-card">
      <h3>Audience growth over time</h3>
      <div className="audience-mini-bars">
        {points.slice(-14).map((point) => (
          <div className="audience-mini-bar" key={point.date} title={`${point.date}: ${point.count}`}>
            <span style={{ height: `${Math.max(8, Math.min(100, point.count * 10))}%` }} />
            <small>{point.date.slice(5)}</small>
          </div>
        ))}
      </div>
    </article>
  );
}
