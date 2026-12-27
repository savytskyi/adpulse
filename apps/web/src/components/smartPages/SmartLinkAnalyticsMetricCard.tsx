export function SmartLinkAnalyticsMetricCard({ detail, label, value }: { detail?: string; label: string; value: string | number }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail ? <small className="metric-card__detail">{detail}</small> : null}
    </article>
  );
}
