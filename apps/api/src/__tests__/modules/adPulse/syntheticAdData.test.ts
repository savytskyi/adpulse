import { getAdsProvider } from '../../../modules/adPulse/providers';
import { buildSyntheticCampaignRow, isSyntheticCampaignActive, splitSyntheticCampaignDay } from '../../../modules/adPulse/syntheticData/syntheticAdData';

const day = buildSyntheticCampaignRow({
  platform: 'meta', accountId: 'account-1', accountName: 'Account', campaignId: 'campaign-1', campaignName: 'Campaign', status: 'ACTIVE',
  spendBase: 90.37, impressionBase: 21_003, clickBase: 407, conversionBase: 9, instagramFollowsBase: null, instagramProfileVisitsBase: 31, revenueMultiplier: 12,
} as Parameters<typeof buildSyntheticCampaignRow>[0], '2026-12-11');

describe('splitSyntheticCampaignDay', () => {
  const hours = splitSyntheticCampaignDay(day);

  it('spreads the day over all of its hours', () => {
    expect(hours.map(({ hour }) => hour)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    expect(Math.max(...hours.map(({ row }) => row.spend))).toBeLessThan(day.spend / 5);
  });

  it.each(['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'instagramProfileVisits'] as const)('keeps the daily total of %s', (field) => {
    expect(hours.reduce((sum, { row }) => sum + (row[field] ?? 0), 0)).toBeCloseTo(day[field] ?? 0, 6);
  });

  it('leaves an unknown figure unknown', () => {
    expect(hours.every(({ row }) => row.instagramFollows === null)).toBe(true);
  });
});

describe('dates and budget of a seeded campaign', () => {
  it('runs without dates and stops outside of them', () => {
    expect(isSyntheticCampaignActive({}, '2026-12-11')).toBe(true);
    const dates = { startDate: '2026-12-10', endDate: '2026-12-11' };
    expect(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'].map((date) => isSyntheticCampaignActive(dates, date))).toEqual([false, true, true, false]);
  });

  it('reports only the days of the campaign, with its goal and budget', async () => {
    const template = { id: 'dated', name: 'Dated', spendBase: 50, impressionBase: 9000, clickBase: 200, conversionBase: 4, revenueMultiplier: 30 };
    const connection = { metadata: { source: 'mock_seed' } } as any;
    const account = {
      accountId: '1', accountName: 'Account', currency: 'USD', timezone: 'UTC',
      metadata: { seededMock: { campaigns: [{ ...template, startDate: '2026-12-10', endDate: '2026-12-11', objective: 'OUTCOME_SALES', dailyBudgetMinor: 6000 }] } },
    } as any;
    const read = (start: string, end: string) => getAdsProvider('meta').fetchCampaignInsights(connection, account, { start, end });
    expect(await read('2026-12-01', '2026-12-09')).toEqual([]);
    const [[first], [second], [week]] = await Promise.all([read('2026-12-10', '2026-12-10'), read('2026-12-11', '2026-12-11'), read('2026-12-08', '2026-12-14')]);
    expect(week).toMatchObject({ startDate: '2026-12-10', endDate: '2026-12-11', objective: 'OUTCOME_SALES', dailyBudgetMinor: 6000 });
    expect(week!.spend).toBeCloseTo(first!.spend + second!.spend, 2);
  });
});
