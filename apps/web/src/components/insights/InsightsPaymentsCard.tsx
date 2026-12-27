import { formatMoney } from '../../lib/formatters';
import { Link } from 'react-router-dom';
import { MetricCardSkeletonGrid, TableSkeleton } from '../LoadingSkeleton';
import { hasPaymentData } from './insightsRevenueCard';
import type { PaymentsReportResponse } from '../../lib/types';

export function InsightsPaymentsCard({
  error,
  isLoading,
  reportHref,
  response,
}: {
  error: string | null;
  isLoading: boolean;
  reportHref: string;
  response: PaymentsReportResponse | null;
}) {
  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <h3>Payments</h3>
          <p>Workspace-wide payments for the selected insight range.</p>
        </div>
        <Link className="secondary-button" to={reportHref}>
          View payments
        </Link>
      </div>
      {error ? <p className="muted-text">Payments unavailable: {error}</p> : null}
      {isLoading ? (
        <>
          <MetricCardSkeletonGrid count={3} />
          <TableSkeleton columns={1} rows={2} />
        </>
      ) : null}
      {!isLoading && response ? (
        <>
          {response.summary && hasPaymentData(response) && !error ? <div className="provider-badge-row">
            <span className="trend-pill trend-pill--neutral">Gross {formatMoney(response.summary.grossReceived, response.currency)}</span>
            <span className="trend-pill trend-pill--neutral">Refunds {formatMoney(response.summary.refunds, response.currency)}</span>
            <span className="trend-pill trend-pill--neutral">Net {formatMoney(response.summary.netReceived, response.currency)}</span>
          </div> : null}
          {response.insights.length > 0 ? (
            <div className="table-shell">
              <table className="campaign-table">
                <tbody>
                  {response.insights.map((item) => (
                    <tr key={item.type}>
                      <td>
                        <div className="table-primary">{item.title}</div>
                        <div className="table-secondary">{item.description}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted-text">No payment-specific alerts for this range yet.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
