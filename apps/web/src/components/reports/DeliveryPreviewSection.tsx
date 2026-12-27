import { formatMoney } from '../../lib/formatters';
import type { ReactNode } from 'react';
import { DeliveryPreview } from './DeliveryPreview';
import { formatReportDateLabel } from '../../lib/reportDateRange';
import { describeReportDataSource, describeReportRun } from '../../lib/reportDataSource';
import type { ReportConfig, LatestReport } from '../../lib/types';

export function DeliveryPreviewSection({
  actions,
  collapsed = false,
  deliveryChannels,
  deliveryPreviewNote,
  headerAction = null,
  selectedRun,
}: {
  actions?: ReactNode;
  collapsed?: boolean;
  deliveryChannels: ReportConfig['deliveryChannels'];
  deliveryPreviewNote: string;
  headerAction?: ReactNode;
  selectedRun: LatestReport | null;
}) {
  const brief = selectedRun?.brief?.provenance;
  return (
    <section className="panel-card saved-report-card delivery-preview-section">
      <div className="section-header">
        <div>
          <h3>Delivery preview</h3>
          <p>Review the delivery summary before you send it.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : (
        <>
          {actions}
          <p className="muted-text">{deliveryPreviewNote}</p>
          {selectedRun ? (
            <p className="muted-text" aria-label="Saved report source">
              {describeReportRun(selectedRun)}{selectedRun.provenance?.source ? ` · ${describeReportDataSource(selectedRun.provenance)?.split(' · ')[0]}` : ''}
            </p>
          ) : null}
          {selectedRun ? <p className="muted-text">
            Saved spend {selectedRun.currency ? formatMoney(selectedRun.summary.spend, selectedRun.currency) : 'unavailable'}
            {selectedRun.cash ? ` · Net cash ${selectedRun.cash.summary
              ? formatMoney(selectedRun.cash.summary.netReceived, selectedRun.cash.currency) : 'unavailable'}${selectedRun.cash.availability?.state === 'partial' ? ' (partial)' : ''}` : ''}
          </p> : null}
          {selectedRun?.warnings?.length ? (
            <ul className="muted-text" aria-label="Saved report data warnings">
              {selectedRun.warnings.map((warning) => <li key={warning.message}>{warning.message}</li>)}
            </ul>
          ) : null}
          {brief ? (
            <p className="muted-text">
              Brief period {formatReportDateLabel(brief.range.start)} to {formatReportDateLabel(brief.range.end)} ({brief.timezone}){brief.completeness === 'complete' ? '' : '. The figures come from this run. The recommendations use saved daily history, which does not cover the whole period yet'}
            </p>
          ) : null}
          {selectedRun?.message ? <DeliveryPreview channels={deliveryChannels} message={selectedRun.message} /> : null}
        </>
      )}
    </section>
  );
}
