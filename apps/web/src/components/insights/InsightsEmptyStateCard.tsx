import { Link } from 'react-router-dom';

export function InsightsEmptyStateCard({
  detail,
  isLoading,
  onRefresh,
  reportHref,
  title,
}: {
  detail: string;
  isLoading: boolean;
  onRefresh: () => void;
  reportHref: string;
  title: string;
}) {
  return (
    <section className="panel-card dashboard-empty-state">
      <h3>{title}</h3>
      <p className="muted-text">{detail}</p>
      <div className="button-row">
        <button className="secondary-button" disabled={isLoading} onClick={onRefresh} type="button">
          {isLoading ? 'Refreshing...' : 'Refresh view'}
        </button>
        <Link className="secondary-button" to={reportHref}>
          Open supporting reports
        </Link>
      </div>
    </section>
  );
}
