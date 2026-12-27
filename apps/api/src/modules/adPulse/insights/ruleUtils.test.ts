import { filterTopInsights } from './ruleUtils';
import type { DailyInsight } from './types';

function buildInsight(overrides: Partial<DailyInsight>): DailyInsight {
  return {
    id: 'insight-1',
    type: 'wasted_spend',
    severity: 'high',
    score: 80,
    confidence: 0.9,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Campaign 1',
    accountId: 'account-1',
    accountName: 'Meta Account',
    whatHappened: 'Something happened.',
    why: 'Because.',
    action: 'Do something.',
    ...overrides,
  };
}

describe('filterTopInsights', () => {
  it('deduplicates overlapping same-type insights even when the narrower insight comes first', () => {
    const narrowedFirst = buildInsight({
      id: 'campaign',
      score: 92,
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      accountId: 'account-1',
      platform: 'meta',
    });
    const broaderLater = buildInsight({
      id: 'account-total',
      score: 88,
      entityLevel: 'account',
      entityId: 'all',
      entityName: 'All accounts',
      accountId: null,
      accountName: 'All accounts',
      platform: null,
    });

    expect(filterTopInsights([narrowedFirst, broaderLater], 5)).toEqual([narrowedFirst]);
  });

  it('keeps overlapping insights when the types differ', () => {
    const wastedSpend = buildInsight({ id: 'wasted-spend', type: 'wasted_spend' });
    const performanceDrop = buildInsight({ id: 'performance-drop', type: 'performance_drop' });

    expect(filterTopInsights([wastedSpend, performanceDrop], 5)).toEqual([wastedSpend, performanceDrop]);
  });

  it('keeps one supporting leaf insight alongside a broader same-type issue', () => {
    const accountInsight = buildInsight({
      id: 'account',
      entityLevel: 'account',
      entityId: 'account-1',
      entityName: 'Meta Account',
      accountId: 'account-1',
      score: 95,
    });
    const campaignInsight = buildInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      accountId: 'account-1',
      score: 82,
    });
    const secondCampaignInsight = buildInsight({
      id: 'campaign-2',
      entityLevel: 'campaign',
      entityId: 'campaign-2',
      entityName: 'Campaign 2',
      accountId: 'account-1',
      score: 80,
    });

    expect(filterTopInsights([accountInsight, campaignInsight, secondCampaignInsight], 5)).toEqual([
      accountInsight,
      campaignInsight,
    ]);
  });

  it('drops duplicated campaign and ad set insights when the narrative is the same', () => {
    const campaignInsight = buildInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Bull Custom - Broad #2',
      whatHappened: 'You spent €23.43 for 114 clicks and 0 conversions from 3 Apr to 16 Apr.',
      why: 'Traffic is coming in, but this still looks too early to judge.',
      action: 'Let this run a bit longer and recheck in 1 to 2 days.',
      type: 'early_learning',
      isProvisional: true,
      severity: 'low',
      score: 84,
    });
    const adSetInsight = buildInsight({
      id: 'adset',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'adset-1',
      entityName: 'Northwind Trade Group',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Bull Custom - Broad #2',
      whatHappened: campaignInsight.whatHappened,
      why: campaignInsight.why,
      action: campaignInsight.action,
      type: 'early_learning',
      isProvisional: true,
      severity: 'low',
      score: 82,
    });

    expect(filterTopInsights([campaignInsight, adSetInsight], 5)).toEqual([campaignInsight]);
  });

  it('suppresses a lower-tier ad set insight when the campaign already has the stronger call', () => {
    const campaignInsight = buildInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      type: 'wasted_spend',
      score: 88,
    });
    const adSetInsight = buildInsight({
      id: 'adset',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'adset-1',
      entityName: 'Warm Audience',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Campaign 1',
      type: 'early_learning',
      isProvisional: true,
      score: 91,
    });

    expect(filterTopInsights([campaignInsight, adSetInsight], 5)).toEqual([campaignInsight]);
  });

  it('replaces a lower-tier ad set insight when a stronger campaign insight for the same campaign appears later', () => {
    const adSetInsight = buildInsight({
      id: 'adset',
      entityLevel: 'adset',
      entityLabel: 'ad group',
      entityId: 'adset-1',
      entityName: 'Warm Audience',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Campaign 1',
      type: 'early_learning',
      isProvisional: true,
      score: 92,
    });
    const campaignInsight = buildInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      type: 'wasted_spend',
      score: 84,
    });

    expect(filterTopInsights([adSetInsight, campaignInsight], 5)).toEqual([campaignInsight]);
  });

  it('keeps campaign and ad set insights when their narrative differs', () => {
    const campaignInsight = buildInsight({
      id: 'campaign',
      entityLevel: 'campaign',
      entityId: 'campaign-1',
      entityName: 'Campaign 1',
      whatHappened: 'Spend rose while conversions fell.',
      why: 'The broader campaign is losing efficiency.',
      action: 'Tighten the campaign budget.',
      type: 'performance_drop',
      score: 88,
    });
    const adSetInsight = buildInsight({
      id: 'adset',
      entityLevel: 'adset',
      entityId: 'adset-1',
      entityName: 'Ad Set 1',
      entityLabel: 'ad set',
      parentCampaignId: 'campaign-1',
      parentCampaignName: 'Campaign 1',
      whatHappened: 'One ad set is losing efficiency faster than the rest.',
      why: 'This audience is converting worse than the campaign average.',
      action: 'Trim this ad set first.',
      type: 'performance_drop',
      score: 86,
    });

    expect(filterTopInsights([campaignInsight, adSetInsight], 5)).toEqual([campaignInsight, adSetInsight]);
  });
});
