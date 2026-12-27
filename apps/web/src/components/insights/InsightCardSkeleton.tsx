export function InsightCardSkeleton() {
  return (
    <article aria-hidden="true" className="insight-card insight-card--featured insight-card-skeleton">
      <div className="insight-card__header">
        <div className="insight-card-skeleton__scope" />
        <div className="insight-card-skeleton__badges">
          <div className="insight-card-skeleton__pill" />
          <div className="insight-card-skeleton__pill insight-card-skeleton__pill--short" />
        </div>
      </div>
      <div className="insight-card__body">
        <div className="insight-card-skeleton__eyebrow" />
        <div className="insight-card-skeleton__title" />
        <div className="insight-card-skeleton__line insight-card-skeleton__line--medium" />
        <div className="insight-card-skeleton__line" />
        <div className="insight-card-skeleton__line insight-card-skeleton__line--short" />
      </div>
      <div className="insight-card__footer">
        <div className="insight-card-skeleton__line insight-card-skeleton__line--medium" />
        <div className="insight-card-skeleton__button" />
      </div>
    </article>
  );
}
