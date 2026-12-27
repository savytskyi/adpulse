export function AudienceSourceMetricListCard({
  items,
  title,
}: {
  items: Array<{ id: string; label: string; value: string }>;
  title: string;
}) {
  return (
    <article className="panel-card">
      <h3>{title}</h3>
      <div className="audience-report-list">
        {items.slice(0, 6).map((item) => (
          <p key={item.id}><strong>{item.label}</strong><span>{item.value}</span></p>
        ))}
      </div>
    </article>
  );
}
