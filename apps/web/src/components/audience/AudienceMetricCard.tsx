export function AudienceMetricCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <article className="metric-card audience-metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail ? <p>{detail}</p> : null}
    </article>
  );
}
