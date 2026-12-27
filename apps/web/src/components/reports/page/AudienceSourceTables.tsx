import { PlatformIcon } from '../../PlatformIcon';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import { getAudienceCalculationCopy } from '../../../services/reports/funnelAudienceCalculation';
import type { AudienceCalculationMode } from '../../../services/reports/funnelImpactModels';
import { buildAudienceSourceRows, buildPaymentSourceRows, buildSpendSourceRows, type AudienceReportSourceRow, type AudienceReportDataProps } from './AudienceReportData';

function AudienceSourceMiniTable({ audienceValueLabel = 'New audience', currency, emptyMessage, kind, rows, shareHeader = '% of total', title }: { audienceValueLabel?: string; currency?: string | null; emptyMessage: string; kind: 'spend' | 'audience' | 'payments'; rows: AudienceReportSourceRow[]; shareHeader?: string; title: string }) {
  const valueHeader = kind === 'spend' ? 'Amount' : kind === 'payments' ? 'Payments' : audienceValueLabel;

  return (
    <article className="audience-impact-panel audience-source-card">
      <div className="audience-source-card__header">
        <h3>{title}</h3>
        <p>{kind === 'spend' ? 'Where the spend began across key channels.' : kind === 'payments' ? 'Where payments were made through.' : `Audience movement by provider, using ${audienceValueLabel.toLowerCase()}.`}</p>
      </div>
      {rows.length === 0 ? <p className="muted-text">{emptyMessage}</p> : (
        <div className="audience-table-shell">
          <table className="audience-mini-table">
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Provider</th>
                <th scope="col">{valueHeader}</th>
                <th scope="col">{shareHeader}</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 5).map((row) => (
                <tr key={row.id}>
                  <td>
                    <span className="audience-source-name"><PlatformIcon platform={row.platformKey} size={14} />{row.source}</span>
                  </td>
                  <td>{row.provider}</td>
                  <td>
                    {kind === 'spend' ? formatMoney(row.value, currency || undefined) : formatCount(row.value, 0)}
                    {row.secondary ? <span className="audience-source-secondary">{row.secondary}</span> : null}
                  </td>
                  <td>{row.share === null ? 'n/a' : `${formatNumber(row.share, 1)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}

export function AudienceSourceTables({ audienceCalculationMode = 'new_audience', currency, props }: { audienceCalculationMode?: AudienceCalculationMode; currency?: string | null; props: AudienceReportDataProps }) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const audienceShareHeader = audienceCalculationMode === 'net_growth' ? 'Share of movement' : '% of total';

  return (
    <div className="audience-source-grid">
      <AudienceSourceMiniTable currency={currency} emptyMessage="No spend sources were available for this period." kind="spend" rows={buildSpendSourceRows(props)} title="Spend sources" />
      <AudienceSourceMiniTable audienceValueLabel={audienceCalculationCopy.audienceLabel} currency={currency} emptyMessage="No audience sources were available for this period." kind="audience" rows={buildAudienceSourceRows(props, audienceCalculationMode)} shareHeader={audienceShareHeader} title="Audience sources" />
      <AudienceSourceMiniTable currency={currency} emptyMessage="No payment sources were available for this period." kind="payments" rows={buildPaymentSourceRows(props)} title="Payment sources" />
    </div>
  );
}
