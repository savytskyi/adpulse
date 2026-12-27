import { describe, expect, it } from 'vitest';
import * as api from '../../../api/src/modules/adPulse/adMetrics/accountInterpretation';
import * as web from './accountInterpretation';
import type { AccountGoalObservationOptions } from './accountInterpretation';

const scopedCampaign = { platform: 'meta', accountId: 'account-1', campaignId: 'campaign-1' };
const fixtures: Array<[string, AccountGoalObservationOptions]> = [
  ['direct response backed by historical campaign revenue', {
    currentRange: { start: '2026-04-02', end: '2026-04-02' },
    rows: [
      { ...scopedCampaign, date: '2026-04-01', revenue: 25.125, conversions: 1 },
      { ...scopedCampaign, date: '2026-04-02', objective: 'PURCHASE', spend: 10 },
      { ...scopedCampaign, date: '2026-04-02', objective: 'PURCHASE', spend: 20 },
    ],
  }],
  ['audience activity with weak attribution', {
    hasPaymentRecords: true,
    rows: [
      { ...scopedCampaign, objective: 'PROFILE_VISITS', spend: 80, instagramProfileVisits: 15 },
      { ...scopedCampaign, campaignId: 'purchase', campaignName: 'Purchase retargeting', spend: 20, revenue: 12 },
    ],
  }],
  ['community traffic and zero-spend delivery', {
    rows: [
      { ...scopedCampaign, campaignName: 'Telegram community', clicks: 120 },
      { ...scopedCampaign, campaignId: 'empty', objective: 'PURCHASE', spend: 0 },
    ],
  }],
  ['mixed outcomes', {
    conversionOutcomeMode: 'mixed',
    hasPrimaryBusinessOutcomes: true,
    rows: [
      { ...scopedCampaign, campaignName: 'Purchase', spend: 40, conversions: 2, revenue: 20 },
      { ...scopedCampaign, campaignId: 'traffic', objective: 'LINK_CLICKS', spend: 60 },
    ],
  }],
  ['empty observation', { rows: [] }],
];

describe('account interpretation across report runtimes', () => {
  it.each(fixtures)('uses the same interpretation for %s', (_name, observation) => {
    const config = { funnelType: 'directResponse', primaryKpi: 'signup' } as const;
    const server = api.resolveObservedAccountInterpretation(config, observation);
    const browser = web.resolveObservedAccountInterpretation(config, observation);
    expect(browser).toEqual(server);
    expect(web.resolveObservedAccountInterpretation(api.toAccountInterpretationSummary(server))).toEqual(browser);
    expect(web.supportsBreakEvenFraming(browser, { revenue: 0 })).toBe(api.supportsBreakEvenFraming(server, { revenue: 0 }));
  });

  it('lets the browser choose whether names count as observed evidence', () => {
    const rows = [{ ...scopedCampaign, campaignName: 'Instagram TOF' }];
    expect(web.hasObservedAccountGoalEvidence(rows)).toBe(true);
    expect(web.hasObservedAccountGoalEvidence(rows, { allowNameSignals: false })).toBe(false);
    expect(web.hasObservedAccountGoalEvidence([{ ...rows[0], instagramFollows: 0 }], { allowNameSignals: false })).toBe(true);
  });
});
