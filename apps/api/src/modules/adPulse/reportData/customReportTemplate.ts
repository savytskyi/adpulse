import type { DailyInsight } from '../insights/types';
import type { PaymentsReportResponse } from '../payments/paymentTypes';
import type { AttributedRevenueReconciliation, CampaignReportRow, DateRange, ReportSummary } from '../types';
import { toUtcDate } from '../reportContract/reportRanges';

export const CUSTOM_REPORT_TEMPLATE_MAX_LENGTH = 16000;
export const CUSTOM_REPORT_OUTPUT_MAX_LENGTH = 30000;
export type ReportContentMode = 'standard' | 'custom';

export const DEFAULT_CUSTOM_REPORT_TEMPLATE = `AdPulse custom report - {period.label}

Summary:
Spend: {summary.spend}
Attributed revenue: {summary.revenue}
Attributed ROAS: {summary.roas}
Unassigned revenue: {summary.unassignedRevenue}
Conversions: {summary.conversions}

Top ads:
{for ad in topAds:}
- {ad.name}: {ad.spend} spent, {ad.revenue} attributed revenue, attributed ROAS {ad.roas}
{endfor}

Audience:
{for a in audience:}
- {a.name}: +{a.follows} / -{a.unfollows} (net {a.net})
{endfor}

Net cash received: {cash.net}
{for r in revenue:}
- {r.name}: {r.net} net from {r.payments} payments
{endfor}

Insights:
{for insight in insights:}
- {insight.title}: {insight.action}
{endfor}`;

type TemplateValue = unknown;
type TemplateRecord = Record<string, unknown>;
type CustomReportInsight = Partial<Omit<DailyInsight, 'type'>> & { type?: string };
type CustomReportPaymentsReport = Partial<PaymentsReportResponse>;
type CustomReportDeliverySource = {
  insights: CustomReportInsight[];
  paymentsError?: string | null;
  paymentsReport?: CustomReportPaymentsReport | null;
};

export type CustomReportAudienceRow = {
  follows: number;
  name: string;
  net: number;
  provider: string;
  total: number | null;
  unfollows: number;
};

type CustomReportTemplateDataInput = {
  audienceRows?: CustomReportAudienceRow[];
  currency?: string | null;
  deliverySource: CustomReportDeliverySource;
  periodLabel: string;
  range: DateRange;
  rows: CampaignReportRow[];
  attribution?: AttributedRevenueReconciliation;
  /** Null when the ad data is unavailable. Every ad figure is then n/a. */
  summary: ReportSummary | null;
};

const loopStartPattern = /^\s*\{for\s+([A-Za-z_]\w*)\s+in\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*):\}\s*$/;
const loopEndPattern = /^\s*\{endfor\}\s*$/;
const placeholderPattern = /\{([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\}/g;

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function formatMoney(amount: number | null | undefined, currency = 'EUR') {
  if (amount === null || amount === undefined) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-IE', {
    currency,
    ...(Number.isInteger(amount) ? { minimumFractionDigits: 0 } : {}),
    style: 'currency',
  }).format(amount);
}

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-IE', {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 1,
    minimumFractionDigits: 0,
  }).format(value);
}

function formatPercent(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  return `${round(value, 2)}%`;
}

/** Templates print raw values as they are. */
function roundRaw(value: number | null | undefined) {
  return value === null || value === undefined ? null : round(value);
}

function formatRatio(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  return `${round(value, 2)}x`;
}

function formatProviderLabel(provider: string | null | undefined) {
  return String(provider || 'Audience')
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function isRecord(value: unknown): value is TemplateRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function resolvePath(context: TemplateRecord, path: string): TemplateValue {
  const parts = path.split('.');
  let current: TemplateValue = context;

  for (const part of parts) {
    if (Array.isArray(current) && part === 'length') {
      current = current.length;
      continue;
    }

    if (!isRecord(current) || !(part in current)) {
      return undefined;
    }

    current = current[part];
  }

  return current;
}

function stringifyTemplateValue(value: TemplateValue): string {
  if (value === null || value === undefined) {
    return 'n/a';
  }

  if (typeof value === 'boolean') {
    return value ? 'yes' : 'no';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'n/a';
  }

  if (typeof value === 'string') {
    return value;
  }

  return JSON.stringify(value);
}

function renderTemplateLine(line: string, context: TemplateRecord) {
  return line.replace(placeholderPattern, (_, path: string) => stringifyTemplateValue(resolvePath(context, path)));
}

function parseLoopStart(line: string) {
  const match = line.match(loopStartPattern);
  return match ? { itemName: match[1]!, collectionPath: match[2]! } : null;
}

function findMatchingLoopEnd(lines: string[], startIndex: number) {
  let depth = 0;

  for (let index = startIndex + 1; index < lines.length; index += 1) {
    if (parseLoopStart(lines[index]!)) {
      depth += 1;
      continue;
    }

    if (!loopEndPattern.test(lines[index]!)) {
      continue;
    }

    if (depth === 0) {
      return index;
    }

    depth -= 1;
  }

  throw new Error('Missing {endfor} for a custom report loop');
}

function renderTemplateLines(lines: string[], context: TemplateRecord): string[] {
  const output: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const loop = parseLoopStart(line);

    if (loop) {
      const loopEnd = findMatchingLoopEnd(lines, index);
      const loopLines = lines.slice(index + 1, loopEnd);
      if (loopLines.some((loopLine) => parseLoopStart(loopLine))) {
        throw new Error('Nested custom report loops are not supported');
      }

      const collection = resolvePath(context, loop.collectionPath);
      const items = Array.isArray(collection) ? collection.slice(0, 100) : [];

      for (const item of items) {
        output.push(...renderTemplateLines(loopLines, {
          ...context,
          [loop.itemName]: isRecord(item) ? item : { value: item },
        }));
      }

      index = loopEnd;
      continue;
    }

    if (loopEndPattern.test(line)) {
      throw new Error('Unexpected {endfor} in custom report template');
    }

    output.push(renderTemplateLine(line, context));
  }

  return output;
}

export function renderCustomReportTemplate(template: string, data: TemplateRecord) {
  const normalizedTemplate = template.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rendered = renderTemplateLines(normalizedTemplate.split('\n'), data).join('\n').trim();

  if (rendered.length <= CUSTOM_REPORT_OUTPUT_MAX_LENGTH) {
    return rendered;
  }

  return `${rendered.slice(0, CUSTOM_REPORT_OUTPUT_MAX_LENGTH).trimEnd()}\n\n[Report truncated: custom report output exceeded ${CUSTOM_REPORT_OUTPUT_MAX_LENGTH} characters.]`;
}

function buildCampaignTemplateRow(row: CampaignReportRow, currency: string): TemplateRecord {
  return {
    account: row.accountName,
    clicks: formatCount(row.clicks),
    clicksRaw: row.clicks,
    conversions: formatCount(row.conversions),
    conversionsRaw: row.conversions,
    cpa: formatMoney(row.cpa, currency),
    cpaRaw: roundRaw(row.cpa),
    cpc: formatMoney(row.cpc, currency),
    cpcRaw: roundRaw(row.cpc),
    ctr: formatPercent(row.ctr),
    ctrRaw: roundRaw(row.ctr),
    follows: formatCount(row.instagramFollows),
    followsRaw: row.instagramFollows ?? 0,
    impressions: formatCount(row.impressions),
    impressionsRaw: row.impressions,
    name: row.campaignName,
    platform: row.platform,
    profileVisits: formatCount(row.instagramProfileVisits),
    profileVisitsRaw: row.instagramProfileVisits ?? 0,
    revenue: formatMoney(row.revenue, currency),
    revenueRaw: row.revenue,
    providerConversionValue: formatMoney(row.providerConversionValue, currency),
    roas: formatRatio(row.roas),
    roasRaw: roundRaw(row.roas),
    spend: formatMoney(row.spend, currency),
    spendRaw: row.spend,
    status: row.status,
  };
}

function buildAudienceTemplateRows(rows: CustomReportAudienceRow[] | undefined, summary: Partial<Pick<ReportSummary, 'newAudience' | 'instagramFollows' | 'audienceLoss'>>): TemplateRecord[] {
  if (rows && rows.length > 0) {
    return [...rows]
      .sort((left, right) => right.follows - left.follows || right.unfollows - left.unfollows || `${left.provider}:${left.name}`.localeCompare(`${right.provider}:${right.name}`))
      .map((row) => ({
        follows: formatCount(row.follows),
        followsRaw: row.follows,
        name: row.name,
        net: formatCount(row.net),
        netRaw: row.net,
        provider: row.provider,
        total: formatCount(row.total),
        totalRaw: row.total ?? 0,
        unfollows: formatCount(row.unfollows),
        unfollowsRaw: row.unfollows,
      }));
  }

  const fallbackFollows = summary.newAudience ?? summary.instagramFollows ?? 0;
  const fallbackUnfollows = summary.audienceLoss ?? 0;
  if (!fallbackFollows && !fallbackUnfollows) {
    return [];
  }

  return [{
    follows: formatCount(fallbackFollows),
    followsRaw: fallbackFollows,
    name: 'All audience',
    net: formatCount(fallbackFollows - fallbackUnfollows),
    netRaw: fallbackFollows - fallbackUnfollows,
    provider: 'All sources',
    total: 'n/a',
    totalRaw: 0,
    unfollows: formatCount(fallbackUnfollows),
    unfollowsRaw: fallbackUnfollows,
  }];
}

function buildRevenueTemplateRows(paymentsReport: CustomReportPaymentsReport | null | undefined, currency: string): TemplateRecord[] {
  if (paymentsReport?.providerBreakdown?.length) {
    return paymentsReport.providerBreakdown.map((row) => ({
      gross: formatMoney(row.grossReceived, paymentsReport.currency || currency),
      grossRaw: row.grossReceived,
      name: row.label,
      net: formatMoney(row.netReceived, paymentsReport.currency || currency),
      netRaw: row.netReceived,
      payments: formatCount(row.paymentCount),
      paymentsRaw: row.paymentCount,
      refunds: formatMoney(row.refunds, paymentsReport.currency || currency),
      refundsRaw: row.refunds,
      sourceType: row.sourceType || 'provider',
    }));
  }

  return [];
}

/** Cash received across the workspace. Every value is n/a when the payments report is unavailable. */
function buildCashTemplateValues(
  paymentsReport: CustomReportPaymentsReport | null | undefined,
  spend: number | null | undefined,
  currency: string,
  attribution: AttributedRevenueReconciliation | undefined,
): TemplateRecord {
  const cash = paymentsReport?.summary;
  const cashCurrency = paymentsReport?.currency || currency;
  // Unassigned revenue is unknown when the report covers part of the ad accounts. Cash still covers all of them.
  const isSpendNarrowed = attribution?.status === 'available' && attribution.unassigned === null;
  const cashCoverage = paymentsReport?.provenance;
  const isCashIncomplete = (cashCoverage?.completeness === 'partial' || cashCoverage?.completeness === 'unavailable') || Boolean(cashCoverage?.paymentProviders?.length);
  const ratio = cash && spend && spend > 0 && cashCurrency === currency && !isSpendNarrowed && !isCashIncomplete
    ? cash.netReceived / spend
    : null;

  return {
    availability: paymentsReport?.availability?.state ?? 'unavailable',
    gross: formatMoney(cash?.grossReceived, cashCurrency),
    grossRaw: cash?.exact?.grossReceived ?? cash?.grossReceived ?? null,
    net: formatMoney(cash?.netReceived, cashCurrency),
    netRaw: cash?.exact?.netReceived ?? cash?.netReceived ?? null,
    refunds: formatMoney(cash?.refunds, cashCurrency),
    refundsRaw: cash?.exact?.refunds ?? cash?.refunds ?? null,
    toSpend: formatRatio(ratio),
    toSpendRaw: ratio === null ? null : round(ratio),
  };
}

function buildInsightTemplateRows(deliverySource: CustomReportDeliverySource): TemplateRecord[] {
  return (deliverySource.insights || []).slice(0, 10).map((insight) => ({
    action: insight.action || insight.why || insight.context || 'Review in Insights',
    entity: insight.entityName || insight.entityLabel || 'Account',
    platform: insight.platform || 'all',
    priority: insight.priorityGroup || insight.priority?.tier || insight.severity || 'info',
    title: insight.whatHappened || insight.action || insight.type || 'Insight',
    why: insight.why || insight.context || 'No extra context available',
  }));
}

export function buildCustomReportTemplateData(input: CustomReportTemplateDataInput): TemplateRecord {
  const summary: { [Key in keyof ReportSummary]?: ReportSummary[Key] | null } = input.summary || {};
  const currency = input.currency || input.deliverySource.paymentsReport?.currency || 'EUR';
  const rowsBySpend = [...input.rows].sort((left, right) => right.spend - left.spend || left.campaignName.localeCompare(right.campaignName));
  const ads = rowsBySpend.map((row) => buildCampaignTemplateRow(row, currency));
  const topAds = rowsBySpend.slice(0, 5).map((row) => buildCampaignTemplateRow(row, currency));
  const audience = buildAudienceTemplateRows(input.audienceRows, summary);
  const revenue = buildRevenueTemplateRows(input.deliverySource.paymentsReport, currency);
  const insights = buildInsightTemplateRows(input.deliverySource);

  return {
    ads,
    audience,
    cash: buildCashTemplateValues(input.deliverySource.paymentsReport, summary.spend, currency, input.attribution),
    currency,
    insights,
    period: {
      end: input.range.end,
      label: input.periodLabel,
      start: input.range.start,
    },
    revenue,
    summary: {
      audienceLeakRate: formatPercent(summary.audienceLeakRate),
      audienceLeakRateRaw: summary.audienceLeakRate ?? 0,
      audienceLost: formatCount(summary.audienceLoss),
      audienceLostRaw: summary.audienceLoss ?? 0,
      audienceNew: formatCount(summary.newAudience ?? summary.instagramFollows),
      audienceNewRaw: summary.newAudience ?? summary.instagramFollows ?? 0,
      clicks: formatCount(summary.clicks),
      clicksRaw: summary.clicks ?? null,
      conversions: formatCount(summary.conversions),
      conversionsRaw: summary.conversions ?? null,
      cpa: formatMoney(summary.cpa, currency),
      cpaRaw: roundRaw(summary.cpa),
      cpc: formatMoney(summary.cpc, currency),
      cpcRaw: roundRaw(summary.cpc),
      ctr: formatPercent(summary.ctr),
      ctrRaw: roundRaw(summary.ctr),
      follows: formatCount(summary.instagramFollows ?? summary.newAudience),
      followsRaw: summary.instagramFollows ?? summary.newAudience ?? 0,
      impressions: formatCount(summary.impressions),
      impressionsRaw: summary.impressions ?? null,
      profileVisits: formatCount(summary.instagramProfileVisits),
      profileVisitsRaw: summary.instagramProfileVisits ?? 0,
      revenue: formatMoney(summary.revenue, currency),
      revenueRaw: summary.revenue ?? null,
      unassignedRevenue: formatMoney(input.attribution?.unassigned, currency),
      unassignedRevenueRaw: input.attribution?.unassigned ?? null,
      providerConversionValue: formatMoney(summary.providerConversionValue, currency),
      roas: formatRatio(summary.roas),
      roasRaw: roundRaw(summary.roas),
      spend: formatMoney(summary.spend, currency),
      spendRaw: summary.spend ?? null,
    },
    topAds,
  };
}

export async function loadCustomReportAudienceRows(userId: string, workspaceId: string, range: DateRange): Promise<CustomReportAudienceRow[]> {
  const { default: prisma } = await import('../../../lib/database');
  const [socialRows, telegramRows] = await Promise.all([
    prisma.socialAudienceDailyMetric.findMany({
      orderBy: [{ provider: 'asc' }, { externalAccountId: 'asc' }, { date: 'asc' }],
      select: {
        audienceCountEndOfDay: true,
        date: true,
        externalAccountId: true,
        joins: true,
        leaves: true,
        netNewAudience: true,
        provider: true,
        socialAudienceConnection: { select: { externalAccountName: true } },
      },
      where: {
        date: { gte: toUtcDate(range.start), lte: toUtcDate(range.end, true) },
        userId,
        workspaceId,
      },
    }),
    prisma.telegramDailyAggregate.findMany({
      orderBy: [{ telegramChatConnectionId: 'asc' }, { date: 'asc' }],
      select: {
        chatConnection: { select: { telegramChatTitle: true } },
        date: true,
        metricKey: true,
        metricValue: true,
        telegramChatConnectionId: true,
      },
      where: {
        date: { gte: toUtcDate(range.start), lte: toUtcDate(range.end, true) },
        metricKey: { in: ['MEMBER_COUNT_TOTAL', 'MEMBER_COUNT_DELTA'] },
        userId,
        workspaceId,
      },
    }),
  ]);

  const byKey = new Map<string, CustomReportAudienceRow>();

  for (const row of socialRows) {
    const provider = formatProviderLabel(row.provider);
    const key = `social:${row.provider}:${row.externalAccountId}`;
    const current = byKey.get(key) || {
      follows: 0,
      name: row.socialAudienceConnection?.externalAccountName || row.externalAccountId || provider,
      net: 0,
      provider,
      total: null,
      unfollows: 0,
    };
    const net = Number(row.netNewAudience || 0);
    const follows = row.joins ?? Math.max(net, 0);
    const unfollows = row.leaves ?? Math.max(-net, 0);

    current.follows += Number(follows || 0);
    current.unfollows += Number(unfollows || 0);
    current.net += net || (Number(follows || 0) - Number(unfollows || 0));
    current.total = row.audienceCountEndOfDay ?? current.total;
    byKey.set(key, current);
  }

  for (const row of telegramRows) {
    const id = row.telegramChatConnectionId || 'all';
    const key = `telegram:${id}`;
    const current = byKey.get(key) || {
      follows: 0,
      name: row.chatConnection?.telegramChatTitle || 'Telegram audience',
      net: 0,
      provider: 'Telegram',
      total: null,
      unfollows: 0,
    };
    const value = Number(row.metricValue || 0);

    if (row.metricKey === 'MEMBER_COUNT_TOTAL') {
      current.total = value;
    } else {
      current.follows += Math.max(value, 0);
      current.unfollows += Math.max(-value, 0);
      current.net += value;
    }

    byKey.set(key, current);
  }

  return Array.from(byKey.values())
    .filter((row) => row.follows !== 0 || row.unfollows !== 0 || row.net !== 0 || row.total !== null)
    .sort((left, right) => right.follows - left.follows || right.unfollows - left.unfollows || `${left.provider}:${left.name}`.localeCompare(`${right.provider}:${right.name}`));
}

export function normalizeCustomReportTemplate(value: unknown) {
  return typeof value === 'string' ? value : DEFAULT_CUSTOM_REPORT_TEMPLATE;
}

export function validateCustomReportTemplate(template: string) {
  if (template.length > CUSTOM_REPORT_TEMPLATE_MAX_LENGTH) {
    throw new Error(`Custom report template must be ${CUSTOM_REPORT_TEMPLATE_MAX_LENGTH} characters or fewer`);
  }

  renderCustomReportTemplate(template, buildCustomReportTemplateData({
    audienceRows: [{ follows: 42, name: 'Instagram', net: 39, provider: 'Instagram', total: 12400, unfollows: 3 }],
    currency: 'USD',
    deliverySource: {
      insights: [{ action: 'Shift 15% of spend to the best ROAS campaign.', platform: 'meta', type: 'opportunity', whatHappened: 'Prospecting has the strongest return.' }],
      paymentsError: null,
      paymentsReport: {
        comparison: null,
        currency: 'USD',
        endDate: '2026-05-27',
        insights: [],
        points: [],
        providerBreakdown: [{ grossReceived: 1320, label: 'Stripe', netReceived: 1270, paymentCount: 18, refundCount: 1, refunds: 50, sourceType: 'provider', uniquePayerCount: 16 }],
        sourceBreakdown: [],
        sourceContributionPoints: [],
        startDate: '2026-05-27',
        summary: { grossReceived: 1320, netReceived: 1270, paymentCount: 18, refundCount: 1, refunds: 50, uniquePayerCount: 16 },
      },
    },
    periodLabel: 'Yesterday',
    range: { start: '2026-05-27', end: '2026-05-27' },
    rows: [{
      accountId: 'acct-1',
      accountName: 'Growth Account',
      campaignId: 'cmp-1',
      campaignName: 'Prospecting',
      clicks: 420,
      conversions: 27,
      costPerInstagramFollow: null,
      cpa: 18.52,
      cpc: 1.19,
      cpm: 12,
      ctr: 1.8,
      deltas: {},
      impressions: 23000,
      instagramFollows: 42,
      platform: 'meta',
      revenue: 1800,
      roas: 3.6,
      spend: 500,
      status: 'ACTIVE',
    }],
    summary: {
      clicks: 420,
      conversions: 27,
      conversionRate: null,
      costPerInstagramFollow: null,
      cpa: 18.52,
      cpc: 1.19,
      cpm: 12,
      ctr: 1.8,
      impressions: 23000,
      instagramFollows: 42,
      revenue: 1800,
      roas: 3.6,
      spend: 500,
    },
  }));
}
