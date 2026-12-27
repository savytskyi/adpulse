import type { ReportTabId } from '../../../lib/reportTabs';
import { AdsReportTab } from './AdsReportTab';
import { AudienceReportTab } from './AudienceReportTab';
import { BusinessReportTab } from './BusinessReportTab';
import { GeneralReportTab } from './GeneralReportTab';
import { SalesReportTab } from './SalesReportTab';
import { SavedReportsTab } from './SavedReportsTab';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';

export function ReportTabContent({ activeTab, props }: { activeTab: ReportTabId; props: ReportsPageData }) {
  const rowSectionState = (props.rowSectionState || 'ready') as ReportSectionStateValue;

  if (activeTab === 'general') {
    return <GeneralReportTab props={props} />;
  }

  if (activeTab === 'ads') {
    return <AdsReportTab props={props} rowSectionState={rowSectionState} />;
  }

  if (activeTab === 'audience') {
    return <AudienceReportTab props={props} />;
  }

  if (activeTab === 'sales') {
    return <SalesReportTab props={props} />;
  }

  if (activeTab === 'reports') {
    return <SavedReportsTab props={props} />;
  }

  return <BusinessReportTab props={props} />;
}
