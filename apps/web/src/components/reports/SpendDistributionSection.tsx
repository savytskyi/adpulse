import type { ReactNode } from 'react';
import { CardSkeleton } from '../LoadingSkeleton';
import { PlatformIcon } from '../PlatformIcon';
import { DistributionRankingCard } from './DistributionRankingCard';
import { ReportSectionState as SectionState } from './ReportSectionState';
import { SpendByPlatformCard } from './SpendByPlatformCard';
import { formatMetricValue, getReportMetricLabel, type ReportMetricLabelOverrides } from './ReportVisualsUtils';
import { formatNumber } from '../../lib/formatters';
import type {
  ReportDistributionItem,
  ReportMetricKey,
} from '../../lib/reportsDashboard';

type ReportSectionStateValue = 'loading' | 'unavailable' | 'no_data' | 'ready';

function getDistributionShare(item: ReportDistributionItem | null, items: ReportDistributionItem[]) {
  if (!item) return null;
  const total = items.reduce((sum, current) => sum + current.value, 0);
  return total > 0 ? `${formatNumber((item.value / total) * 100, 1)}% of total` : null;
}

function SpendDistributionInsightCard({
  accent,
  currency,
  description,
  item,
  metric,
  secondary,
  title,
}: {
  accent: 'blue' | 'orange' | 'purple';
  currency?: string;
  description: string;
  item: ReportDistributionItem | null;
  metric: ReportMetricKey;
  secondary?: string | null;
  title: string;
}) {
  return (
    <article className={`ads-distribution-insight ads-distribution-insight--${accent}`}>
      <h4>{title}</h4>
      <p>{description}</p>
      {item ? (
        <div className="ads-distribution-insight__result">
          <span className="ads-distribution-insight__icon">
            <PlatformIcon platform={item.platform || item.id} size={14} />
          </span>
          <div>
            <strong>{item.label}</strong>
            <span>{formatMetricValue(metric, item.value, currency)}{secondary ? ` · ${secondary}` : ''}</span>
          </div>
        </div>
      ) : (
        <div className="ads-distribution-insight__empty">No matching data in the current ads scope.</div>
      )}
    </article>
  );
}

export function SpendDistributionSection({
  collapsed,
  conversionRanking,
  distributionError,
  distributionSectionState,
  hasInstagramFollowData,
  hasInstagramProfileVisitData,
  headerAction,
  instagramFollowRanking,
  instagramProfileVisitRanking,
  metricLabelOverrides,
  platformDistribution,
  reportCurrency,
  revenueRanking,
  spendRanking,
}: {
  collapsed: boolean;
  conversionRanking: ReportDistributionItem[];
  distributionError: string | null;
  distributionSectionState: ReportSectionStateValue;
  hasInstagramFollowData: boolean;
  hasInstagramProfileVisitData: boolean;
  headerAction: ReactNode;
  instagramFollowRanking: ReportDistributionItem[];
  instagramProfileVisitRanking: ReportDistributionItem[];
  metricLabelOverrides?: ReportMetricLabelOverrides | null;
  platformDistribution: ReportDistributionItem[];
  reportCurrency?: string | null;
  revenueRanking: ReportDistributionItem[];
  spendRanking: ReportDistributionItem[];
}) {
  const topPlatform = platformDistribution[0] || null;
  const topCampaign = revenueRanking[0] || spendRanking[0] || null;
  const topCampaignMetric: ReportMetricKey = revenueRanking[0] ? 'revenue' : 'spend';
  const topAudienceItem = instagramProfileVisitRanking[0] || instagramFollowRanking[0] || null;
  const topAudienceMetric: ReportMetricKey = instagramProfileVisitRanking[0]
    ? 'instagramProfileVisits'
    : 'instagramFollows';
  const conversionLabel = getReportMetricLabel('conversions', metricLabelOverrides);
  const conversionLabelLower = conversionLabel.toLowerCase();

  return (
    <section className="panel-card ads-spend-distribution-section">
      <div className="section-header">
        <div>
          <h3>Spend distribution</h3>
          <p>See how budget, revenue, {conversionLabelLower}, and Instagram outcomes are concentrated across platforms and campaigns.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : (
        <>
          {distributionError ? <p className="muted-text">Distribution views unavailable: {distributionError}. Showing rankings from available campaign data.</p> : null}
          {distributionSectionState === 'loading' || distributionSectionState === 'unavailable' || distributionSectionState === 'no_data' ? null : (
            <div className="ads-distribution-insights">
              <SpendDistributionInsightCard
                accent="blue"
                currency={reportCurrency || undefined}
                description="The platform with the highest selected spend in this report."
                item={topPlatform}
                metric="spend"
                secondary={getDistributionShare(topPlatform, platformDistribution)}
                title="Top platform by spend"
              />
              <SpendDistributionInsightCard
                accent="orange"
                currency={reportCurrency || undefined}
                description={topCampaignMetric === 'revenue' ? 'The campaign currently driving the most attributed revenue.' : 'The campaign currently receiving the most spend.'}
                item={topCampaign}
                metric={topCampaignMetric}
                secondary={topCampaignMetric === 'revenue' ? getDistributionShare(topCampaign, revenueRanking) : getDistributionShare(topCampaign, spendRanking)}
                title="Top campaign"
              />
              <SpendDistributionInsightCard
                accent="purple"
                currency={reportCurrency || undefined}
                description="The campaign with the strongest available Instagram engagement signal."
                item={topAudienceItem}
                metric={topAudienceMetric}
                secondary={getDistributionShare(topAudienceItem, topAudienceMetric === 'instagramProfileVisits' ? instagramProfileVisitRanking : instagramFollowRanking)}
                title="Audience engagement"
              />
            </div>
          )}
          <div className="report-grid report-grid--distribution">
            {distributionSectionState === 'loading' ? (
              [0, 1, 2, 3].map((index) => <CardSkeleton key={index} />)
            ) : distributionSectionState === 'unavailable' ? (
              <SectionState message="Distribution views are unavailable for the selected date range right now." />
            ) : distributionSectionState === 'no_data' ? (
              <SectionState message="No spend, revenue, conversion, or Instagram outcome distribution is available for the selected range or filters." />
            ) : (
              <>
                <SpendByPlatformCard currency={reportCurrency || undefined} items={platformDistribution} />
                <DistributionRankingCard currency={reportCurrency || undefined} emptyMessage="No campaign spend in the selected range." items={spendRanking} metric="spend" title="Spend by campaign" />
                <DistributionRankingCard currency={reportCurrency || undefined} emptyMessage="Revenue has not been attributed to campaigns yet." items={revenueRanking} metric="revenue" title="Revenue by campaign" />
                <DistributionRankingCard currency={reportCurrency || undefined} emptyMessage={`No campaign ${conversionLabelLower} were recorded in this range.`} items={conversionRanking} metric="conversions" title={`${conversionLabel} by campaign`} />
                {hasInstagramFollowData ? (
                  <DistributionRankingCard currency={reportCurrency || undefined} emptyMessage="No Instagram follows were recorded in this range." items={instagramFollowRanking} metric="instagramFollows" title="Instagram follows by campaign" />
                ) : null}
                {hasInstagramProfileVisitData ? (
                  <DistributionRankingCard currency={reportCurrency || undefined} emptyMessage="No profile visits were recorded in this range." items={instagramProfileVisitRanking} metric="instagramProfileVisits" title="Profile visits by campaign" />
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
