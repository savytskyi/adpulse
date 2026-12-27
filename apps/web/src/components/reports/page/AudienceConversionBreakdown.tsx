import type { ReactNode } from 'react';
import { PlatformIcon } from '../../PlatformIcon';
import { TableSkeleton } from '../../LoadingSkeleton';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import type { ReportsPageData } from './ReportsPageContent.types';
import { buildAudienceConversionRows, type AudienceReportDataProps } from './AudienceReportData';

export type AudienceConversionProps = Pick<ReportsPageData,
  | 'conversionBreakdownLoading'
> & AudienceReportDataProps;

export function AudienceConversionBreakdown({ collapsed = false, currency, headerAction = null, props }: { collapsed?: boolean; currency?: string | null; headerAction?: ReactNode; props: AudienceConversionProps }) {
  const rows = buildAudienceConversionRows(props);

  return (
    <section className="audience-impact-panel audience-conversion-breakdown">
      <div className="audience-subsection-header">
        <div>
          <h3>Conversion breakdown</h3>
          <p>See which tracked actions made up the current conversion total. AdPulse clears up technical event noise for usability.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : props.conversionBreakdownLoading ? (
        <TableSkeleton className="audience-table-shell audience-table-shell--wide" columns={5} rows={8} tableClassName="audience-breakdown-table" />
      ) : rows.length === 0 ? <SectionState message="No tracked conversion events were recorded for the selected range." /> : (
        <div className="audience-table-shell audience-table-shell--wide">
          <table className="audience-breakdown-table">
            <thead>
              <tr>
                <th scope="col">Postback name</th>
                <th scope="col">Conversion count</th>
                <th scope="col">Share of total</th>
                <th scope="col">Value</th>
                <th scope="col">Share of value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="audience-conversion-name"><PlatformIcon platform={row.platformKey} size={14} /><span>{row.label}</span></div>
                    <div className="table-secondary">{row.detail}</div>
                  </td>
                  <td>{formatCount(row.count, 0)}</td>
                  <td><AudienceShareBar value={row.share} /></td>
                  <td>{formatMoney(row.value, currency || undefined)}</td>
                  <td><AudienceShareBar value={row.valueShare} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AudienceShareBar({ value }: { value: number }) {
  return (
    <span className="audience-share-bar">
      <span>{formatNumber(value, 1)}%</span>
      <span className="audience-share-bar__track"><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>
    </span>
  );
}
