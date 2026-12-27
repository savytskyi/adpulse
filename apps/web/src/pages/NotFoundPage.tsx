import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <section className="page-stack">
      <div className="panel-card">
        <h1>Page not found</h1>
        <p>The page you requested does not exist or is no longer available.</p>
        <Link to="/app/insights">Go to insights</Link>
      </div>
    </section>
  );
}
