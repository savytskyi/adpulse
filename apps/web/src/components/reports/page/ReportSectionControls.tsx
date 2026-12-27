import { ReportSectionCollapseButton } from '../ReportSectionCollapseButton';
import type { ReportSectionKey } from '../../../lib/reportViewState';
import type { ReportsPageData } from './ReportsPageContent.types';

export type ReportSectionControlProps = Pick<ReportsPageData,
  | 'isSectionCollapsed'
  | 'toggleSection'
>;

export function isReportSectionCollapsed(props: ReportSectionControlProps, sectionKey: ReportSectionKey) {
  return Boolean(props.isSectionCollapsed?.(sectionKey));
}

export function reportSectionToggle(props: ReportSectionControlProps, sectionKey: ReportSectionKey, label: string) {
  return (
    <ReportSectionCollapseButton
      collapsed={isReportSectionCollapsed(props, sectionKey)}
      label={label}
      onToggle={() => props.toggleSection?.(sectionKey)}
    />
  );
}
