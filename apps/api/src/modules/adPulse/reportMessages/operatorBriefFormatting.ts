import type { AudienceChannelDeliveryMetrics, InsightDeliverySource } from './deliveryFormatting';
import type {
  StoredDeliveryDecisionPayload,
  StoredDeliveryDecisionTable,
  StoredDeliveryDecisionTableCell,
} from '../reportData/deliveryDecision';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import type { CampaignReportRow } from '../types';

type BriefInsight = InsightDeliverySource['insights'][number];
type BriefGroupDecision = NonNullable<InsightDeliverySource['groupDecision']>;
type BriefMetricName = keyof NonNullable<BriefInsight['metrics']>;
type BriefPaymentBreakdownRow = NonNullable<NonNullable<InsightDeliverySource['paymentsReport']>['providerBreakdown']>[number];
type BriefAudienceRow = NonNullable<InsightDeliverySource['audienceRows']>[number];
type BriefAudienceChannelRow = NonNullable<InsightDeliverySource['audienceChannelRows']>[number];

function sentence(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function limitSentences(value: string, limit: number) {
  const sentences = (value.match(/.+?(?:[.!?]+(?=\s|$)|$)/g) || [value])
    .map((item) => sentence(item))
    .filter(Boolean);

  return sentences.slice(0, limit).join(' ');
}

function unique(values: Array<string | null | undefined>, limit = Number.POSITIVE_INFINITY) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const trimmed = value?.trim();
    if (!trimmed) return;

    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;

    seen.add(key);
    result.push(trimmed);
  });

  return result.slice(0, limit);
}

function formatMoneyMajor(amount: number, currency: string) {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    ...(Number.isInteger(amount) ? { minimumFractionDigits: 0 } : {}),
  }).format(amount);
}

/** Costs per click and per thousand views are small, so they always keep both decimals. */
function formatMoneyRate(amount: number | null, currency: string) {
  if (amount === null) return '-';
  return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(amount);
}

function formatNumber(value: number, maximumFractionDigits = 0) {
  return new Intl.NumberFormat('en-IE', { maximumFractionDigits }).format(value);
}

function isAccountLevelInsight(insight: BriefInsight) {
  return insight.entityLevel === 'account' || insight.entityLabel?.trim().toLowerCase() === 'account';
}

function resolveInsightCardTitle(insight: BriefInsight) {
  if (insight.statusLabel?.trim()) {
    return insight.statusLabel.trim();
  }

  if (insight.type === 'data_tracking_issue') return 'Reporting issue';
  if (insight.type === 'early_learning') return 'Best early signal';
  if (insight.type === 'scaling_opportunity' || insight.type === 'positive_spike') return 'Opportunity';
  if (insight.type === 'performance_drop' || insight.type === 'engagement_drop' || insight.type === 'cost_increase') return 'Declining';
  if (insight.type === 'wasted_spend' || insight.type === 'traffic_without_results' || insight.type === 'traffic_quality_issue') return 'Needs action';

  return 'Watch';
}

function uniqueInsights(insights: Array<BriefInsight | null | undefined>, limit: number) {
  const seen = new Set<string>();
  const result: BriefInsight[] = [];

  insights.forEach((insight) => {
    if (!insight) return;
    const key = insight.id || `${insight.entityLevel || 'item'}:${insight.entityId || insight.entityName || result.length}`;
    if (seen.has(key)) return;

    seen.add(key);
    result.push(insight);
  });

  return result.slice(0, limit);
}

function formatSignedPercent(value: number) {
  const precision = Math.abs(value) < 10 ? 1 : 0;
  return `${value > 0 ? '+' : ''}${formatNumber(value, precision)}%`;
}

function formatPercentValue(value: number | null) {
  if (value === null) return '-';
  return `${formatNumber(value, Math.abs(value) < 10 ? 2 : 1)}%`;
}

function formatCount(value: number) {
  return formatNumber(value, Number.isInteger(value) ? 0 : 1);
}

function tableDeltaTone(metricName: 'spend' | 'revenue' | 'impressions' | 'clicks' | 'ctr' | 'cpc' | 'cpm', delta: number | null | undefined): StoredDeliveryDecisionTableCell['tone'] {
  if (delta === null || delta === undefined || delta === 0 || metricName === 'spend') {
    return 'neutral';
  }

  if (metricName === 'cpc' || metricName === 'cpm') {
    return delta < 0 ? 'positive' : 'negative';
  }

  return delta > 0 ? 'positive' : 'negative';
}

function buildTableCell(value: string, metricName?: 'spend' | 'revenue' | 'impressions' | 'clicks' | 'ctr' | 'cpc' | 'cpm', delta?: number | null): StoredDeliveryDecisionTableCell {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return { value };
  }

  return {
    value,
    badge: formatSignedPercent(delta),
    tone: metricName ? tableDeltaTone(metricName, delta) : 'neutral',
  };
}

function reportRowHasActivity(row: CampaignReportRow) {
  return row.spend > 0 || row.impressions > 0 || row.clicks > 0 || (row.revenue || 0) > 0 || (row.conversions || 0) > 0;
}

function findInsightForReportRow(row: CampaignReportRow, insights: BriefInsight[]) {
  return insights.find((insight) => (
    insight.entityLevel === 'campaign'
    && insight.platform === row.platform
    && insight.externalAccountId
    && buildAccountScopeKey({ platform: row.platform, accountId: insight.externalAccountId }) === buildAccountScopeKey(row)
    && insight.entityId === row.campaignId
  )) || null;
}

function normalizeStatusLabel(value: string | null | undefined) {
  const normalized = String(value || '').trim().replace(/[_-]+/g, ' ').toLowerCase();
  if (!normalized) return 'Active';
  return normalized.split(/\s+/).map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join(' ');
}

function resolveTableStatus(row: CampaignReportRow | null, insight: BriefInsight | null) {
  if (insight?.context?.deliveryStatus === 'paused') return 'Paused';
  if (insight?.statusLabel?.trim()) return insight.statusLabel.trim();
  if (insight?.type === 'data_tracking_issue') return 'Tracking issue';
  if (insight?.priorityGroup === 'fix_now') return 'Needs action';
  if (insight?.priorityGroup === 'opportunity' || insight?.type === 'scaling_opportunity' || insight?.type === 'positive_spike') return 'Opportunity';
  if (insight?.priorityGroup === 'learning' || insight?.type === 'early_learning') return 'Learning';
  if (insight?.type === 'stable_performance') return 'Stable';
  return row ? normalizeStatusLabel(row.status) : resolveInsightCardTitle(insight as BriefInsight);
}

function hasWeakRevenueAttributionForInsight(insight: BriefInsight | null) {
  if (!insight) return true;
  const attributionQuality = insight.context?.attributionQuality;
  const caveatText = [
    ...(insight.sharedCaveats || []),
    ...(insight.trustExplanation?.caveats || []),
    ...(insight.narrative?.trustExplanation?.caveats || []),
  ].join(' ');

  return attributionQuality === 'weak'
    || attributionQuality === 'none'
    || attributionQuality === 'partial'
    || insight.attributionMode === 'audience_efficiency'
    || insight.attributionMode === 'unattributed'
    || /revenue attribution|attribution is weak|ad attribution|revenue impact is not reliable/i.test(caveatText);
}

function isRevenueAttributionReliable(insight: BriefInsight | null) {
  if (!insight) return false;
  const attributionQuality = insight.context?.attributionQuality;
  if (attributionQuality === 'weak' || attributionQuality === 'none' || attributionQuality === 'partial') return false;
  if (insight.attributionMode === 'audience_efficiency' || insight.attributionMode === 'unattributed') return false;
  if (attributionQuality === 'strong' || insight.attributionMode === 'revenue_attributed') return true;
  return !hasWeakRevenueAttributionForInsight(insight) && ((metricCurrent(insight, 'revenue') || 0) > 0 || (metricCurrent(insight, 'roas') || 0) > 0);
}

function metricCurrent(insight: BriefInsight | null, metricName: BriefMetricName) {
  return insight?.metrics?.[metricName]?.current ?? null;
}

function metricDelta(insight: BriefInsight | null, metricName: BriefMetricName) {
  return insight?.metrics?.[metricName]?.deltaPercentage ?? null;
}

function derivedInsightMetric(insight: BriefInsight, metricName: 'ctr' | 'cpc' | 'cpm') {
  const current = metricCurrent(insight, metricName);
  if (current !== null) return current;

  const spend = metricCurrent(insight, 'spend');
  const impressions = metricCurrent(insight, 'impressions');
  const clicks = metricCurrent(insight, 'clicks');

  if (metricName === 'ctr') return impressions && clicks !== null ? (clicks / impressions) * 100 : null;
  if (metricName === 'cpc') return clicks && spend !== null ? spend / clicks : null;
  return impressions && spend !== null ? (spend / impressions) * 1000 : null;
}

function buildReportRowTableCells(
  row: CampaignReportRow,
  insight: BriefInsight | null,
  includeRevenue: boolean,
  reportCurrency?: string | null,
): StoredDeliveryDecisionTableCell[] {
  const currency = reportCurrency
    || (row.rawPayload && typeof row.rawPayload === 'object' && typeof row.rawPayload.currency === 'string' ? row.rawPayload.currency : null)
    || insight?.currency
    || 'EUR';

  return [
    { value: row.campaignName || row.campaignId },
    { value: resolveTableStatus(row, insight) },
    buildTableCell(formatMoneyMajor(row.spend, currency), 'spend', row.deltas.spend),
    ...(includeRevenue ? [isRevenueAttributionReliable(insight) && row.revenue !== null
      ? buildTableCell(formatMoneyMajor(row.revenue, currency), 'revenue', row.deltas.revenue)
      : { value: '-' }] : []),
    buildTableCell(formatCount(row.impressions), 'impressions', row.deltas.impressions),
    buildTableCell(formatCount(row.clicks), 'clicks', row.deltas.clicks),
    buildTableCell(formatPercentValue(row.ctr), 'ctr', row.deltas.ctr),
    buildTableCell(formatMoneyRate(row.cpc, currency), 'cpc', row.deltas.cpc),
    buildTableCell(formatMoneyRate(row.cpm, currency), 'cpm', row.deltas.cpm),
  ];
}

function buildInsightTableCells(insight: BriefInsight, includeRevenue: boolean): StoredDeliveryDecisionTableCell[] {
  const currency = insight.currency || 'EUR';
  const spend = metricCurrent(insight, 'spend');
  const revenue = metricCurrent(insight, 'revenue');
  const impressions = metricCurrent(insight, 'impressions');
  const clicks = metricCurrent(insight, 'clicks');
  const ctr = derivedInsightMetric(insight, 'ctr');
  const cpc = derivedInsightMetric(insight, 'cpc');
  const cpm = derivedInsightMetric(insight, 'cpm');

  return [
    { value: insight.entityName || insight.entityId || 'Unnamed item' },
    { value: resolveTableStatus(null, insight) },
    spend !== null ? buildTableCell(formatMoneyMajor(spend, currency), 'spend', metricDelta(insight, 'spend')) : { value: '-' },
    ...(includeRevenue ? [isRevenueAttributionReliable(insight) && revenue !== null
      ? buildTableCell(formatMoneyMajor(revenue, currency), 'revenue', metricDelta(insight, 'revenue'))
      : { value: '-' }] : []),
    impressions !== null ? buildTableCell(formatCount(impressions), 'impressions', metricDelta(insight, 'impressions')) : { value: '-' },
    clicks !== null ? buildTableCell(formatCount(clicks), 'clicks', metricDelta(insight, 'clicks')) : { value: '-' },
    ctr !== null ? buildTableCell(formatPercentValue(ctr), 'ctr', metricDelta(insight, 'ctr')) : { value: '-' },
    cpc !== null ? buildTableCell(formatMoneyRate(cpc, currency), 'cpc', metricDelta(insight, 'cpc')) : { value: '-' },
    cpm !== null ? buildTableCell(formatMoneyRate(cpm, currency), 'cpm', metricDelta(insight, 'cpm')) : { value: '-' },
  ];
}

function buildPerformanceTable(delivery: InsightDeliverySource): StoredDeliveryDecisionTable | null {
  const entityInsights = uniqueInsights(delivery.insights.filter((insight) => !isAccountLevelInsight(insight)), Number.POSITIVE_INFINITY);
  const reportRows = (delivery.reportRows || []).filter(reportRowHasActivity);
  const usesReportRows = delivery.reportRows !== undefined;
  const includeRevenue = (!usesReportRows && entityInsights.some((insight) => isRevenueAttributionReliable(insight) && metricCurrent(insight, 'revenue') !== null))
    || reportRows.some((row) => row.revenue !== null && isRevenueAttributionReliable(findInsightForReportRow(row, entityInsights)));
  const headers = [
    'Campaign/ad set',
    'Status',
    'Spend',
    ...(includeRevenue ? ['Attributed revenue'] : []),
    'Impr.',
    'Clicks',
    'CTR',
    'CPC',
    'CPM',
  ];
  const rows: StoredDeliveryDecisionTableCell[][] = [];

  [...reportRows].sort((left, right) => right.spend - left.spend).forEach((row) => {
    const insight = findInsightForReportRow(row, entityInsights);
    rows.push(buildReportRowTableCells(row, insight, includeRevenue, delivery.currency));
  });

  (usesReportRows ? [] : entityInsights)
    .sort((left, right) => (metricCurrent(right, 'spend') || 0) - (metricCurrent(left, 'spend') || 0))
    .forEach((insight) => rows.push(buildInsightTableCells(insight, includeRevenue)));

  return rows.length > 0 ? { headers, rows } : null;
}

function hasPaymentActivity(summary: Pick<BriefPaymentBreakdownRow, 'grossReceived' | 'refunds' | 'netReceived' | 'paymentCount' | 'refundCount'>) {
  return summary.grossReceived !== 0
    || summary.refunds !== 0
    || summary.netReceived !== 0
    || summary.paymentCount > 0
    || summary.refundCount > 0;
}

function buildPaymentTableCells(row: Pick<BriefPaymentBreakdownRow, 'label' | 'grossReceived' | 'refunds' | 'netReceived' | 'paymentCount'>, currency: string): StoredDeliveryDecisionTableCell[] {
  return [
    { value: row.label },
    { value: formatMoneyMajor(row.netReceived, currency) },
    { value: formatCount(row.paymentCount) },
    { value: formatMoneyMajor(row.grossReceived, currency) },
    { value: formatMoneyMajor(row.refunds, currency) },
  ];
}

function buildPaymentsTable(delivery: InsightDeliverySource): StoredDeliveryDecisionTable | null {
  const report = delivery.paymentsReport;
  if (!report?.summary) return null;

  const currency = report.currency || delivery.currency || 'EUR';
  const providerRows = report.providerBreakdown || [];
  const sourceRows = report.sourceBreakdown || [];
  const breakdownRows = (providerRows.length > 0 ? providerRows : sourceRows)
    .filter(hasPaymentActivity)
    .sort((left, right) => right.netReceived - left.netReceived || right.grossReceived - left.grossReceived || left.label.localeCompare(right.label));
  const rows = breakdownRows.length > 0
    ? breakdownRows.map((row) => buildPaymentTableCells(row, currency))
    : [buildPaymentTableCells({ label: 'All sources', ...report.summary }, currency)];

  return {
    headers: ['Source', 'Net received', 'Payments', 'Gross', 'Refunds'],
    rows,
  };
}

function hasAudienceRowActivity(row: BriefAudienceRow) {
  return row.follows !== 0 || row.unfollows !== 0 || row.net !== 0 || row.total !== null;
}

function formatAudienceSourceLabel(row: BriefAudienceRow) {
  const provider = row.provider.trim();
  const name = row.name.trim();
  if (!provider) return name || 'Audience source';
  if (!name || name.toLowerCase() === provider.toLowerCase()) return provider;
  return `${provider}: ${name}`;
}

function buildAudienceTable(delivery: InsightDeliverySource): StoredDeliveryDecisionTable | null {
  const audienceRows = (delivery.audienceRows || [])
    .filter(hasAudienceRowActivity)
    .sort((left, right) => right.follows - left.follows || right.unfollows - left.unfollows || formatAudienceSourceLabel(left).localeCompare(formatAudienceSourceLabel(right)));

  if (audienceRows.length === 0) return null;

  const totalNewFollowers = audienceRows.reduce((sum, row) => sum + row.follows, 0);
  const totalUnfollowers = audienceRows.reduce((sum, row) => sum + row.unfollows, 0);

  return {
    headers: ['Audience', 'New followers', 'Unfollowers'],
    rows: [
      [
        { value: 'All sources' },
        { value: formatCount(totalNewFollowers) },
        { value: formatCount(totalUnfollowers) },
      ],
      ...audienceRows.map((row) => [
        { value: formatAudienceSourceLabel(row) },
        { value: formatCount(row.follows) },
        { value: formatCount(row.unfollows) },
      ]),
    ],
  };
}

function formatSignedCount(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return value > 0 ? `+${formatCount(value)}` : formatCount(value);
}

function formatNullableCount(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return formatCount(value);
}

function formatAudienceChannelLabel(row: BriefAudienceChannelRow) {
  const provider = row.providerLabel.trim();
  const name = row.sourceName.trim();
  if (!provider) return name || 'Audience channel';
  if (!name || name.toLowerCase() === provider.toLowerCase()) return provider;
  return `${provider}: ${name}`;
}

function getAudienceChannelFollowers(metrics: AudienceChannelDeliveryMetrics | null | undefined) {
  return metrics?.followerCount ?? metrics?.audienceSize ?? null;
}

function buildAudienceChannelDelta(current: number | null | undefined, previous: number | null | undefined) {
  if (typeof current !== 'number' || typeof previous !== 'number' || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return null;
  }

  if (previous === 0) {
    return current === 0 ? 0 : null;
  }

  return ((current - previous) / Math.abs(previous)) * 100;
}

function buildAudienceChannelMetricCell(
  current: number | null | undefined,
  previous: number | null | undefined,
  formatValue: (value: number | null | undefined) => string = formatNullableCount,
): StoredDeliveryDecisionTableCell {
  const value = formatValue(current);
  const delta = buildAudienceChannelDelta(current, previous);

  if (delta === null) {
    return { value };
  }

  return {
    value,
    badge: formatSignedPercent(delta),
    tone: delta === 0 ? 'neutral' : delta > 0 ? 'positive' : 'negative',
  };
}

function hasAudienceChannelActivity(row: BriefAudienceChannelRow) {
  const metrics = row.metrics;
  return metrics.newAudience !== 0
    || metrics.audienceLoss !== 0
    || metrics.netAudienceChange !== 0
    || metrics.audienceSize !== null
    || metrics.postsPublished !== 0
    || metrics.repliesSent !== 0
    || metrics.repliesReceived !== 0
    || metrics.followerDelta !== 0
    || metrics.followerCount !== null
    || metrics.impressions !== 0
    || metrics.profileViews !== null
    || metrics.reach !== 0
    || metrics.engagements !== 0;
}

function audienceChannelActivityScore(row: BriefAudienceChannelRow) {
  const metrics = row.metrics;
  return metrics.newAudience
    + metrics.postsPublished
    + metrics.impressions
    + metrics.engagements
    + Math.abs(metrics.followerDelta)
    + Math.abs(metrics.netAudienceChange);
}

function buildAudienceChannelTableCells(row: BriefAudienceChannelRow, includeProfileViews: boolean): StoredDeliveryDecisionTableCell[] {
  const current = row.metrics;
  const previous = row.comparisonMetrics || null;

  const available = (metrics?: AudienceChannelDeliveryMetrics | null) => metrics?.movementStatus !== 'partial' && metrics?.movementStatus !== 'unavailable';
  const acquisition = buildAudienceChannelMetricCell(available(current) ? current.newAudience : null, available(previous) ? previous?.newAudience : null);
  if (current.movementStatus === 'inferred') acquisition.value += ' (estimated)';
  return [
    { value: formatAudienceChannelLabel(row) },
    acquisition,
    buildAudienceChannelMetricCell(available(current) ? current.netAudienceChange : null, available(previous) ? previous?.netAudienceChange : null, formatSignedCount),
    buildAudienceChannelMetricCell(getAudienceChannelFollowers(current), getAudienceChannelFollowers(previous)),
    buildAudienceChannelMetricCell(current.followerDelta, previous?.followerDelta, formatSignedCount),
    buildAudienceChannelMetricCell(current.postsPublished, previous?.postsPublished),
    buildAudienceChannelMetricCell(current.repliesSent, previous?.repliesSent),
    buildAudienceChannelMetricCell(current.repliesReceived, previous?.repliesReceived),
    buildAudienceChannelMetricCell(current.impressions, previous?.impressions),
    ...(includeProfileViews ? [buildAudienceChannelMetricCell(current.profileViews, previous?.profileViews)] : []),
    buildAudienceChannelMetricCell(current.reach, previous?.reach),
    buildAudienceChannelMetricCell(current.engagements, previous?.engagements),
  ];
}

function buildAudienceChannelsTable(delivery: InsightDeliverySource): StoredDeliveryDecisionTable | null {
  const audienceChannelRows = (delivery.audienceChannelRows || [])
    .filter(hasAudienceChannelActivity)
    .sort((left, right) => audienceChannelActivityScore(right) - audienceChannelActivityScore(left)
      || formatAudienceChannelLabel(left).localeCompare(formatAudienceChannelLabel(right)));

  if (audienceChannelRows.length === 0) return null;

  const includeProfileViews = audienceChannelRows.some((row) => row.metrics.profileViews !== null || row.comparisonMetrics?.profileViews !== null);

  return {
    headers: [
      'Audience channel',
      'New',
      'Net',
      'Followers',
      'Follower chg.',
      'Posts',
      'Replies sent',
      'Replies recv.',
      'Impr.',
      ...(includeProfileViews ? ['Profile views'] : []),
      'Reach',
      'Eng.',
    ],
    rows: audienceChannelRows.map((row) => buildAudienceChannelTableCells(row, includeProfileViews)),
  };
}

function resolveGroupDecision(delivery: InsightDeliverySource): BriefGroupDecision | null {
  return delivery.groupDecision || delivery.accountDecisionSummary?.groupDecisions?.[0] || null;
}

function isAttributionCaveat(value: string) {
  return /attribution|revenue conclusion|revenue attribution|audience efficiency|campaign-level revenue|payment/i.test(value);
}

function buildSharedCaveats(delivery: InsightDeliverySource) {
  const groupDecision = resolveGroupDecision(delivery);

  return unique([
    ...(delivery.sharedCaveats || []),
    ...(delivery.accountDecisionSummary?.sharedCaveats || []),
    ...(groupDecision?.sharedCaveats || []),
    ...delivery.insights.flatMap((insight) => insight.sharedCaveats || []),
  ], 4);
}

function buildPaymentCaveatLines(delivery: InsightDeliverySource) {
  // The "Data coverage" section already lists these.
  const caveats = buildSharedCaveats(delivery);
  const attributionCaveat = caveats.find(isAttributionCaveat);
  const nonAttributionCaveat = caveats.find((caveat) => (
    caveat !== attributionCaveat && !delivery.dataCaveats?.includes(caveat)
  ));

  return [
    attributionCaveat
      ? `Attribution caveat: ${sentence(attributionCaveat)}`
      : 'Attribution caveat: treat payments as first-party business truth, not automatic campaign-level proof.',
    nonAttributionCaveat ? `Shared caveat: ${sentence(nonAttributionCaveat)}` : null,
  ].filter((line): line is string => Boolean(line));
}

function buildPaymentsLines(delivery: InsightDeliverySource) {
  const caveatLines = buildPaymentCaveatLines(delivery);

  if (delivery.paymentsError) {
    return [
      `Payments unavailable: ${sentence(delivery.paymentsError)}`,
      ...caveatLines,
    ];
  }

  const report = delivery.paymentsReport;
  if (!report) {
    return [
      'Payments summary was not available for this brief.',
      ...caveatLines,
    ];
  }

  const summary = report.summary;
  if (!summary) return [report.insights.find((item) => item.type === 'payment_coverage')?.description ?? 'Payments unavailable for this period.', ...caveatLines];
  const paymentInsight = report.insights.find((insight) => insight.title.trim()) || null;

  return [
    delivery.dataCaveats ? 'Cash payments cover the whole workspace.' : null,
    hasPaymentActivity(summary) ? null : 'Payments: no payments or refunds recorded in this range.',
    paymentInsight ? `Payment signal: ${sentence(paymentInsight.title)} ${limitSentences(paymentInsight.description, 1)}` : null,
    ...caveatLines,
  ].filter((line): line is string => Boolean(line));
}

export function buildOperatorBriefDecisionPayload(
  periodLabel: string,
  delivery: InsightDeliverySource,
): StoredDeliveryDecisionPayload {
  const performanceTable = buildPerformanceTable(delivery);
  const audienceChannelsTable = buildAudienceChannelsTable(delivery);
  const audienceTable = buildAudienceTable(delivery);
  const paymentsTable = buildPaymentsTable(delivery);
  const performanceLines = performanceTable ? [] : ['No fresh campaign or ad-set rows are available for this brief yet.'];
  const resolvedAudienceTable = audienceChannelsTable || audienceTable;

  return {
    version: 1,
    header: `AdPulse operator brief / ${periodLabel}`,
    sections: [
      {
        heading: '',
        lines: performanceLines,
        ...(performanceTable ? { table: performanceTable } : {}),
      },
      {
        heading: audienceChannelsTable ? 'Audience channels' : 'Audience',
        lines: resolvedAudienceTable
          ? []
          : ['No audience follower rows are available for this range yet.'],
        ...(resolvedAudienceTable ? { table: resolvedAudienceTable } : {}),
      },
      {
        heading: 'Payments',
        lines: buildPaymentsLines(delivery),
        ...(paymentsTable ? { table: paymentsTable } : {}),
      },
      ...(delivery.dataCaveats?.length ? [{ heading: 'Data coverage', lines: delivery.dataCaveats }] : []),
    ],
  };
}
