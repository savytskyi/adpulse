import { AudienceImpactReport, type AudienceImpactProps } from './AudienceImpactReport';
import type { ReportsPageData } from './ReportsPageContent.types';
import { alignFunnelImpactResponseWithCoreFunnel } from '../../../services/reports/funnelImpactAlignment';

export type AudienceReportProps = Pick<ReportsPageData,
  | 'coreFunnelLoading'
  | 'coreFunnelResponse'
  | 'funnelImpactLoading'
  | 'funnelImpactResponse'
  | 'reportCurrency'
> & AudienceImpactProps;

export function AudienceReportTab({ props }: { props: AudienceReportProps }) {
  const isAwaitingCoreFunnel = Boolean(props.coreFunnelLoading && !props.coreFunnelResponse);
  // Payments can arrive first. Without the audience data the totals would read zero.
  const isAwaitingAudience = Boolean(props.funnelImpactLoading && !props.funnelImpactSignalsResponse);
  const audienceProps = {
    ...props,
    funnelImpactLoading: Boolean(props.funnelImpactLoading || isAwaitingCoreFunnel),
    funnelImpactResponse: isAwaitingCoreFunnel || isAwaitingAudience ? null : alignFunnelImpactResponseWithCoreFunnel(props.funnelImpactResponse, props.coreFunnelResponse),
    reportCurrency: props.coreFunnelResponse?.currency || props.reportCurrency,
  };

  return (
    <AudienceImpactReport props={audienceProps} />
  );
}
