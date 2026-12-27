import { AdsWorkspaceSections, type AdsWorkspaceProps } from './AdsWorkspaceSections';
import { FlowBlock } from './FlowBlock';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';

export type AdsReportProps = Pick<ReportsPageData,
  | 'adsPayerCount'
  | 'coreFunnelError'
  | 'coreFunnelLoading'
  | 'coreFunnelResponse'
  | 'displaySummary'
  | 'hasScopedCampaignFocus'
  | 'reportCurrency'
  | 'searchQuery'
  | 'selectedAccountId'
  | 'selectedCampaignTriage'
  | 'selectedPlatform'
  | 'selectedStatus'
  | 'sortedRows'
> & AdsWorkspaceProps;

export function AdsReportTab({ props, rowSectionState }: { props: AdsReportProps; rowSectionState: ReportSectionStateValue }) {
  const reportCurrency = props.coreFunnelResponse?.currency || props.reportCurrency;
  const allowRowScopedMismatch = props.selectedPlatform !== 'all'
    || props.selectedAccountId !== 'all'
    || props.selectedStatus !== 'all'
    || Boolean(props.hasScopedCampaignFocus)
    || Boolean(props.searchQuery?.trim())
    || props.selectedCampaignTriage !== 'all';

  return (
    <>
      <FlowBlock
        allowRowScopedMismatch={allowRowScopedMismatch}
        displaySummary={props.displaySummary || {}}
        error={props.coreFunnelError}
        isRangeValid={!props.rangeValidationMessage}
        loading={props.coreFunnelLoading}
        payerCount={allowRowScopedMismatch ? null : props.adsPayerCount}
        reportCurrency={reportCurrency}
        response={props.coreFunnelResponse}
        rows={props.sortedRows || []}
      />
      <AdsWorkspaceSections props={props} rowSectionState={rowSectionState} />
    </>
  );
}
