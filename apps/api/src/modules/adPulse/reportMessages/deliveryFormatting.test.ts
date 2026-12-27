import { buildStoredDeliveryDecisionPayload } from './deliveryFormatting';
import type { InsightDeliverySource } from './deliveryFormatting';

describe('delivery formatting trust explanations', () => {
  it('includes trust explanation lines for delivered recommendations', () => {
    const delivery: InsightDeliverySource = {
      summary: 'Pause weak spend first.',
      currency: 'EUR',
      insights: [{
        id: 'waste-1',
        type: 'wasted_spend',
        severity: 'critical',
        score: 94,
        confidence: 0.88,
        evidenceStrength: 'strong',
        decisionReadiness: 'actionable',
        actionability: 'act',
        priorityGroup: 'fix_now',
        platform: 'meta',
        entityLevel: 'campaign',
        entityLabel: 'campaign',
        entityId: 'campaign-1',
        entityName: 'Retargeting',
        accountId: 'account-1',
        currency: 'EUR',
        whatHappened: 'Spend rose while conversions fell to zero.',
        why: 'CPA rose while conversion volume disappeared.',
        action: 'Pause Retargeting.',
        metrics: {
          spend: { current: 180, baseline: 120, deltaPercentage: 50, comparison: 'previous_window' },
          clicks: { current: 90, baseline: 60, deltaPercentage: 50, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 5, deltaPercentage: -100, comparison: 'previous_window' },
        },
        trustExplanation: {
          why: 'CPA rose while conversion volume disappeared.',
          evidence: ['Spend rose while conversions fell to zero.'],
          missingEvidence: ['No major missing evidence was flagged by the available data checks.'],
          confidenceReason: 'High recommendation confidence because traffic and business-outcome evidence both support action.',
          expectedOutcome: 'Reducing exposure should limit inefficient spend if the visible pattern continues.',
          whatWouldChangeThis: 'If results recover or costs return to baseline in the next complete range, downgrade this to monitor.',
          caveats: [],
        },
      }],
    };

    const payload = buildStoredDeliveryDecisionPayload('10 Apr - 12 Apr', delivery);
    const topIssue = payload.sections.find((section) => section.heading === 'Top issue');

    expect(topIssue?.lines).toEqual(expect.arrayContaining([
      'Why: CPA rose while conversion volume disappeared.',
      'Confidence: High recommendation confidence because traffic and business-outcome evidence both support action.',
      'Missing evidence: No major missing evidence was flagged by the available data checks.',
      'Expected outcome: Reducing exposure should limit inefficient spend if the visible pattern continues.',
      'What would change this: If results recover or costs return to baseline in the next complete range, downgrade this to monitor.',
    ]));
  });
});
