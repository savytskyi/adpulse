import { createTurns, runInTurns } from '../../../lib/eventLoopTurns';
import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import { shiftDateString } from './math';
import { analyzeInsights, analyzeInsightsInSteps } from './pipeline';
import { resolveLowerLevel, selectScopeRows } from './rowScope';
import type { DailyMetricRow, InsightEntityLevel } from './types';

const currentRange = { start: '2026-04-20', end: '2026-04-26' };

function buildRows(campaigns: number, days = 28): DailyMetricRow[] {
  return Array.from({ length: days }, (_, day) => Array.from({ length: campaigns * 2 }, (_unused, index): DailyMetricRow => {
    const campaign = Math.floor(index / 2);
    const spend = 20 + ((campaign * 7 + day * 3 + index) % 50);
    return {
      date: shiftDateString(currentRange.end, day + 1 - days),
      platform: campaign % 2 ? 'meta' : 'google', accountId: `account-${campaign % 3}`, accountName: `Account ${campaign % 3}`,
      currency: 'EUR', entityLevel: 'subcampaign', entityId: `ad-${index}`, entityName: `Ad ${index}`,
      entityType: campaign % 2 ? 'meta_ad' : 'google_ad_group', adSetId: `set-${campaign}`, adSetName: `Set ${campaign}`,
      // Two accounts use the same campaign ID.
      campaignId: `campaign-${campaign % Math.max(1, campaigns - 1)}`, campaignName: `Campaign ${campaign}`, status: 'ACTIVE',
      spend, impressions: spend * 100, clicks: spend * 2, conversions: campaign % 5 ? spend / 10 : 0, revenue: campaign % 5 ? spend * 3 : 0,
      frequency: null,
    };
  })).flat();
}

const inputFor = (rows: DailyMetricRow[]) => ({
  rows, currentRange, interpretation: resolveAccountInterpretation(), selectedAccountId: null, selectedPlatform: null,
  includeDebug: true, referenceDate: '2026-04-27',
});

/** The definition that the row index has to match. */
function scanScopeRows(rows: DailyMetricRow[], scope: Parameters<typeof selectScopeRows>[2]) {
  return rows.filter((row) => row.date >= currentRange.start && row.date <= currentRange.end
    && (!scope.platform || row.platform === scope.platform) && (!scope.accountId || row.accountId === scope.accountId)
    && (scope.entityLevel === 'account' || (scope.entityLevel === 'campaign' ? row.campaignId === scope.entityId : resolveLowerLevel(row).id === scope.entityId)));
}

describe('Insights calculation', () => {
  it('finds the same rows for every account, campaign and ad set as a full scan', () => {
    const rows = buildRows(9);
    const ids: Array<[InsightEntityLevel, string[]]> = [
      ['account', ['account-0', 'unknown']],
      ['campaign', [...new Set(rows.map((row) => row.campaignId)), 'unknown']],
      ['adset', [...new Set(rows.flatMap((row) => resolveLowerLevel(row).id || [])), 'unknown']],
    ];
    for (const [entityLevel, entityIds] of ids) for (const entityId of entityIds) {
      for (const platform of [null, 'google', 'meta'] as const) for (const accountId of [null, 'account-0', 'account-1']) {
        const scope = { entityLevel, entityId, platform, accountId };
        expect(selectScopeRows(rows, currentRange, scope)).toEqual(scanScopeRows(rows, scope));
      }
    }
  });

  it('gives the same answer with and without pauses', async () => {
    const input = inputFor(buildRows(12));
    const expected = analyzeInsights(input);
    expect(expected.insights.length).toBeGreaterThan(0);
    expect(await runInTurns(analyzeInsightsInSteps(input), createTurns(0))).toEqual(expected);
  });

  it('lets other work run during a large calculation', async () => {
    let otherTurns = 0;
    let running = true;
    const other = () => { otherTurns += 1; if (running) setImmediate(other); };
    setImmediate(other);
    await runInTurns(analyzeInsightsInSteps(inputFor(buildRows(150))), createTurns(0));
    running = false;
    expect(otherTurns).toBeGreaterThanOrEqual(8);
  });

  it('needs work in proportion to the history', () => {
    // Row reads are counted because time depends on the machine. Repeated scans made this grow with rows times entities.
    const countReads = (campaigns: number) => {
      let reads = 0;
      const rows = buildRows(campaigns).map((row) => new Proxy(row, { get: (target, key) => { reads += 1; return Reflect.get(target, key); } }));
      analyzeInsights(inputFor(rows));
      return reads / rows.length;
    };
    expect(countReads(80)).toBeLessThan(countReads(20) * 1.5);
  });
});
