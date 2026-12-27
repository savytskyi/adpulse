import { buildOperatorBriefDecisionPayload } from './operatorBriefFormatting';
import { renderStoredDeliveryDecisionTelegram, type InsightDeliverySource } from './deliveryFormatting';

function countOccurrences(value: string, needle: string) {
  return (value.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
}

function createBaseDelivery(overrides: Partial<InsightDeliverySource> = {}): InsightDeliverySource {
  return {
    summary: 'Prospecting is the provisional leader. Retargeting Waste is the clearest drag.',
    currency: 'EUR',
    accountDecisionSummary: {
      accountNarrative: 'Prospecting is the provisional leader. Retargeting Waste is the clearest drag.',
      primaryRecommendation: 'Pause Retargeting Waste first before moving budget.',
      primaryAction: 'pause',
      currentLeaderCampaignId: 'leader',
      noClearLeaderReason: null,
      nextDecisionCondition: 'After the pause, compare Prospecting against Challenger in 2 complete days.',
      recheckInDays: 2,
      sharedCaveats: [
        'Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.',
        'Only one full day of data is available.',
      ],
      supportingSignals: [],
      consolidationReadiness: 'ready_to_compare',
      campaignRoles: [
        {
          campaignId: 'leader',
          campaignName: 'Prospecting',
          comparableGroupKey: 'group-1',
          role: 'current_leader',
          comparativeState: 'provisional_leader',
          roleReason: 'Prospecting is the provisional leader.',
          supportingSignals: ['Cheapest profile visits.'],
          consolidationReadiness: 'ready_to_compare',
          isCurrentLeader: true,
          isConsolidationTarget: false,
        },
      ],
      groupDecisions: [
        {
          id: 'group-1',
          label: 'TOF audience test',
          comparableGroupKey: 'group-1',
          primaryDecisionMetric: 'profile-visit cost',
          attributionMode: 'audience_efficiency',
          proofLevel: 'directional',
          provisionalLeader: { campaignId: 'leader', campaignName: 'Prospecting' },
          confirmedLeader: null,
          emergingChallenger: { campaignId: 'challenger', campaignName: 'Challenger' },
          watchers: [{ campaignId: 'watcher', campaignName: 'Watcher' }],
          currentAction: ['hold_budget_flat'],
          actionSummary: 'Hold budgets flat while the challenger gets more data.',
          decisionRule: 'If Challenger still beats profile-visit cost, shift budget gradually.',
          sharedCaveats: [],
        },
      ],
    },
    sharedCaveats: [
      'Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.',
      'Only one full day of data is available.',
    ],
    groupDecision: {
      id: 'group-1',
      label: 'TOF audience test',
      comparableGroupKey: 'group-1',
      primaryDecisionMetric: 'profile-visit cost',
      attributionMode: 'audience_efficiency',
      proofLevel: 'directional',
      provisionalLeader: { campaignId: 'leader', campaignName: 'Prospecting' },
      confirmedLeader: null,
      emergingChallenger: { campaignId: 'challenger', campaignName: 'Challenger' },
      watchers: [{ campaignId: 'watcher', campaignName: 'Watcher' }],
      currentAction: ['hold_budget_flat'],
      actionSummary: 'Hold budgets flat while the challenger gets more data.',
      decisionRule: 'If Challenger still beats profile-visit cost, shift budget gradually.',
      sharedCaveats: [],
    },
    globalRecommendation: {
      summary: 'Pause Retargeting Waste first before moving budget.',
      steps: ['Pause Retargeting Waste.', 'Keep Prospecting live as the benchmark.'],
    },
    primaryRecommendation: {
      id: 'risk-1',
      title: 'Pause Retargeting Waste',
      shortReason: 'Spend is landing without purchases.',
      category: 'fix_now',
      urgencyScore: 93,
      estimatedImpactMinor: 12_400,
      confidence: 'high',
      action: 'pause',
      entityLevel: 'campaign',
      entityId: 'risk-campaign',
      explanation: 'This is the clearest drag.',
      whyNow: 'It is wasting spend now.',
      suggestedNextCheckHours: 48,
    },
    paymentsReport: {
      currency: 'EUR',
      summary: {
        grossReceived: 300,
        refunds: 25,
        netReceived: 275,
        paymentCount: 3,
        uniquePayerCount: 2,
        refundCount: 1,
      },
      insights: [{
        type: 'payment_drop',
        tone: 'warning',
        title: 'Payments slowed down',
        description: 'Net received fell versus the previous period.',
      }],
      comparison: null,
      providerBreakdown: [
        { label: 'Stripe', sourceType: 'provider', grossReceived: 220, refunds: 25, netReceived: 195, paymentCount: 2, uniquePayerCount: 2, refundCount: 1 },
        { label: 'WayForPay', sourceType: 'provider', grossReceived: 80, refunds: 0, netReceived: 80, paymentCount: 1, uniquePayerCount: 1, refundCount: 0 },
      ],
      sourceBreakdown: [],
    },
    audienceRows: [
      { follows: 11, name: 'Main Page', net: 10, provider: 'Facebook Pages', total: 8300, unfollows: 1 },
      { follows: 42, name: 'Creator IG', net: 39, provider: 'Instagram', total: 12400, unfollows: 3 },
    ],
    reportRows: [
      {
        platform: 'meta',
        accountId: 'account-1',
        accountName: 'Meta Main',
        campaignId: 'leader',
        campaignName: 'Prospecting',
        status: 'ACTIVE',
        spend: 110,
        impressions: 1200,
        clicks: 160,
        ctr: 13.33,
        cpc: 0.69,
        cpm: 91.67,
        conversions: 10,
        cpa: 11,
        instagramFollows: null,
        costPerInstagramFollow: null,
        revenue: null,
        roas: null,
        deltas: {
          spend: 22.2,
          impressions: 20,
          clicks: 23.1,
          ctr: 2.6,
          cpc: -14.5,
          cpm: 1.8,
        },
      },
      {
        platform: 'meta',
        accountId: 'account-1',
        accountName: 'Meta Main',
        campaignId: 'risk-campaign',
        campaignName: 'Retargeting Waste',
        status: 'ACTIVE',
        spend: 130,
        impressions: 1000,
        clicks: 100,
        ctr: 10,
        cpc: 1.3,
        cpm: 130,
        conversions: 0,
        cpa: null,
        instagramFollows: null,
        costPerInstagramFollow: null,
        revenue: null,
        roas: null,
        deltas: {
          spend: 8.3,
          impressions: 11.1,
          clicks: 11.1,
          ctr: 0,
          cpc: -2.5,
          cpm: -2.5,
        },
      },
    ],
    insights: [
      {
        id: 'risk-1',
        type: 'wasted_spend',
        severity: 'high',
        score: 93,
        confidence: 0.88,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        actionability: 'act',
        platform: 'meta',
        entityLevel: 'campaign',
        entityLabel: 'campaign',
        entityId: 'risk-campaign',
        entityName: 'Retargeting Waste',
        accountId: 'account-1',
        externalAccountId: 'account-1',
        currency: 'EUR',
        whatHappened: 'Retargeting Waste spent without purchases.',
        why: 'Clicks are not turning into revenue.',
        action: 'Pause Retargeting Waste.',
        metrics: {
          spend: { current: 130, baseline: 120, deltaPercentage: 8.3, comparison: 'previous_day' },
          impressions: { current: 1000, baseline: 900, deltaPercentage: 11.1, comparison: 'previous_day' },
          clicks: { current: 100, baseline: 90, deltaPercentage: 11.1, comparison: 'previous_day' },
          ctr: { current: 10, baseline: 10, deltaPercentage: 0, comparison: 'previous_day' },
          cpc: { current: 1.3, baseline: 1.33, deltaPercentage: -2.5, comparison: 'previous_day' },
          cpm: { current: 130, baseline: 133.33, deltaPercentage: -2.5, comparison: 'previous_day' },
        },
      },
      {
        id: 'leader-insight',
        type: 'scaling_opportunity',
        severity: 'medium',
        score: 78,
        confidence: 0.72,
        priorityGroup: 'opportunity',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        actionability: 'review',
        platform: 'meta',
        entityLevel: 'campaign',
        entityLabel: 'campaign',
        entityId: 'leader',
        entityName: 'Prospecting',
        accountId: 'account-1',
        externalAccountId: 'account-1',
        currency: 'EUR',
        whatHappened: 'Prospecting has the strongest profile-visit efficiency.',
        why: 'It leads the comparable group.',
        action: 'Keep Prospecting live as the benchmark.',
        metrics: {
          spend: { current: 110, baseline: 90, deltaPercentage: 22.2, comparison: 'previous_day' },
          impressions: { current: 1200, baseline: 1000, deltaPercentage: 20, comparison: 'previous_day' },
          clicks: { current: 160, baseline: 130, deltaPercentage: 23.1, comparison: 'previous_day' },
          ctr: { current: 13.33, baseline: 13, deltaPercentage: 2.6, comparison: 'previous_day' },
          cpc: { current: 0.69, baseline: 0.81, deltaPercentage: -14.5, comparison: 'previous_day' },
          cpm: { current: 91.67, baseline: 90, deltaPercentage: 1.8, comparison: 'previous_day' },
        },
      },
    ],
    ...overrides,
  };
}

describe('operator brief formatting', () => {
  it('compresses the existing Insights decision output into an operator brief', () => {
    const payload = buildOperatorBriefDecisionPayload('Today', createBaseDelivery());
    const message = renderStoredDeliveryDecisionTelegram(payload, {
      detailsUrl: 'https://app.example.com/app/insights?startDate=2026-04-10&endDate=2026-04-23&scope=full',
    });
    const tableSection = payload.sections[0];

    expect(payload.sections.map((section) => section.heading)).toEqual([
      '',
      'Audience',
      'Payments',
    ]);
    expect(message).not.toContain('Every campaign and ad set');
    expect(message).not.toContain('Spend uses the latest completed report window when available; badges compare with the configured baseline.');
    expect(message).toContain('Campaign/ad set | Status | Spend | Impr. | Clicks | CTR | CPC | CPM');
    expect(tableSection.table?.headers).toEqual(['Campaign/ad set', 'Status', 'Spend', 'Impr.', 'Clicks', 'CTR', 'CPC', 'CPM']);
    expect(tableSection.table?.rows.map((row) => row[0]?.value)).toEqual(['Retargeting Waste', 'Prospecting']);
    expect(message).toContain('Retargeting Waste | Needs action | €130 (+8.3%) | 1,000 (+11%) | 100 (+11%) | 10% (0%) | €1.30 (-2.5%) | €130.00 (-2.5%)');
    expect(message).toContain('Prospecting | Opportunity | €110 (+22%) | 1,200 (+20%) | 160 (+23%) | 13.3% (+2.6%) | €0.69 (-15%) | €91.67 (+1.8%)');
    expect(message).not.toContain('Notes\n');
    expect(message).not.toContain('New followers and unfollowers are counted over this report range.');
    expect(message).toContain('Audience\nAudience | New followers | Unfollowers');
    expect(message).toContain('Audience | New followers | Unfollowers');
    expect(payload.sections.find((section) => section.heading === 'Audience')?.table?.rows.map((row) => row[0]?.value)).toEqual(['All sources', 'Instagram: Creator IG', 'Facebook Pages: Main Page']);
    expect(message).toContain('All sources | 53 | 4');
    expect(message).toContain('Instagram: Creator IG | 42 | 3');
    expect(message).toContain('Facebook Pages: Main Page | 11 | 1');
    expect(message).toContain('Source | Net received | Payments | Gross | Refunds');
    expect(message).toContain('Stripe | €195 | 2 | €220 | €25');
    expect(message).toContain('WayForPay | €80 | 1 | €80 | €0');
    expect(message).toContain('Payment signal: Payments slowed down. Net received fell versus the previous period.');
    expect(message).toContain('Attribution caveat: Revenue attribution is weak here, so these recommendations are ranked by audience efficiency first.');
    expect(message).toContain('Shared caveat: Only one full day of data is available.');
    expect(countOccurrences(message, 'Revenue attribution is weak here')).toBe(1);
    expect(message).toContain('Open Insights: https://app.example.com/app/insights?startDate=2026-04-10&endDate=2026-04-23&scope=full');
    expect(message).not.toContain('Open in AdPulse:');
  });

  it('renders audience channel rows with previous-period change badges', () => {
    const payload = buildOperatorBriefDecisionPayload('Today', createBaseDelivery({
      audienceChannelRows: [{
        provider: 'instagram',
        providerLabel: 'Instagram',
        sourceId: 'ig-1',
        sourceName: 'Creator IG',
        metrics: {
          audienceLoss: 3,
          audienceSize: 150,
          engagements: 60,
          followerCount: 150,
          followerDelta: 10,
          impressions: 1200,
          netAudienceChange: 12,
          newAudience: 15,
          postsPublished: 4,
          profileViews: 80,
          reach: 900,
          repliesReceived: 6,
          repliesSent: 2,
        },
        comparisonMetrics: {
          audienceLoss: 2,
          audienceSize: 100,
          engagements: 30,
          followerCount: 100,
          followerDelta: 5,
          impressions: 1000,
          netAudienceChange: 8,
          newAudience: 10,
          postsPublished: 2,
          profileViews: 40,
          reach: 600,
          repliesReceived: 3,
          repliesSent: 1,
        },
      }],
    }));
    const message = renderStoredDeliveryDecisionTelegram(payload);
    const audienceSection = payload.sections.find((section) => section.heading === 'Audience channels');

    expect(audienceSection?.table?.headers).toEqual([
      'Audience channel',
      'New',
      'Net',
      'Followers',
      'Follower chg.',
      'Posts',
      'Replies sent',
      'Replies recv.',
      'Impr.',
      'Profile views',
      'Reach',
      'Eng.',
    ]);
    expect(message).toContain('Audience channels\nAudience channel | New | Net | Followers | Follower chg. | Posts | Replies sent | Replies recv. | Impr. | Profile views | Reach | Eng.');
    expect(message).toContain('Instagram: Creator IG | 15 (+50%) | +12 (+50%) | 150 (+50%) | +10 (+100%) | 4 (+100%) | 2 (+100%) | 6 (+100%) | 1,200 (+20%) | 80 (+100%) | 900 (+50%) | 60 (+100%)');
    expect(message).not.toContain('Audience\nAudience | New followers | Unfollowers');
  });

  it('does not render the removed Notes section', () => {
    const delivery = createBaseDelivery({
      insights: [{
        ...createBaseDelivery().insights[0],
        relatedChanges: [
          {
            markerId: 'marker-1',
            type: 'updated_creative',
            date: '2026-05-01',
            status: 'improved',
            experimentState: 'likely_helped',
            influence: 'possible_influence',
            relationship: 'supports_current_signal',
            relevanceScore: 82,
            summary: 'May 1 creative update likely helped profile-visit efficiency.',
            caveats: ['Before-and-after correlation only.'],
          },
          {
            markerId: 'marker-2',
            type: 'other',
            date: '2026-04-01',
            status: 'insufficient_data',
            experimentState: 'not_enough_data',
            influence: 'unlikely_related',
            relationship: 'not_relevant',
            relevanceScore: 10,
            summary: 'Noisy change.',
            caveats: [],
          },
        ],
      }],
    });
    const payload = buildOperatorBriefDecisionPayload('Today', delivery);
    const message = renderStoredDeliveryDecisionTelegram(payload);

    expect(payload.sections.find((section) => section.heading === 'Notes')).toBeUndefined();
    expect(message).not.toContain('Business memory:');
    expect(message).not.toContain('Noisy change');
  });

  it('says no urgent action today when the Insights recommendation is monitor-only', () => {
    const payload = buildOperatorBriefDecisionPayload('Today', createBaseDelivery({
      accountDecisionSummary: {
        accountNarrative: 'Nothing urgent stands out, but the challenger needs another complete check.',
        primaryRecommendation: 'Keep budgets flat and compare again after the next complete range.',
        primaryAction: 'monitor',
        currentLeaderCampaignId: null,
        noClearLeaderReason: 'No clear leader is visible yet.',
        nextDecisionCondition: 'Wait for another complete data range before moving budget.',
        recheckInDays: 1,
        sharedCaveats: [],
        supportingSignals: [],
        consolidationReadiness: 'too_early',
        campaignRoles: [],
        groupDecisions: [],
      },
      groupDecision: undefined,
      globalRecommendation: {
        summary: 'Keep budgets flat and compare again after the next complete range.',
        steps: ['Hold budgets flat.'],
      },
      primaryRecommendation: {
        id: 'monitor-1',
        title: 'Keep budgets flat',
        shortReason: 'No campaign has separated yet.',
        category: 'monitor',
        urgencyScore: 35,
        estimatedImpactMinor: null,
        confidence: 'medium',
        action: 'monitor',
        entityLevel: 'campaign',
        entityId: 'watcher',
        explanation: 'The signal is directional.',
        whyNow: 'Wait for the next range.',
        suggestedNextCheckHours: 24,
      },
      insights: [],
      sharedCaveats: [],
      paymentsReport: {
        currency: 'EUR',
        summary: {
          grossReceived: 0,
          refunds: 0,
          netReceived: 0,
          paymentCount: 0,
          uniquePayerCount: 0,
          refundCount: 0,
        },
        insights: [],
        comparison: null,
        providerBreakdown: [],
        sourceBreakdown: [],
      },
    }));

    const payments = payload.sections.find((section) => section.heading === 'Payments');

    expect(payload.sections.find((section) => section.heading === 'Notes')).toBeUndefined();
    expect(payload.sections.find((section) => section.heading === 'Biggest risk')).toBeUndefined();
    expect(payload.sections.find((section) => section.heading === 'Biggest opportunity')).toBeUndefined();
    expect(payments?.lines).toContain('Payments: no payments or refunds recorded in this range.');
    expect(payments?.table?.rows).toEqual([[{ value: 'All sources' }, { value: '€0' }, { value: '0' }, { value: '€0' }, { value: '€0' }]]);
  });

  it('does not render data warnings above the campaign table', () => {
    const payload = buildOperatorBriefDecisionPayload('Today', createBaseDelivery({
      warnings: [{
        code: 'partial_live_data',
        message: 'Google Ads data is partial for the selected range.',
        affectedAccounts: [],
      }],
    }));
    const message = renderStoredDeliveryDecisionTelegram(payload);

    expect(payload.sections[0]?.lines).toEqual([]);
    expect(payload.sections.find((section) => section.heading === 'Notes')).toBeUndefined();
    expect(payload.sections.find((section) => section.heading === 'Biggest risk')).toBeUndefined();
    expect(message).not.toContain('Data warning:');
    expect(countOccurrences(message, 'Google Ads data is partial')).toBe(0);
  });

  it('keeps the brief useful when payment reporting is unavailable', () => {
    const payload = buildOperatorBriefDecisionPayload('Today', createBaseDelivery({
      paymentsReport: null,
      paymentsError: 'Payment data could not be loaded for this brief.',
      warnings: [{
        code: 'operational_anomaly',
        message: 'Operational diagnostic: Budget changed on Prospecting.',
        affectedAccounts: [],
      }],
      insights: [],
    }));

    expect(payload.sections[0]?.lines).toEqual([]);
    expect(payload.sections.find((section) => section.heading === 'Notes')).toBeUndefined();
    expect(renderStoredDeliveryDecisionTelegram(payload)).not.toContain('Operational diagnostic: Budget changed on Prospecting.');
    expect(payload.sections.find((section) => section.heading === 'Payments')?.lines[0]).toBe(
      'Payments unavailable: Payment data could not be loaded for this brief.',
    );
  });
});
