import { buildSyntheticCampaignRow, splitSyntheticCampaignDay } from '../../../modules/adPulse/syntheticData/syntheticAdData';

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
