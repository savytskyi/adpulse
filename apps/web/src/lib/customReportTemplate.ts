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

export const CUSTOM_REPORT_TEMPLATE_MAX_LENGTH = 16000;
export const CUSTOM_REPORT_OUTPUT_MAX_LENGTH = 30000;

export const CUSTOM_REPORT_TEMPLATE_EXAMPLES = [
  {
    title: 'Daily KPI Brief',
    description: 'Short daily update with totals, top ads, and the leading action.',
    template: `Daily report - {period.label}

Spend: {summary.spend}
Attributed revenue: {summary.revenue}
Attributed ROAS: {summary.roas}
Conversions: {summary.conversions}

Best campaigns:
{for ad in topAds:}
- {ad.name}: {ad.spend} spent, {ad.revenue} attributed revenue, attributed ROAS {ad.roas}
{endfor}

Action:
{for insight in insights:}
- {insight.title}: {insight.action}
{endfor}`,
  },
  {
    title: 'Audience Growth',
    description: 'Creator, community, and audience-first format.',
    template: `Audience report - {period.label}

Spend: {summary.spend}
New audience: {summary.audienceNew}
Audience lost: {summary.audienceLost}
Profile visits: {summary.profileVisits}

Sources:
{for a in audience:}
- {a.name}: +{a.follows} / -{a.unfollows}, net {a.net}
{endfor}

Campaigns:
{for ad in ads:}
- {ad.name}: {ad.follows} follows at {ad.spend}
{endfor}`,
  },
  {
    title: 'Revenue Snapshot',
    description: 'Payment and revenue-first format.',
    template: `Revenue report - {period.label}

Ad-attributed revenue: {summary.revenue}
Attributed ROAS: {summary.roas}
Unassigned revenue: {summary.unassignedRevenue}

Cash received: {cash.net} net, {cash.gross} gross, refunds {cash.refunds}
Cash to spend: {cash.toSpend}

Payments:
{for r in revenue:}
- {r.name}: {r.net} net, {r.gross} gross, refunds {r.refunds}, payments {r.payments}
{endfor}

Top spend:
{for ad in topAds:}
- {ad.name}: spend {ad.spend}, CPA {ad.cpa}, attributed revenue {ad.revenue}
{endfor}`,
  },
];

export const CUSTOM_REPORT_TEMPLATE_CODES = [
  '{period.label}',
  '{period.start}',
  '{period.end}',
  '{summary.spend}',
  '{summary.revenue}',
  '{summary.roas}',
  '{summary.unassignedRevenue}',
  '{summary.providerConversionValue}',
  '{cash.net}',
  '{cash.gross}',
  '{cash.refunds}',
  '{cash.toSpend}',
  '{summary.conversions}',
  '{summary.clicks}',
  '{summary.impressions}',
  '{summary.audienceNew}',
  '{summary.audienceLost}',
  '{summary.profileVisits}',
  '{for ad in ads:} ... {endfor}',
  '{for ad in topAds:} ... {endfor}',
  '{ad.name}',
  '{ad.spend}',
  '{ad.revenue}',
  '{ad.roas}',
  '{ad.conversions}',
  '{ad.cpa}',
  '{ad.follows}',
  '{for a in audience:} ... {endfor}',
  '{a.name}',
  '{a.follows}',
  '{a.unfollows}',
  '{a.net}',
  '{a.total}',
  '{for r in revenue:} ... {endfor}',
  '{r.name}',
  '{r.net}',
  '{r.gross}',
  '{r.refunds}',
  '{r.payments}',
  '{for insight in insights:} ... {endfor}',
  '{insight.title}',
  '{insight.action}',
  '{insight.priority}',
];

type TemplateScalar = string | number | boolean | null | undefined;
type TemplateValue = TemplateScalar | TemplateRecord | TemplateValue[];
interface TemplateRecord {
  [key: string]: TemplateValue;
}

const sampleCustomReportData: TemplateRecord = {
  ads: [
    { name: 'Prospecting', platform: 'meta', account: 'Growth Account', spend: '$500', spendRaw: 500, revenue: '$1,800', revenueRaw: 1800, roas: '3.6x', roasRaw: 3.6, conversions: '27', conversionsRaw: 27, cpa: '$18.52', clicks: '420', impressions: '23,000', ctr: '1.8%', follows: '42', profileVisits: '310' },
    { name: 'Retargeting', platform: 'google', account: 'Search Account', spend: '$220', spendRaw: 220, revenue: '$620', revenueRaw: 620, roas: '2.82x', roasRaw: 2.82, conversions: '11', conversionsRaw: 11, cpa: '$20', clicks: '180', impressions: '9,600', ctr: '1.88%', follows: '8', profileVisits: '74' },
  ],
  audience: [
    { name: 'Instagram', provider: 'Instagram', follows: '42', followsRaw: 42, unfollows: '3', unfollowsRaw: 3, net: '39', netRaw: 39, total: '12,400', totalRaw: 12400 },
    { name: 'Telegram community', provider: 'Telegram', follows: '18', followsRaw: 18, unfollows: '1', unfollowsRaw: 1, net: '17', netRaw: 17, total: '4,820', totalRaw: 4820 },
  ],
  cash: { gross: '$2,180', grossRaw: 2180, net: '$2,130', netRaw: 2130, refunds: '$50', refundsRaw: 50, toSpend: '2.96x', toSpendRaw: 2.96 },
  currency: 'USD',
  insights: [
    { title: 'Prospecting has the strongest return.', action: 'Shift 15% of spend toward Prospecting and re-check CPA tomorrow.', priority: 'high', platform: 'meta', entity: 'Prospecting' },
    { title: 'Retargeting is stable.', action: 'Keep budget steady unless ROAS drops below 2.5x.', priority: 'medium', platform: 'google', entity: 'Retargeting' },
  ],
  period: { label: 'Yesterday', start: '2026-05-27', end: '2026-05-27' },
  revenue: [
    { name: 'Stripe', gross: '$1,320', grossRaw: 1320, net: '$1,270', netRaw: 1270, refunds: '$50', refundsRaw: 50, payments: '18', paymentsRaw: 18, sourceType: 'provider' },
    { name: 'Shopify', gross: '$860', grossRaw: 860, net: '$860', netRaw: 860, refunds: '$0', refundsRaw: 0, payments: '9', paymentsRaw: 9, sourceType: 'provider' },
  ],
  summary: {
    audienceLost: '4',
    audienceLostRaw: 4,
    audienceNew: '60',
    audienceNewRaw: 60,
    clicks: '600',
    clicksRaw: 600,
    conversions: '38',
    conversionsRaw: 38,
    cpa: '$18.95',
    cpaRaw: 18.95,
    cpc: '$1.20',
    cpcRaw: 1.2,
    ctr: '1.84%',
    ctrRaw: 1.84,
    follows: '50',
    followsRaw: 50,
    impressions: '32,600',
    impressionsRaw: 32600,
    profileVisits: '384',
    profileVisitsRaw: 384,
    revenue: '$2,420',
    revenueRaw: 2420,
    unassignedRevenue: '$180',
    unassignedRevenueRaw: 180,
    providerConversionValue: '$2,510',
    roas: '3.36x',
    roasRaw: 3.36,
    spend: '$720',
    spendRaw: 720,
  },
  topAds: [
    { name: 'Prospecting', platform: 'meta', account: 'Growth Account', spend: '$500', spendRaw: 500, revenue: '$1,800', revenueRaw: 1800, roas: '3.6x', roasRaw: 3.6, conversions: '27', conversionsRaw: 27, cpa: '$18.52', clicks: '420', impressions: '23,000', ctr: '1.8%', follows: '42', profileVisits: '310' },
    { name: 'Retargeting', platform: 'google', account: 'Search Account', spend: '$220', spendRaw: 220, revenue: '$620', revenueRaw: 620, roas: '2.82x', roasRaw: 2.82, conversions: '11', conversionsRaw: 11, cpa: '$20', clicks: '180', impressions: '9,600', ctr: '1.88%', follows: '8', profileVisits: '74' },
  ],
};

const loopStartPattern = /^\s*\{for\s+([A-Za-z_]\w*)\s+in\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*):\}\s*$/;
const loopEndPattern = /^\s*\{endfor\}\s*$/;
const placeholderPattern = /\{([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\}/g;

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

function stringifyTemplateValue(value: TemplateValue) {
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

    output.push(line.replace(placeholderPattern, (_, path: string) => stringifyTemplateValue(resolvePath(context, path))));
  }

  return output;
}

export function renderCustomReportTemplate(template: string, data: TemplateRecord = sampleCustomReportData) {
  const normalizedTemplate = template.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rendered = renderTemplateLines(normalizedTemplate.split('\n'), data).join('\n').trim();

  if (rendered.length <= CUSTOM_REPORT_OUTPUT_MAX_LENGTH) {
    return rendered;
  }

  return `${rendered.slice(0, CUSTOM_REPORT_OUTPUT_MAX_LENGTH).trimEnd()}\n\n[Report truncated: custom report output exceeded ${CUSTOM_REPORT_OUTPUT_MAX_LENGTH} characters.]`;
}

export function renderCustomReportTemplatePreview(template: string) {
  try {
    return renderCustomReportTemplate(template || DEFAULT_CUSTOM_REPORT_TEMPLATE, sampleCustomReportData);
  } catch (error) {
    return `Template error: ${error instanceof Error ? error.message : 'Unable to render preview'}`;
  }
}
