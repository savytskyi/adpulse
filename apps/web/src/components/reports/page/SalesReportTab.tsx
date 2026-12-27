import { useState } from 'react';
import { PaymentsReceivedSection } from '../PaymentsReceivedSection';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';
import type { ReportsPageData } from './ReportsPageContent.types';

export type SalesReportProps = Pick<ReportsPageData,
  | 'handleExportPayments'
  | 'paymentsReportError'
  | 'paymentsReportLoading'
  | 'paymentsReportResponse'
  | 'rangeValidationMessage'
  | 'reportCurrency'
  | 'retryPayments'
  | 'wayForPayPaymentsReportError'
  | 'wayForPayPaymentsReportLoading'
  | 'wayForPayPaymentsReportResponse'
> & ReportSectionControlProps;

export function SalesReportTab({ props }: { props: SalesReportProps }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const collapsed = isReportSectionCollapsed(props, 'paymentsReceived');
  const toggle = reportSectionToggle(props, 'paymentsReceived', 'Payments Received');

  async function exportPayments() {
    setExporting(true);
    setExportError(null);
    try {
      await props.handleExportPayments?.();
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Could not download payments');
    } finally {
      setExporting(false);
    }
  }

  return (
    <PaymentsReceivedSection
      collapsed={collapsed}
      headerAction={<div className="button-row">
        {exportError && <span role="alert">{exportError}</span>}
        {!collapsed && props.handleExportPayments && (
          <button className="secondary-button" disabled={exporting} onClick={exportPayments} type="button">
            {exporting ? 'Downloading…' : 'Download payments CSV'}
          </button>
        )}
        {toggle}
      </div>}
      onRetry={props.retryPayments}
      paymentsDateError={props.rangeValidationMessage}
      paymentsReportError={props.paymentsReportError || null}
      paymentsReportLoading={Boolean(props.paymentsReportLoading)}
      paymentsReportResponse={props.paymentsReportResponse || null}
      reportCurrency={props.reportCurrency || undefined}
      wayForPayTrendError={props.wayForPayPaymentsReportError || null}
      wayForPayTrendLoading={Boolean(props.wayForPayPaymentsReportLoading)}
      wayForPayTrendResponse={props.wayForPayPaymentsReportResponse || null}
    />
  );
}
