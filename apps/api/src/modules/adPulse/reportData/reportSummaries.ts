import { currencyDecimalPlaces } from '../money/paymentMoney';
import {
  AdPlatformSlug,
  CampaignIssue,
  CampaignReportRow,
  ReportSummary,
} from '../types';
import {
  accumulateMetricValues,
  createMetricAccumulator,
  finalizeMoneyMetrics,
} from '../adMetrics/reportRowCurrency';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { percentChange } from '../money/percentChange';
import { getPlatformDisplayName } from '../adMetrics/platformCatalog';

export function formatMoney(amount: number | null, currency = 'EUR', withDecimals = false): string {
  if (amount === null) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    minimumFractionDigits: withDecimals ? currencyDecimalPlaces(currency) : 0,
    maximumFractionDigits: withDecimals ? currencyDecimalPlaces(currency) : 0,
  }).format(amount);
}

export function formatNumber(value: number | null, precision = 2): string {
  if (value === null) {
    return 'n/a';
  }

  return value.toFixed(precision).replace(/\.00$/, '');
}

export function summarizeRows(rows: CampaignReportRow[]): ReportSummary {
  const totals = createMetricAccumulator();
  rows.forEach((row) => accumulateMetricValues(totals, row));

  return finalizeMoneyMetrics(totals);
}

export function shouldSuppressPercentDelta(metric: keyof ReportSummary, current: number | null, previous: number | null) {
  if (current === null || previous === null) {
    return false;
  }

  if (previous === 0) {
    return current !== 0;
  }

  if (metric === 'roas') {
    return previous <= 0.5 || Math.abs(current - previous) < 0.3;
  }

  if (metric === 'conversions') {
    return previous <= 2 || Math.abs(current - previous) < 2;
  }

  if (metric === 'instagramFollows') {
    return previous <= 2 || Math.abs(current - previous) < 2;
  }

  if (metric === 'instagramProfileVisits') {
    return previous <= 2 || Math.abs(current - previous) < 2;
  }

  return false;
}

export function percentDelta(current: number | null, previous: number | null, metric: keyof ReportSummary): number | undefined {
  if (current === null || previous === null) {
    return undefined;
  }

  if (shouldSuppressPercentDelta(metric, current, previous)) {
    return current === previous ? 0 : undefined;
  }

  return percentChange(current, previous) ?? undefined;
}

export function summarizeDeltaSet(current: ReportSummary, previous: ReportSummary) {
  return {
    spend: percentDelta(current.spend, previous.spend, 'spend'),
    revenue: percentDelta(current.revenue, previous.revenue, 'revenue'),
    roas: percentDelta(current.roas, previous.roas, 'roas'),
    conversions: percentDelta(current.conversions, previous.conversions, 'conversions'),
    cpa: percentDelta(current.cpa, previous.cpa, 'cpa'),
    instagramFollows: percentDelta(current.instagramFollows, previous.instagramFollows, 'instagramFollows'),
    costPerInstagramFollow: percentDelta(current.costPerInstagramFollow, previous.costPerInstagramFollow, 'costPerInstagramFollow'),
    instagramProfileVisits: percentDelta(current.instagramProfileVisits ?? null, previous.instagramProfileVisits ?? null, 'instagramProfileVisits'),
    costPerInstagramProfileVisit: percentDelta(
      current.costPerInstagramProfileVisit ?? null,
      previous.costPerInstagramProfileVisit ?? null,
      'costPerInstagramProfileVisit',
    ),
    cpc: percentDelta(current.cpc, previous.cpc, 'cpc'),
    cpm: percentDelta(current.cpm ?? null, previous.cpm ?? null, 'cpm'),
    ctr: percentDelta(current.ctr, previous.ctr, 'ctr'),
    impressions: percentDelta(current.impressions, previous.impressions, 'impressions'),
    clicks: percentDelta(current.clicks, previous.clicks, 'clicks'),
  };
}

export function buildUnsupportedConversionBreakdownNote(platforms: AdPlatformSlug[]) {
  if (platforms.length === 0) {
    return null;
  }

  const labels = platforms.map((platform) => getPlatformDisplayName(platform));
  return `Detailed conversion breakdown is unavailable for ${labels.join(', ')}.`;
}

export function identifyIssues(
  rows: CampaignReportRow[],
  preferredCurrency?: string | null,
  primaryResultLabel = 'conversions',
  primaryMetric: 'conversions' | 'instagramFollows' = 'conversions',
): CampaignIssue[] {
  if (rows.length === 0) {
    return [];
  }

  const issues: CampaignIssue[] = [];
  const currency = resolveMoneyCurrency(preferredCurrency);
  const sortedByRoas = rows
    .filter((row) => row.roas !== null)
    .sort((left, right) => (right.roas || 0) - (left.roas || 0));

  const best = sortedByRoas[0];
  const worst = sortedByRoas[sortedByRoas.length - 1];

  if (best?.roas !== null && best?.roas !== undefined) {
    issues.push({
      type: 'bestRoas',
      label: `${best.campaignName} leads ROAS at ${formatNumber(best.roas, 1)}`,
      campaignId: best.campaignId, accountId: best.accountId, platform: best.platform,
    });
  }

  if (worst && worst !== best && worst.roas !== null) {
    issues.push({
      type: 'worstRoas',
      label: `${worst.campaignName} trails ROAS at ${formatNumber(worst.roas, 1)}`,
      campaignId: worst.campaignId, accountId: worst.accountId, platform: worst.platform,
    });
  }

  const spendThreshold = rows.reduce((sum, row) => sum + row.spend, 0) / rows.length;
  rows
    .filter((row) => row.spend >= spendThreshold && (primaryMetric === 'instagramFollows' ? row.instagramFollows : row.conversions) === 0)
    .slice(0, 3)
    .forEach((row) => {
      issues.push({
          type: 'highSpendZeroConversions',
          label: `${row.campaignName} spent ${formatMoney(row.spend, currency)} -> 0 ${primaryResultLabel}`,
          campaignId: row.campaignId, accountId: row.accountId, platform: row.platform,
        });
      });

  return issues;
}
