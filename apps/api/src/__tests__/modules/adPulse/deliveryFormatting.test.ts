import {
  buildEmailHtml,
  buildInsightsDetailsUrl,
  buildReportDetailsUrl,
  buildTelegramMessage,
  renderStoredDeliveryDecisionHtml,
  renderStoredDeliveryDecisionTelegram,
} from '../../../modules/adPulse/reportMessages/deliveryFormatting';
import { parseStoredDeliveryDecisionPayload } from '../../../modules/adPulse/reportData/deliveryDecision';
import { resolveAccountInterpretation } from '../../../modules/adPulse/adMetrics/accountInterpretation';
import { buildInsightsBrief } from '../../../modules/adPulse/insights/formatters';
import { buildGlobalRecommendation } from '../../../modules/adPulse/insights/globalRecommendation';

const sharedRange = { start: '2026-04-08', end: '2026-04-08' };

function createDelivery() {
  return {
    summary: '2 actions stand out.',
    overview: {
      evaluatedCampaigns: 3,
      fixNow: 1,
      opportunities: 1,
      watch: 0,
      learning: 0,
      stable: 1,
    },
    currency: 'EUR',
    globalRecommendation: {
      summary: 'Mixed picture: fix the clearest risk first, then test the next budget move on the clearest scale-ready campaign.',
      steps: [
        'Pause 1 campaign first.',
        'Keep 1 campaign running.',
        'Test the next budget increase on Retargeting, the clearest scale-ready campaign.',
      ],
    },
    reportSummary: {
      spend: 250,
      impressions: 22000,
      clicks: 370,
      ctr: 1.68,
      cpc: 0.68,
      conversions: 12,
      cpa: 20.83,
      revenue: 600,
      roas: 2.4,
    },
    comparisonSummary: {
      spend: 230,
      impressions: 20500,
      clicks: 330,
      ctr: 1.61,
      cpc: 0.7,
      conversions: 16,
      cpa: 14.38,
      revenue: 506,
      roas: 2.2,
    },
    insights: [
      {
        type: 'wasted_spend' as const,
        severity: 'high' as const,
        confidence: 0.86,
        priorityGroup: 'fix_now' as const,
        decisionReadiness: 'actionable' as const,
        evidenceStrength: 'strong' as const,
        entityName: 'Prospecting',
        entityLabel: 'campaign',
        whatHappened: 'You spent EUR 130 and got 0 conversions.',
        why: 'People clicked, but none turned into results.',
        action: 'Pause Prospecting.',
        currency: 'EUR',
        metrics: {
          spend: { current: 130, baseline: 120, deltaPercentage: 8.3, comparison: 'previous_window' as const },
          clicks: { current: 120, baseline: 90, deltaPercentage: 33.3, comparison: 'previous_window' as const },
          conversions: { current: 0, baseline: 4, deltaPercentage: -100, comparison: 'previous_window' as const },
          cpa: { current: null, baseline: 30, deltaPercentage: null, comparison: 'previous_window' as const },
          roas: { current: 0, baseline: 1.2, deltaPercentage: -100, comparison: 'previous_window' as const },
        },
        priority: {
          score: 92,
          tier: 'fix_now' as const,
          tierLabel: 'Fix now',
          confidenceLevel: 'high' as const,
          confidenceLabel: 'High recommendation confidence',
          summary: 'High spend + no conversions',
          explanation: 'Enough evidence to act.',
          reasons: ['High spend', 'No conversions'],
        },
      },
      {
        type: 'scaling_opportunity' as const,
        severity: 'medium' as const,
        confidence: 0.74,
        priorityGroup: 'opportunity' as const,
        decisionReadiness: 'actionable' as const,
        evidenceStrength: 'strong' as const,
        entityName: 'Retargeting',
        entityLabel: 'campaign',
        whatHappened: 'ROAS improved while costs stayed in range.',
        why: 'This looks scale-ready for the next budget test.',
        action: 'Increase Retargeting budget by 20%.',
        currency: 'EUR',
        metrics: {
          spend: { current: 120, baseline: 110, deltaPercentage: 9.1, comparison: 'previous_window' as const },
          clicks: { current: 250, baseline: 220, deltaPercentage: 13.6, comparison: 'previous_window' as const },
          conversions: { current: 12, baseline: 8, deltaPercentage: 50, comparison: 'previous_window' as const },
          cpa: { current: 10, baseline: 13.75, deltaPercentage: -27.3, comparison: 'previous_window' as const },
          roas: { current: 5, baseline: 3.5, deltaPercentage: 42.9, comparison: 'previous_window' as const },
        },
        priority: {
          score: 78,
          tier: 'opportunity' as const,
          tierLabel: 'Opportunity',
          confidenceLevel: 'medium' as const,
          confidenceLabel: 'Moderate recommendation confidence',
          summary: 'Improving results',
          explanation: 'Returns are improving on meaningful spend.',
          reasons: ['Improving', 'Actionable'],
        },
      },
    ],
  };
}

function createInsight(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'insight-brand-search',
    type: 'stable_performance',
    severity: 'low',
    score: 62,
    confidence: 0.72,
    priorityGroup: 'watch',
    decisionReadiness: 'directional',
    evidenceStrength: 'moderate',
    entityLevel: 'campaign',
    entityId: 'campaign-brand-search',
    entityName: 'Brand Search',
    entityLabel: 'campaign',
    accountId: 'account-1',
    action: 'Keep Brand Search steady and review again tomorrow.',
    whatHappened: 'Performance stayed close to baseline.',
    why: 'No major move stood out.',
    currency: 'EUR',
    metrics: {
      spend: { current: 80, baseline: 75, deltaPercentage: 6.7, comparison: 'previous_window' },
      clicks: { current: 90, baseline: 84, deltaPercentage: 7.1, comparison: 'previous_window' },
      conversions: { current: 5, baseline: 4, deltaPercentage: 25, comparison: 'previous_window' },
      cpa: { current: 16, baseline: 18.75, deltaPercentage: -14.7, comparison: 'previous_window' },
      roas: { current: 2.1, baseline: 1.8, deltaPercentage: 16.7, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

function createDeliveryFromCore(insights: Array<Record<string, unknown>>, overrides: Record<string, unknown> = {}): any {
  const accountInsights = insights.filter((insight) => insight.entityLevel === 'account' || insight.entityLabel === 'account');
  const campaignInsights = insights.filter((insight) => insight.entityLevel !== 'account' && insight.entityLabel !== 'account');
  const interpretationInput = overrides.interpretation as Record<string, unknown> | undefined;
  const interpretation = interpretationInput ? resolveAccountInterpretation(interpretationInput) : undefined;

  return createDeliveryWithInsights(insights, {
    summary: buildInsightsBrief(campaignInsights.length > 0 ? campaignInsights as any[] : insights as any[], sharedRange, interpretation),
    globalRecommendation: buildGlobalRecommendation({
      hasFreshData: true,
      campaignInsights: campaignInsights as any[],
      accountInsights: accountInsights as any[],
    }),
    ...overrides,
  });
}

function createDeliveryWithInsights(insights: Array<Record<string, unknown>>, overrides: Record<string, unknown> = {}): any {
  return {
    summary: 'Delivery summary.',
    currency: 'EUR',
    reportSummary: {
      spend: 160,
      impressions: 12000,
      clicks: 180,
      ctr: 1.5,
      cpc: 0.89,
      conversions: 7,
      cpa: 22.86,
      revenue: 280,
      roas: 1.75,
    },
    comparisonSummary: {
      spend: 150,
      impressions: 11000,
      clicks: 170,
      ctr: 1.55,
      cpc: 0.88,
      conversions: 8,
      cpa: 18.75,
      revenue: 300,
      roas: 2,
    },
    insights,
    ...overrides,
  };
}

describe('deliveryFormatting', () => {
  it('builds a direct Reports URL for the selected range', () => {
    expect(buildReportDetailsUrl('https://app.example.com/', { start: '2026-04-10', end: '2026-04-12' }, 'run-123')).toBe(
      'https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-12&runId=run-123',
    );
    expect(buildReportDetailsUrl('https://app.example.com/', { start: '2026-04-10', end: '2026-04-12' }, 'run-123', { attributionModel: 'community_aware' })).toBe(
      'https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-12&runId=run-123&attributionModel=community_aware',
    );
    expect(buildReportDetailsUrl('', { start: '2026-04-10', end: '2026-04-12' })).toBeNull();
  });

  it('builds an Insights URL and labels the delivery CTA for Insights', () => {
    const detailsUrl = buildInsightsDetailsUrl('https://app.example.com/', { start: '2026-04-10', end: '2026-04-12' });
    const fullScopeDetailsUrl = buildInsightsDetailsUrl('https://app.example.com/', { start: '2026-04-10', end: '2026-04-12' }, { fullScope: true });
    const decision = {
      version: 1 as const,
      header: 'AdPulse operator brief / Last 3 days',
      sections: [{ heading: 'Account story', lines: ['A concise story.'] }],
    };

    expect(detailsUrl).toBe('https://app.example.com/app/insights?startDate=2026-04-10&endDate=2026-04-12');
    expect(fullScopeDetailsUrl).toBe('https://app.example.com/app/insights?startDate=2026-04-10&endDate=2026-04-12&scope=full');
    expect(buildInsightsDetailsUrl('', { start: '2026-04-10', end: '2026-04-12' })).toBeNull();
    expect(renderStoredDeliveryDecisionTelegram(decision, { detailsUrl })).toContain(`Open Insights: ${detailsUrl}`);
    expect(renderStoredDeliveryDecisionHtml(decision, { detailsUrl })).toContain('>Open Insights</a>');
  });

  it('builds a structured Telegram and email delivery with prioritized evidence', () => {
    const detailsUrl = 'https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-12&runId=run-123';
    const delivery = createDelivery();
    const telegramMessage = buildTelegramMessage('Last 3 days', delivery, { detailsUrl });
    const emailHtml = buildEmailHtml('Last 3 days', delivery, { detailsUrl });

    expect(telegramMessage).toContain('AdPulse / Last 3 days');
    expect(telegramMessage).toContain('Overall situation');
    expect(telegramMessage).toContain('Prospecting needs attention first. Retargeting looks scale-ready right now.');
    expect(telegramMessage).toContain('Current range: Spend €250, 370 clicks, 12 conversions, €20.83 CPA, 2.4 ROAS.');
    expect(telegramMessage).toContain('Top issue');
    expect(telegramMessage).toContain('Prospecting campaign is spending without converting.');
    expect(telegramMessage).toContain('Evidence: Spend €130, 120 clicks, 0 conversions, 0 ROAS.');
    expect(telegramMessage).toContain('Previous period: Spend €120, 90 clicks, 4 conversions, €30 CPA, 1.2 ROAS on similar spend.');
    expect(telegramMessage).toContain('If nothing changes: more spend is likely to keep landing without enough results.');
    expect(telegramMessage).toContain('Top opportunity');
    expect(telegramMessage).toContain('Retargeting campaign is the clearest place to add budget.');
    expect(telegramMessage).toContain('What to do next');
    expect(telegramMessage).toContain('Mixed picture: fix the clearest risk first, then test the next budget move on the clearest scale-ready campaign.');
    expect(telegramMessage).toContain('1. Pause 1 campaign first.');
    expect(telegramMessage).toContain('3. Test the next budget increase on Retargeting, the clearest scale-ready campaign.');
    expect(telegramMessage).toContain(`Open in AdPulse: ${detailsUrl}`);

    expect(emailHtml).toContain('AdPulse / Last 3 days');
    expect(emailHtml).toContain('Overall situation');
    expect(emailHtml).toContain('Top issue');
    expect(emailHtml).toContain('Top opportunity');
    expect(emailHtml).toContain('What to do next');
    expect(emailHtml).toContain('Prospecting campaign is spending without converting.');
    expect(emailHtml).toContain('Retargeting campaign is the clearest place to add budget.');
    expect(emailHtml).toContain('<p style="margin: 0 0 10px;">Mixed picture: fix the clearest risk first, then test the next budget move on the clearest scale-ready campaign.</p>');
    expect(emailHtml).toContain('<li style="margin: 0 0 8px;">Pause 1 campaign first.</li>');
    expect(emailHtml).toContain('<li style="margin: 0 0 8px;">Test the next budget increase on Retargeting, the clearest scale-ready campaign.</li>');
    expect(emailHtml).toContain('<a href="https://app.example.com/app/reports?startDate=2026-04-10&amp;endDate=2026-04-12&amp;runId=run-123"');
  });

  it('includes data warnings in delivered report copy', () => {
    const warning = {
      code: 'partial_live_data' as const,
      message: 'Live analytics excluded Meta Secondary (Meta Ads) because it needs to be reconnected.',
      affectedAccounts: [{ accountId: 'meta-2', accountName: 'Meta Secondary', platform: 'meta' as const, reason: 'reconnect_required' as const }],
    };
    const delivery = {
      ...createDelivery(),
      warnings: [warning, warning],
    };

    const telegramMessage = buildTelegramMessage('Last 3 days', delivery);
    const emailHtml = buildEmailHtml('Last 3 days', delivery);
    const warningLine = 'Data warning: Live analytics excluded Meta Secondary (Meta Ads) because it needs to be reconnected.';

    expect(telegramMessage.split(warningLine)).toHaveLength(2);
    expect(emailHtml).toContain(warningLine);
  });

  it('adds respectful engagement-outcome interpretation to the delivery preview', () => {
    const telegramMessage = buildTelegramMessage('Last 3 days', {
      ...createDelivery(),
      conversionBreakdown: {
        totalConversions: 12,
        totalConversionValue: null,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'retargeting',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_save',
            conversionLabel: 'Post Save',
            sourceLabel: 'Meta Pixel',
            count: 8,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_save' },
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'retargeting',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            conversionKey: 'post_reaction',
            conversionLabel: 'Post Reaction',
            sourceLabel: 'Meta Pixel',
            count: 4,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_reaction' },
          },
        ],
      },
    });

    expect(telegramMessage).toContain('Results are driven mainly by diagnostic engagement events.');
    expect(telegramMessage).toContain('Primary tracked outcome is Post Save (diagnostic event).');
    expect(telegramMessage).toContain('Do not make profit-style scaling decisions from diagnostic engagement events.');
    expect(telegramMessage).toContain('Do next: Validate the tracked outcome quality before changing budget.');
  });

  it('adds an audience-growth interpretation note and primary KPI language to delivery copy', () => {
    const telegramMessage = buildTelegramMessage('Last 7 days', {
      ...createDeliveryWithInsights([
        createInsight({
          type: 'engagement_drop',
          entityName: 'Creator Reel 3',
          action: 'Refresh creative before scaling harder.',
        }),
      ], {
        interpretation: {
          funnelType: 'audienceGrowth',
          funnelTypeLabel: 'Audience growth / creator / infobiz',
          primaryKpi: 'costPerFollower',
          primaryKpiLabel: 'Cost per follower',
          narrative: 'This account is optimized for audience growth, not immediate sales.',
          detail: 'Primary KPI is cost per follower. Results are driven by low-cost audience building with delayed monetization, and this funnel depends on repeated touchpoints over time.',
          delayedMonetization: true,
          audienceBuildingMode: true,
          engagementSignalsCountAsSuccess: true,
          creativeFatigueSensitive: true,
        },
        reportSummary: {
          spend: 160,
          impressions: 12000,
          clicks: 180,
          ctr: 1.5,
          cpc: 0.89,
          conversions: 7,
          cpa: 22.86,
          revenue: null,
          roas: null,
        },
        comparisonSummary: {
          spend: 150,
          impressions: 11000,
          clicks: 170,
          ctr: 1.55,
          cpc: 0.88,
          conversions: 8,
          cpa: 18.75,
          revenue: null,
          roas: null,
        },
      }),
    });

    expect(telegramMessage).toContain('Primary KPI: Cost per follower.');
    expect(telegramMessage).toContain('Current range: Spend €160, 180 clicks, 7 followers, €22.86 cost per follower.');
    expect(telegramMessage).toContain('Interpretation note');
    expect(telegramMessage).toContain('This account is optimized for audience growth, not immediate sales.');
  });

  it('keeps audience-growth top opportunities out of direct-response economic framing', () => {
    const telegramMessage = buildTelegramMessage('Last 7 days', createDeliveryWithInsights([
      createInsight({
        id: 'creator-growth',
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        statusLabel: 'Measured scale candidate',
        entityName: 'Creator Growth',
        entityLabel: 'campaign',
        whatHappened: 'Followers improved while cost stayed efficient.',
        why: 'This is strong enough for a measured budget test, but results are still indirect relative to business outcomes.',
        action: 'Increase Creator Growth budget by 20%.',
        metrics: {
          spend: { current: 84, baseline: 70, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 160, baseline: 140, deltaPercentage: 14.3, comparison: 'previous_window' },
          conversions: { current: 28, baseline: 20, deltaPercentage: 40, comparison: 'previous_window' },
          cpa: { current: 3, baseline: 3.5, deltaPercentage: -14.3, comparison: 'previous_window' },
        },
      }),
    ], {
      interpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      },
      reportSummary: {
        spend: 84,
        impressions: 9000,
        clicks: 160,
        ctr: 1.78,
        cpc: 0.53,
        conversions: 28,
        cpa: 3,
        revenue: null,
        roas: null,
      },
      comparisonSummary: {
        spend: 70,
        impressions: 8200,
        clicks: 140,
        ctr: 1.71,
        cpc: 0.5,
        conversions: 20,
        cpa: 3.5,
        revenue: null,
        roas: null,
      },
    }));

    expect(telegramMessage).toContain('Top opportunity');
    expect(telegramMessage).toContain('Creator Growth campaign is the next measured budget test.');
    expect(telegramMessage).toContain('Current range: Spend €84, 160 clicks, 28 followers, €3 cost per follower.');
    expect(telegramMessage).not.toContain('break-even');
    expect(telegramMessage).not.toContain('direct-response win');
  });

  it('labels proxy audience-growth metrics clearly in delivery copy when follower data is unavailable', () => {
    const telegramMessage = buildTelegramMessage('Last 7 days', {
      ...createDeliveryWithInsights([
        createInsight({
          type: 'positive_spike',
          priorityGroup: 'opportunity',
          entityName: 'Creator Reel 4',
          action: 'Scale Creator Reel 4 carefully.',
        }),
      ], {
        interpretation: {
          funnelType: 'audienceGrowth',
          funnelTypeLabel: 'Audience growth / creator / infobiz',
          primaryKpi: 'costPerFollower',
          primaryKpiLabel: 'Cost per follower',
          narrative: 'This account is optimized for audience growth, not immediate sales.',
          detail: 'Primary KPI is cost per follower. Results are driven by low-cost audience building with delayed monetization, and this funnel depends on repeated touchpoints over time.',
          delayedMonetization: true,
          audienceBuildingMode: true,
          engagementSignalsCountAsSuccess: true,
          creativeFatigueSensitive: true,
        },
        reportSummary: {
          spend: 84,
          impressions: 9000,
          clicks: 160,
          ctr: 1.78,
          cpc: 0.53,
          conversions: 28,
          cpa: 3,
          revenue: null,
          roas: null,
        },
        conversionBreakdown: {
          totalConversions: 28,
          totalConversionValue: null,
          audienceGrowthMetric: {
            kind: 'proxy',
            family: 'engagedUsers',
            resultSingular: 'engaged user',
            resultPlural: 'engaged users',
            costMetricLabel: 'cost per follower (proxy)',
            sourceSummary: 'Proxy metric from Page Engagement',
            explanation: 'Using Page Engagement as the closest audience-growth proxy because exact follower data is unavailable in this source.',
            selectedEventLabels: ['Page Engagement'],
            count: 28,
            costPerResult: 3,
          },
          breakdownAvailability: 'available',
          breakdownNotes: [],
          unsupportedPlatforms: [],
          partialPlatforms: [],
          rows: [
            {
              platform: 'meta',
              accountId: 'meta-1',
              accountName: 'Meta Main',
              campaignId: 'creator-reel-4',
              campaignName: 'Creator Reel 4',
              status: 'ACTIVE',
              conversionKey: 'page_engagement',
              conversionLabel: 'Page Engagement',
              sourceLabel: 'Instagram',
              count: 28,
              value: null,
              availability: 'full',
              metadata: { rawActionType: 'page_engagement' },
            },
          ],
        },
      }),
    });

    expect(telegramMessage).toContain('Proxy metric from Page Engagement. Using Page Engagement as the closest audience-growth proxy because exact follower data is unavailable in this source.');
    expect(telegramMessage).toContain('Current range: Spend €84, 160 clicks, 28 engaged users (proxy), €3 cost per follower (proxy).');
  });

  it('keeps mixed soft and hard outcomes visible in delivery copy', () => {
    const telegramMessage = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Search Winner',
        action: 'Increase Search Winner budget by 15%.',
      }),
    ], {
      conversionBreakdown: {
        totalConversions: 11,
        totalConversionValue: 280,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'google',
            accountId: 'google-1',
            accountName: 'Google Main',
            campaignId: 'search-winner',
            campaignName: 'Search Winner',
            status: 'ACTIVE',
            conversionKey: 'purchase',
            conversionLabel: 'Purchase',
            sourceLabel: 'Purchase',
            count: 4,
            value: 220,
            availability: 'full',
            metadata: null,
          },
          {
            platform: 'google',
            accountId: 'google-1',
            accountName: 'Google Main',
            campaignId: 'search-winner',
            campaignName: 'Search Winner',
            status: 'ACTIVE',
            conversionKey: 'add_to_cart',
            conversionLabel: 'Add to cart',
            sourceLabel: 'Add to cart',
            count: 4,
            value: null,
            availability: 'full',
            metadata: null,
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'support',
            campaignName: 'Support',
            status: 'ACTIVE',
            conversionKey: 'post_save',
            conversionLabel: 'Post Save',
            sourceLabel: 'Meta Pixel',
            count: 3,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'post_save' },
          },
        ],
      },
    }));

    expect(telegramMessage).toContain('Results are driven mainly by diagnostic engagement events.');
    expect(telegramMessage).toContain('Primary tracked outcome is Purchase (hard conversion).');
    expect(telegramMessage).toContain('Top opportunity\nSearch Winner campaign is the strongest directional performer to review.');
    expect(telegramMessage).toContain('Do not make profit-style scaling decisions from diagnostic engagement events.');
  });

  it('handles an account with one obvious loser without dropping the strongest peer from opportunity view', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.89,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Cold Prospecting',
        action: 'Pause Cold Prospecting.',
        whatHappened: 'Cold Prospecting spent heavily without converting.',
        why: 'Traffic landed, but none of it turned into results.',
        metrics: {
          spend: { current: 140, baseline: 110, deltaPercentage: 27.3, comparison: 'previous_window' },
          clicks: { current: 130, baseline: 108, deltaPercentage: 20.4, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 5, deltaPercentage: -100, comparison: 'previous_window' },
          cpa: { current: null, baseline: 22, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1.6, deltaPercentage: -100, comparison: 'previous_window' },
        },
        priority: {
          score: 91,
          tier: 'fix_now',
          tierLabel: 'Fix now',
          confidenceLevel: 'high',
          confidenceLabel: 'High recommendation confidence',
          summary: 'High spend and no conversions',
          explanation: 'Enough evidence to act.',
          reasons: ['High spend', 'No conversions'],
        },
      }),
      createInsight({
        type: 'stable_performance',
        confidence: 0.68,
        entityName: 'Brand Search',
        action: 'Keep Brand Search steady and review again tomorrow.',
      }),
    ], {
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 1,
        opportunities: 0,
        watch: 0,
        learning: 0,
        stable: 1,
      },
    }));

    expect(message).toContain('Cold Prospecting campaign is spending without converting.');
    expect(message).toContain('Best current performer\nBrand Search campaign is the best current performer in the account right now.');
    expect(message).toContain('Pause Cold Prospecting campaign first. Strongest current efficiency is Brand Search campaign, but confirmation is still needed.');
    expect(message).not.toContain('No separate budget winner stands out');
  });

  it('keeps one obvious relative winner visible even when the read is only directional', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'stable_performance',
        confidence: 0.61,
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityName: 'Creative Refresh',
        action: 'Keep Creative Refresh running and review after the next full day.',
        metrics: {
          spend: { current: 65, baseline: 60, deltaPercentage: 8.3, comparison: 'previous_window' },
          clicks: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
          conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 21.67, baseline: 30, deltaPercentage: -27.8, comparison: 'previous_window' },
          roas: { current: 1.7, baseline: 1.2, deltaPercentage: 41.7, comparison: 'previous_window' },
        },
      }),
      createInsight({
        type: 'stable_performance',
        confidence: 0.56,
        entityName: 'Always On Search',
        action: 'Keep Always On Search steady.',
        metrics: {
          spend: { current: 58, baseline: 57, deltaPercentage: 1.8, comparison: 'previous_window' },
          clicks: { current: 68, baseline: 64, deltaPercentage: 6.3, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 2, deltaPercentage: -50, comparison: 'previous_window' },
          cpa: { current: 58, baseline: 28.5, deltaPercentage: 103.5, comparison: 'previous_window' },
          roas: { current: 0.9, baseline: 1.1, deltaPercentage: -18.2, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 0,
        opportunities: 0,
        watch: 0,
        learning: 0,
        stable: 2,
      },
    }));

    expect(message).toContain('Best current performer\nCreative Refresh campaign is the best current performer in the account right now.');
    expect(message).toContain('Conversions increased from 2 to 3, but volume is still minimal.');
    expect(message).not.toContain('No campaign is separating itself');
  });

  it('describes newly active opportunities without treating them as comparison wins', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Fresh Launch',
        action: 'Keep Fresh Launch steady until another full range lands.',
        metrics: {
          spend: { current: 72, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 94, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          conversions: { current: 6, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 12, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 3.2, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 1,
        fixNow: 0,
        opportunities: 1,
        watch: 0,
        learning: 0,
        stable: 0,
      },
      comparisonSummary: {
        spend: 0,
        impressions: 0,
        clicks: 0,
        ctr: 0,
        cpc: 0,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
    }));

    expect(message).toContain('No urgent drag stands out. Fresh Launch campaign is newly active in this range, so treat it as a first read rather than a proven upside.');
    expect(message).toContain('Best current performer\nFresh Launch campaign is newly active in this range.');
    expect(message).toContain('Previous period: No prior baseline is available; Fresh Launch campaign was not active in the comparison range.');
    expect(message).toContain('No prior baseline is available yet, so use this as a first read rather than a true improvement signal.');
    expect(message).not.toContain('Fresh Launch campaign is the clearest place to add budget.');
  });

  it('keeps mixed but not urgent performance measured', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'stable_performance',
        confidence: 0.66,
        entityName: 'Retention Search',
        action: 'Keep Retention Search steady and review again tomorrow.',
      }),
      createInsight({
        type: 'early_learning',
        severity: 'low',
        confidence: 0.52,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityName: 'YouTube Test',
        action: 'Let YouTube Test run longer before changing it.',
        whatHappened: 'YouTube Test is still building signal.',
        why: 'It has some traffic, but not enough result history yet.',
        metrics: {
          spend: { current: 24, baseline: 20, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 35, baseline: 30, deltaPercentage: 16.7, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 1, deltaPercentage: -100, comparison: 'previous_window' },
          cpa: { current: null, baseline: 20, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1, deltaPercentage: -100, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 0,
        opportunities: 0,
        watch: 0,
        learning: 1,
        stable: 1,
      },
    }));

    expect(message).toContain('Top issue\nNo urgent issue stands out from the available data.');
    expect(message).toContain('Best current performer\nRetention Search campaign is the best current performer in the account right now.');
    expect(message).toContain('Strongest current efficiency is Retention Search campaign, but confirmation is still needed.');
  });

  it('does not surface a weak relative winner as a budget opportunity when absolute outcomes are still poor', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'stable_performance',
        confidence: 0.7,
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Less Weak',
        metrics: {
          spend: { current: 60, baseline: 58, deltaPercentage: 3.4, comparison: 'previous_window' },
          clicks: { current: 70, baseline: 68, deltaPercentage: 2.9, comparison: 'previous_window' },
          conversions: { current: 4, baseline: 3, deltaPercentage: 33.3, comparison: 'previous_window' },
          cpa: { current: 15, baseline: 19.33, deltaPercentage: -22.4, comparison: 'previous_window' },
          roas: { current: 0.8, baseline: 0.6, deltaPercentage: 33.3, comparison: 'previous_window' },
        },
      }),
      createInsight({
        type: 'stable_performance',
        confidence: 0.65,
        entityName: 'Worse',
        metrics: {
          spend: { current: 58, baseline: 57, deltaPercentage: 1.8, comparison: 'previous_window' },
          clicks: { current: 66, baseline: 64, deltaPercentage: 3.1, comparison: 'previous_window' },
          conversions: { current: 2, baseline: 2, deltaPercentage: 0, comparison: 'previous_window' },
          cpa: { current: 29, baseline: 28.5, deltaPercentage: 1.8, comparison: 'previous_window' },
          roas: { current: 0.4, baseline: 0.5, deltaPercentage: -20, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 0,
        opportunities: 0,
        watch: 2,
        learning: 0,
        stable: 0,
      },
    }));

    expect(message).toContain('Best current performer\nLess Weak campaign is the best current performer in the account right now.');
    expect(message).not.toContain('Less Weak campaign is the clearest place to add budget.');
  });

  it('does not let account-level watch signals override the best campaign opportunity', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'data_tracking_issue',
        severity: 'high',
        confidence: 0.84,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Growth Account',
        entityLabel: 'account',
        action: 'Review account tracking before changing budgets.',
        whatHappened: 'Tracking drift is creating reporting gaps.',
        why: 'Recent attribution mismatches are large enough to investigate now.',
      }),
      createInsight({
        type: 'change_improved',
        severity: 'medium',
        confidence: 0.7,
        priorityGroup: 'watch',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityName: 'Growth Account',
        entityLabel: 'account',
        action: 'Keep the account steady while you validate the recent change.',
        whatHappened: 'The account looks healthier after the recent change.',
        why: 'Several campaigns improved, but the read is still early.',
      }),
      createInsight({
        type: 'scaling_opportunity',
        severity: 'medium',
        confidence: 0.78,
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Retargeting',
        action: 'Increase Retargeting budget by 15%.',
        metrics: {
          spend: { current: 95, baseline: 82, deltaPercentage: 15.9, comparison: 'previous_window' },
          clicks: { current: 140, baseline: 118, deltaPercentage: 18.6, comparison: 'previous_window' },
          conversions: { current: 9, baseline: 6, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 10.56, baseline: 13.67, deltaPercentage: -22.8, comparison: 'previous_window' },
          roas: { current: 4.1, baseline: 3.1, deltaPercentage: 32.3, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 1,
        fixNow: 1,
        opportunities: 1,
        watch: 0,
        learning: 0,
        stable: 0,
      },
    }));

    expect(message).toContain('Growth Account may be leaking performance after the click.');
    expect(message).toContain('Retargeting campaign is the clearest place to add budget.');
    expect(message).not.toContain('Growth Account is holding up best after the recent change.');
  });

  it('keeps account-level blockers ahead of campaign actions in the next-step summary', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.9,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Cold Prospecting',
        action: 'Pause Cold Prospecting.',
        metrics: {
          spend: { current: 140, baseline: 110, deltaPercentage: 27.3, comparison: 'previous_window' },
          clicks: { current: 130, baseline: 108, deltaPercentage: 20.4, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 5, deltaPercentage: -100, comparison: 'previous_window' },
          cpa: { current: null, baseline: 22, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1.6, deltaPercentage: -100, comparison: 'previous_window' },
        },
        priority: {
          score: 92,
          tier: 'fix_now',
          tierLabel: 'Fix now',
          confidenceLevel: 'high',
          confidenceLabel: 'High recommendation confidence',
          summary: 'High spend and no conversions',
          explanation: 'Enough evidence to act.',
          reasons: ['High spend', 'No conversions'],
        },
      }),
      createInsight({
        type: 'data_tracking_issue',
        severity: 'high',
        confidence: 0.84,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Growth Account',
        entityLabel: 'account',
        action: 'Review account tracking before changing budgets.',
        whatHappened: 'Tracking drift is creating reporting gaps.',
        why: 'Recent attribution mismatches are large enough to investigate now.',
        priority: {
          score: 88,
          tier: 'fix_now',
          tierLabel: 'Fix now',
          confidenceLevel: 'high',
          confidenceLabel: 'High recommendation confidence',
          summary: 'Tracking drift detected',
          explanation: 'Enough evidence to review tracking first.',
          reasons: ['Tracking mismatch'],
        },
      }),
      createInsight({
        type: 'scaling_opportunity',
        severity: 'medium',
        confidence: 0.78,
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Retargeting',
        action: 'Increase Retargeting budget by 20%.',
        metrics: {
          spend: { current: 120, baseline: 110, deltaPercentage: 9.1, comparison: 'previous_window' },
          clicks: { current: 250, baseline: 220, deltaPercentage: 13.6, comparison: 'previous_window' },
          conversions: { current: 12, baseline: 8, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 10, baseline: 13.75, deltaPercentage: -27.3, comparison: 'previous_window' },
          roas: { current: 5, baseline: 3.5, deltaPercentage: 42.9, comparison: 'previous_window' },
        },
        priority: {
          score: 78,
          tier: 'opportunity',
          tierLabel: 'Opportunity',
          confidenceLevel: 'medium',
          confidenceLabel: 'Moderate recommendation confidence',
          summary: 'Improving results',
          explanation: 'Returns are improving on meaningful spend.',
          reasons: ['Improving', 'Actionable'],
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 2,
        opportunities: 1,
        watch: 0,
        learning: 0,
        stable: 0,
      },
    }));

    expect(message).toContain('What to do next\nCheck tracking first. Retargeting campaign is the clearest place for the next budget test after that.');
    expect(message).toContain('1. Review account tracking before changing budgets.');
    expect(message).toContain('2. Pause Cold Prospecting.');
    expect(message).toContain('3. Increase Retargeting budget by 20%.');
    expect(message).not.toContain('For Growth Account:');
  });

  it('keeps high-volume Meta accounts specific when multiple decent performers exist', () => {
    const message = buildTelegramMessage('Last 3 days', createDeliveryWithInsights([
      createInsight({
        type: 'scaling_opportunity',
        severity: 'medium',
        confidence: 0.81,
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        platform: 'meta',
        entityName: 'Meta Retargeting',
        action: 'Increase Meta Retargeting budget by 15%.',
        metrics: {
          spend: { current: 420, baseline: 360, deltaPercentage: 16.7, comparison: 'previous_window' },
          clicks: { current: 640, baseline: 560, deltaPercentage: 14.3, comparison: 'previous_window' },
          conversions: { current: 26, baseline: 19, deltaPercentage: 36.8, comparison: 'previous_window' },
          cpa: { current: 16.15, baseline: 18.95, deltaPercentage: -14.8, comparison: 'previous_window' },
          roas: { current: 4.2, baseline: 3.4, deltaPercentage: 23.5, comparison: 'previous_window' },
        },
      }),
      createInsight({
        type: 'stable_performance',
        confidence: 0.76,
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        platform: 'meta',
        entityName: 'Meta Prospecting',
        action: 'Keep Meta Prospecting steady.',
        metrics: {
          spend: { current: 360, baseline: 345, deltaPercentage: 4.3, comparison: 'previous_window' },
          clicks: { current: 510, baseline: 500, deltaPercentage: 2, comparison: 'previous_window' },
          conversions: { current: 18, baseline: 17, deltaPercentage: 5.9, comparison: 'previous_window' },
          cpa: { current: 20, baseline: 20.29, deltaPercentage: -1.4, comparison: 'previous_window' },
          roas: { current: 2.9, baseline: 2.8, deltaPercentage: 3.6, comparison: 'previous_window' },
        },
      }),
      createInsight({
        type: 'positive_spike',
        severity: 'medium',
        confidence: 0.7,
        priorityGroup: 'watch',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        platform: 'meta',
        entityName: 'Meta Broad',
        action: 'Keep Meta Broad running and recheck tomorrow.',
        metrics: {
          spend: { current: 290, baseline: 250, deltaPercentage: 16, comparison: 'previous_window' },
          clicks: { current: 430, baseline: 380, deltaPercentage: 13.2, comparison: 'previous_window' },
          conversions: { current: 14, baseline: 10, deltaPercentage: 40, comparison: 'previous_window' },
          cpa: { current: 20.71, baseline: 25, deltaPercentage: -17.2, comparison: 'previous_window' },
          roas: { current: 2.6, baseline: 2, deltaPercentage: 30, comparison: 'previous_window' },
        },
      }),
    ], {
      reportSummary: {
        spend: 1070,
        impressions: 98000,
        clicks: 1590,
        ctr: 1.62,
        cpc: 0.67,
        conversions: 58,
        cpa: 18.45,
        revenue: 3424,
        roas: 3.2,
      },
      comparisonSummary: {
        spend: 955,
        impressions: 90200,
        clicks: 1440,
        ctr: 1.6,
        cpc: 0.66,
        conversions: 46,
        cpa: 20.76,
        revenue: 2674,
        roas: 2.8,
      },
      overview: {
        evaluatedCampaigns: 3,
        fixNow: 0,
        opportunities: 1,
        watch: 1,
        learning: 0,
        stable: 1,
      },
    }));

    expect(message).toContain('Meta Retargeting campaign is the clearest place to add budget.');
    expect(message).toContain('Evidence: Spend €420, 640 clicks, 26 conversions, €16.15 CPA, 4.2 ROAS.');
    expect(message).toContain('No urgent fix stands out. Meta Retargeting campaign is the clearest place for the next budget test.');
    expect(message).not.toContain('Interpretation note');
  });

  it('adds a sparse-signal interpretation note for low-volume Google accounts', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        type: 'positive_spike',
        severity: 'medium',
        confidence: 0.6,
        priorityGroup: 'watch',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        platform: 'google',
        entityName: 'Search Test',
        action: 'Keep Search Test running and recheck tomorrow.',
        metrics: {
          spend: { current: 48, baseline: 42, deltaPercentage: 14.3, comparison: 'previous_window' },
          clicks: { current: 58, baseline: 51, deltaPercentage: 13.7, comparison: 'previous_window' },
          conversions: { current: 2, baseline: 1, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 24, baseline: 42, deltaPercentage: -42.9, comparison: 'previous_window' },
          roas: { current: 1.1, baseline: 0.7, deltaPercentage: 57.1, comparison: 'previous_window' },
        },
      }),
      createInsight({
        type: 'early_learning',
        severity: 'low',
        confidence: 0.49,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        platform: 'google',
        entityName: 'Generic Search',
        action: 'Let Generic Search run longer before changing it.',
        metrics: {
          spend: { current: 18, baseline: 15, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 24, baseline: 20, deltaPercentage: 20, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ], {
      reportSummary: {
        spend: 66,
        impressions: 5100,
        clicks: 82,
        ctr: 1.61,
        cpc: 0.8,
        conversions: 2,
        cpa: 33,
        revenue: 72.6,
        roas: 1.1,
      },
      comparisonSummary: {
        spend: 57,
        impressions: 4700,
        clicks: 71,
        ctr: 1.51,
        cpc: 0.8,
        conversions: 1,
        cpa: 57,
        revenue: 39.9,
        roas: 0.7,
      },
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 0,
        opportunities: 0,
        watch: 1,
        learning: 1,
        stable: 0,
      },
    }));

    expect(message).toContain('Search Test campaign is the best current performer in the account right now.');
    expect(message).toContain('Interpretation note\nOn Google, conversion signal is still sparse here, so treat this as the best current performer in the account, not a firm scale call.');
  });

  it('uses absolute wording instead of inflated percentage language for near-zero improvements', () => {
    const message = buildTelegramMessage('Yesterday', {
      summary: 'One early upside stands out.',
      overview: {
        evaluatedCampaigns: 1,
        fixNow: 0,
        opportunities: 0,
        watch: 1,
        learning: 0,
        stable: 0,
      },
      currency: 'EUR',
      reportSummary: {
        spend: 40,
        impressions: 3000,
        clicks: 60,
        ctr: 2,
        cpc: 0.67,
        conversions: 1,
        cpa: 40,
        revenue: 8,
        roas: 0.2,
      },
      insights: [{
        type: 'positive_spike',
        severity: 'medium',
        confidence: 0.62,
        priorityGroup: 'watch',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityName: 'Search Test',
        entityLabel: 'campaign',
        whatHappened: 'ROAS improved.',
        why: 'Still early.',
        action: 'Keep this running and recheck tomorrow before you scale it.',
        currency: 'EUR',
        metrics: {
          spend: { current: 40, baseline: 38, deltaPercentage: 5.3, comparison: 'previous_window' },
          clicks: { current: 60, baseline: 55, deltaPercentage: 9.1, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          roas: { current: 0.2, baseline: 0.1, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 40, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }],
    });

    expect(message).toContain('Best current performer\nSearch Test campaign is the best current performer in the account right now.');
    expect(message).toContain('Previous period: Spend €38, 55 clicks, 0 conversions, 0.1 ROAS on similar spend.');
    expect(message).toContain('ROAS rose from 0.1 to 0.2, but remains very low.');
    expect(message).not.toContain('best early upside');
    expect(message).not.toContain('100%');
    expect(message).not.toContain('+100%');
  });

  it('calls out weak efficiency when conversions rise off a zero baseline', () => {
    const message = buildTelegramMessage('Yesterday', {
      summary: 'One early upside stands out.',
      currency: 'EUR',
      reportSummary: {
        spend: 60,
        impressions: 4000,
        clicks: 80,
        ctr: 2,
        cpc: 0.75,
        conversions: 2,
        cpa: 30,
        revenue: 36,
        roas: 0.6,
      },
      insights: [{
        type: 'positive_spike',
        severity: 'medium',
        confidence: 0.61,
        priorityGroup: 'watch',
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityName: 'Launch Test',
        entityLabel: 'campaign',
        whatHappened: 'Conversions improved.',
        why: 'Still early.',
        action: 'Keep this running and recheck tomorrow before you scale it.',
        currency: 'EUR',
        metrics: {
          spend: { current: 60, baseline: 55, deltaPercentage: 9.1, comparison: 'previous_window' },
          clicks: { current: 80, baseline: 72, deltaPercentage: 11.1, comparison: 'previous_window' },
          conversions: { current: 2, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          roas: { current: 0.6, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: 30, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }],
    });

    expect(message).toContain('Conversions increased from 0 to 2, but efficiency is still weak.');
    expect(message).not.toContain('100%');
  });

  it('matches the core direct-response risk summary when one clear loser stands out', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryFromCore([
      createInsight({
        id: 'cold-prospecting-risk',
        type: 'wasted_spend',
        score: 92,
        severity: 'high',
        confidence: 0.89,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityId: 'campaign-cold-prospecting',
        entityName: 'Cold Prospecting',
        action: 'Pause Cold Prospecting.',
        whatHappened: 'Cold Prospecting spent heavily without converting.',
        why: 'Traffic landed, but none of it turned into results.',
        metrics: {
          spend: { current: 140, baseline: 110, deltaPercentage: 27.3, comparison: 'previous_window' },
          clicks: { current: 130, baseline: 108, deltaPercentage: 20.4, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 5, deltaPercentage: -100, comparison: 'previous_window' },
          cpa: { current: null, baseline: 22, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1.6, deltaPercentage: -100, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'brand-search-relative',
        score: 66,
        entityId: 'campaign-brand-search',
        entityName: 'Brand Search',
      }),
    ]));

    expect(message).toContain('Overall situation\nCold Prospecting needs attention first.');
    expect(message).toContain('Top issue\nCold Prospecting campaign is spending without converting.');
    expect(message).toContain('Best current performer\nBrand Search campaign is the best current performer in the account right now.');
    expect(message).toContain('What to do next\nPause Cold Prospecting first. Strongest current efficiency is Brand Search, but confirmation is still needed.');
  });

  it('matches the core mixed-account relative winner summary when one campaign is ahead but not proven', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryFromCore([
      createInsight({
        id: 'creative-refresh-relative',
        type: 'positive_spike',
        score: 74,
        confidence: 0.67,
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityId: 'campaign-creative-refresh',
        entityName: 'Creative Refresh',
        action: 'Keep Creative Refresh running and review after the next full day.',
        whatHappened: 'Creative Refresh recovered from a softer baseline.',
        metrics: {
          spend: { current: 65, baseline: 60, deltaPercentage: 8.3, comparison: 'previous_window' },
          clicks: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
          conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 21.67, baseline: 30, deltaPercentage: -27.8, comparison: 'previous_window' },
          roas: { current: 1.7, baseline: 1.2, deltaPercentage: 41.7, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'always-on-search-stable',
        score: 60,
        entityId: 'campaign-always-on-search',
        entityName: 'Always On Search',
        action: 'Keep Always On Search steady.',
        metrics: {
          spend: { current: 58, baseline: 57, deltaPercentage: 1.8, comparison: 'previous_window' },
          clicks: { current: 68, baseline: 64, deltaPercentage: 6.3, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 2, deltaPercentage: -50, comparison: 'previous_window' },
          cpa: { current: 58, baseline: 28.5, deltaPercentage: 103.5, comparison: 'previous_window' },
          roas: { current: 0.9, baseline: 1.1, deltaPercentage: -18.2, comparison: 'previous_window' },
        },
      }),
    ]));

    expect(message).toContain('Overall situation\nCreative Refresh is the best current performer in this account right now, but it still needs more proof.');
    expect(message).toContain('Best current performer\nCreative Refresh campaign is the best current performer in the account right now.');
    expect(message).toContain('What to do next\nStrongest current efficiency is Creative Refresh, with Always On Search also worth rechecking.');
    expect(message).toContain('Recheck Creative Refresh and Always On Search before scaling.');
  });

  it('uses the shared measured budget test when one weak-account winner stands out clearly', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryFromCore([
      createInsight({
        id: 'creative-refresh-relative',
        type: 'positive_spike',
        score: 74,
        confidence: 0.67,
        decisionReadiness: 'directional',
        evidenceStrength: 'moderate',
        entityId: 'campaign-creative-refresh',
        entityName: 'Creative Refresh',
        action: 'Keep Creative Refresh running and review after the next full day.',
        whatHappened: 'Creative Refresh recovered from a softer baseline.',
        metrics: {
          spend: { current: 65, baseline: 60, deltaPercentage: 8.3, comparison: 'previous_window' },
          clicks: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
          conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 21.67, baseline: 30, deltaPercentage: -27.8, comparison: 'previous_window' },
          roas: { current: 1.7, baseline: 1.2, deltaPercentage: 41.7, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'always-on-search-steady',
        entityId: 'campaign-always-on-search',
        entityName: 'Always On Search',
        action: 'Keep Always On Search steady.',
        metrics: undefined,
      }),
    ]));

    expect(message).toContain('Overall situation\nNo urgent drag stands out. Creative Refresh campaign is the next measured budget test.');
    expect(message).toContain('Top opportunity\nCreative Refresh campaign is the next measured budget test.');
    expect(message).toContain('Conversions increased from 2 to 3, but volume is still minimal.');
    expect(message).toContain('What to do next\nCreative Refresh is the clearest current winner, but the read is still relative.');
    expect(message).toContain('Use Creative Refresh for the next measured budget test.');
  });

  it('keeps engagement-heavy measured scale candidates aligned with the core recommendation plan', () => {
    const message = buildTelegramMessage('Last 7 days', createDeliveryFromCore([
      createInsight({
        id: 'creator-reel-5-winner',
        type: 'scaling_opportunity',
        score: 80,
        severity: 'medium',
        confidence: 0.82,
        priorityGroup: 'opportunity',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityId: 'campaign-creator-reel-5',
        entityName: 'Creator Reel 5',
        action: 'Increase Creator Reel 5 budget by 15%.',
        whatHappened: 'Creator Reel 5 is generating cheap audience growth at meaningful volume.',
        why: 'This is the clearest candidate for the next measured budget test.',
        metrics: {
          spend: { current: 96, baseline: 82, deltaPercentage: 17.1, comparison: 'previous_window' },
          clicks: { current: 210, baseline: 176, deltaPercentage: 19.3, comparison: 'previous_window' },
          conversions: { current: 24, baseline: 16, deltaPercentage: 50, comparison: 'previous_window' },
          cpa: { current: 4, baseline: 5.13, deltaPercentage: -22, comparison: 'previous_window' },
          roas: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'creator-test-1-learning',
        type: 'early_learning',
        score: 42,
        severity: 'low',
        confidence: 0.42,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-creator-test-1',
        entityName: 'Creator Test 1',
        action: 'Let Creator Test 1 run longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Creator Test 1 is still too quiet to judge.',
        metrics: {
          spend: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 14, baseline: 12, deltaPercentage: 16.7, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 12, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'creator-test-2-learning',
        type: 'early_learning',
        score: 41,
        severity: 'low',
        confidence: 0.4,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-creator-test-2',
        entityName: 'Creator Test 2',
        action: 'Let Creator Test 2 run longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Creator Test 2 is still too quiet to judge.',
        metrics: {
          spend: { current: 10, baseline: 8, deltaPercentage: 25, comparison: 'previous_window' },
          clicks: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 10, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ], {
      interpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      },
      reportSummary: {
        spend: 118,
        impressions: 18000,
        clicks: 236,
        ctr: 1.31,
        cpc: 0.5,
        conversions: 26,
        cpa: 4.54,
        revenue: null,
        roas: null,
      },
      comparisonSummary: {
        spend: 100,
        impressions: 15000,
        clicks: 198,
        ctr: 1.32,
        cpc: 0.51,
        conversions: 18,
        cpa: 5.56,
        revenue: null,
        roas: null,
      },
      conversionBreakdown: {
        totalConversions: 26,
        totalConversionValue: null,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-reel-5',
            campaignName: 'Creator Reel 5',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 24,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-test-1',
            campaignName: 'Creator Test 1',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 1,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-test-2',
            campaignName: 'Creator Test 2',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 1,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
        ],
      },
    }));

    expect(message).toContain('Primary KPI: Cost per follower.');
    expect(message).toContain('Results are driven mainly by diagnostic engagement events.');
    expect(message).toContain('Overall situation\nNo urgent drag stands out. Creator Reel 5 campaign is the strongest directional performer to review.');
    expect(message).toContain('Top opportunity\nCreator Reel 5 campaign is the strongest directional performer to review.');
    expect(message).toContain('This is the clearest directional performer right now; validate conversion quality before changing budget.');
    expect(message).toContain('Treat this as directional because results are driven mainly by diagnostic engagement events, even though that matches the selected primary KPI here.');
    expect(message).toContain('What to do next\nNo urgent fix stands out. Validate conversion quality before changing budget around Creator Reel 5 campaign.');
    expect(message).toContain('Validate the tracked outcome quality before changing budget.');
  });

  it('reuses the shared measured budget test when the visible preview is otherwise low signal', () => {
    const message = buildTelegramMessage('Last 7 days', createDeliveryWithInsights([
      createInsight({
        id: 'creator-test-1-learning',
        type: 'early_learning',
        score: 42,
        severity: 'low',
        confidence: 0.42,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-creator-test-1',
        entityName: 'Creator Test 1',
        action: 'Let Creator Test 1 run longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Creator Test 1 is still too quiet to judge.',
        metrics: {
          spend: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 14, baseline: 12, deltaPercentage: 16.7, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 12, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'creator-test-2-learning',
        type: 'early_learning',
        score: 41,
        severity: 'low',
        confidence: 0.4,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-creator-test-2',
        entityName: 'Creator Test 2',
        action: 'Let Creator Test 2 run longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Creator Test 2 is still too quiet to judge.',
        metrics: {
          spend: { current: 10, baseline: 8, deltaPercentage: 25, comparison: 'previous_window' },
          clicks: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 10, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ], {
      interpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      },
      reportSummary: {
        spend: 118,
        impressions: 18000,
        clicks: 236,
        ctr: 1.31,
        cpc: 0.5,
        conversions: 26,
        cpa: 4.54,
        revenue: null,
        roas: null,
      },
      comparisonSummary: {
        spend: 100,
        impressions: 15000,
        clicks: 198,
        ctr: 1.32,
        cpc: 0.51,
        conversions: 18,
        cpa: 5.56,
        revenue: null,
        roas: null,
      },
      globalRecommendation: {
        summary: 'Creator Reel 5 is the clearest current winner, but most of the account still needs more proof.',
        steps: [
          'Recheck Creator Test 1 and Creator Test 2 in 2 days.',
          'Use Creator Reel 5 for the next measured budget test.',
        ],
        leadOpportunity: {
          entityName: 'Creator Reel 5',
          mode: 'measured_budget_test',
        },
      },
      conversionBreakdown: {
        totalConversions: 26,
        totalConversionValue: null,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-reel-5',
            campaignName: 'Creator Reel 5',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 24,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-test-1',
            campaignName: 'Creator Test 1',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 1,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
          {
            platform: 'meta',
            accountId: 'meta-1',
            accountName: 'Meta Main',
            campaignId: 'creator-test-2',
            campaignName: 'Creator Test 2',
            status: 'ACTIVE',
            conversionKey: 'page_engagement',
            conversionLabel: 'Page Engagement',
            sourceLabel: 'Instagram',
            count: 1,
            value: null,
            availability: 'full',
            metadata: { rawActionType: 'page_engagement' },
          },
        ],
      },
    }));

    expect(message).toContain('Overall situation\nNo urgent drag stands out. Creator Reel 5 is the strongest directional performer to review.');
    expect(message).toContain('Top opportunity\nCreator Reel 5 is the next measured budget test.');
    expect(message).toContain('Treat this as the next measured budget test, not a guaranteed scale-ready winner.');
    expect(message).toContain('Treat this as directional because results are driven mainly by diagnostic engagement events, even though that matches the selected primary KPI here.');
    expect(message).not.toContain('No campaign has enough signal yet to call a confident budget winner.');
    expect(message).not.toContain('Signal is still thin, so keep hard budget changes off the table until another full range lands.');
  });

  it('keeps delivery cautious when no clear winner is available', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        id: 'steady-a',
        type: 'stable_performance',
        entityName: 'Steady A',
        metrics: undefined,
      }),
      createInsight({
        id: 'steady-b',
        type: 'stable_performance',
        entityName: 'Steady B',
        metrics: undefined,
      }),
    ], {
      summary: 'Nothing decisive stands out in this range.',
      overview: {
        evaluatedCampaigns: 2,
        fixNow: 0,
        opportunities: 0,
        watch: 0,
        learning: 0,
        stable: 2,
      },
    }));

    expect(message).toContain('Top opportunity\nNo campaign is separating itself clearly enough to be the next budget move yet.');
    expect(message).not.toContain('current efficiency winner');
  });

  it('treats several newly active campaigns as first reads rather than budget calls', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryWithInsights([
      createInsight({
        id: 'fresh-launch-1',
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        score: 79,
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Fresh Launch 1',
        action: 'Keep Fresh Launch 1 steady until another full range lands.',
        metrics: {
          spend: { current: 72, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 94, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          conversions: { current: 6, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 12, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 3.2, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'fresh-launch-2',
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        score: 76,
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Fresh Launch 2',
        action: 'Keep Fresh Launch 2 steady until another full range lands.',
        metrics: {
          spend: { current: 68, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 88, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          conversions: { current: 5, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 13.6, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 2.9, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'fresh-launch-3',
        type: 'scaling_opportunity',
        priorityGroup: 'opportunity',
        score: 74,
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Fresh Launch 3',
        action: 'Keep Fresh Launch 3 steady until another full range lands.',
        metrics: {
          spend: { current: 63, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          clicks: { current: 83, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          conversions: { current: 4, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 15.75, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 2.6, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
        },
      }),
    ], {
      overview: {
        evaluatedCampaigns: 3,
        fixNow: 0,
        opportunities: 3,
        watch: 0,
        learning: 0,
        stable: 0,
      },
      comparisonSummary: {
        spend: 0,
        impressions: 0,
        clicks: 0,
        ctr: 0,
        cpc: 0,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
    }));

    expect(message).toContain('Overall situation\nNo urgent drag stands out. 3 campaigns are newly active in this range, so treat the account as a first read rather than a budget call.');
    expect(message).toContain('Best current performer\nFresh Launch 1 campaign is the clearest first read among several newly active campaigns.');
    expect(message).toContain('Several campaigns are newly active in this range, so keep this as a first read rather than a true improvement signal.');
  });

  it('stays cautious on low-signal accounts when the core recommendation stays in wait-and-recheck mode', () => {
    const message = buildTelegramMessage('Yesterday', createDeliveryFromCore([
      createInsight({
        id: 'launch-test-1-learning',
        type: 'early_learning',
        score: 42,
        severity: 'low',
        confidence: 0.4,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-launch-test-1',
        entityName: 'Launch Test 1',
        action: 'Let Launch Test 1 run a bit longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Launch Test 1 is still low volume.',
        metrics: {
          spend: { current: 10, baseline: 9, deltaPercentage: 11.1, comparison: 'previous_window' },
          clicks: { current: 8, baseline: 7, deltaPercentage: 14.3, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
      createInsight({
        id: 'launch-test-2-learning',
        type: 'early_learning',
        score: 41,
        severity: 'low',
        confidence: 0.39,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityId: 'campaign-launch-test-2',
        entityName: 'Launch Test 2',
        action: 'Let Launch Test 2 run a bit longer before changing it.',
        statusLabel: 'Low volume',
        whatHappened: 'Launch Test 2 is still low volume.',
        metrics: {
          spend: { current: 11, baseline: 10, deltaPercentage: 10, comparison: 'previous_window' },
          clicks: { current: 9, baseline: 8, deltaPercentage: 12.5, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
          cpa: { current: null, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
          roas: { current: 0, baseline: 0, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ]));

    expect(message).toContain('Overall situation\n2 campaigns are low volume right now, so wait for more activity before judging them.');
    expect(message).toContain('What to do next\nKeep testing, but avoid scaling until a stronger pattern forms.');
    expect(message).toContain('Recheck Launch Test 1 and Launch Test 2 in 2 days.');
  });

  it('keeps the delivery structured even when there are no top insights', () => {
    const emptyDelivery = {
      summary: 'Nothing urgent changed.',
      currency: 'EUR',
      reportSummary: {
        spend: 0,
        impressions: 0,
        clicks: 0,
        ctr: 0,
        cpc: 0,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: null,
      },
      insights: [],
    };

    expect(buildTelegramMessage('Yesterday', emptyDelivery)).toContain('Top issue\nNo urgent issue stands out from the available data.');
    expect(buildTelegramMessage('Yesterday', emptyDelivery)).toContain('Top opportunity\nNo campaign is separating itself as the next budget move yet.');
    expect(buildEmailHtml('Yesterday', emptyDelivery)).toContain('What to do next');
  });

  it('escapes platform-controlled names and actions in email delivery html', () => {
    const html = buildEmailHtml('Yesterday <b>raw</b>', {
      summary: '1 item deserves attention.',
      currency: 'EUR',
      reportSummary: {
        spend: 120,
        impressions: 1000,
        clicks: 50,
        ctr: 5,
        cpc: 2.4,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
      insights: [{
        type: 'wasted_spend',
        severity: 'high',
        confidence: 0.88,
        priorityGroup: 'fix_now',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Growth <script>alert(1)</script>',
        entityLabel: 'campaign',
        action: 'Pause Growth <img src=x onerror=alert(1)>.',
        whatHappened: 'Spend is not turning into results.',
        why: 'Traffic stopped turning into results.',
        currency: 'EUR',
        metrics: {
          spend: { current: 120, baseline: 90, deltaPercentage: 33.3, comparison: 'previous_window' },
          clicks: { current: 50, baseline: 40, deltaPercentage: 25, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 3, deltaPercentage: -100, comparison: 'previous_window' },
          roas: { current: 0, baseline: 1.4, deltaPercentage: -100, comparison: 'previous_window' },
        },
      }],
    });

    expect(html).toContain('Growth &lt;script&gt;alert(1)&lt;/script&gt; campaign is spending without converting.');
    expect(html).toContain('Do next: Pause Growth &lt;img src=x onerror=alert(1)&gt;.');
    expect(html).toContain('Yesterday &lt;b&gt;raw&lt;/b&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
  });

  it('uses low-volume wording when quiet campaigns are still low signal', () => {
    const message = buildTelegramMessage('Yesterday', {
      summary: 'Quiet day.',
      overview: {
        evaluatedCampaigns: 1,
        fixNow: 0,
        opportunities: 0,
        watch: 0,
        learning: 1,
        stable: 0,
      },
      currency: 'EUR',
      reportSummary: {
        spend: 12,
        impressions: 1500,
        clicks: 9,
        ctr: 0.6,
        cpc: 1.33,
        conversions: 0,
        cpa: null,
        revenue: 0,
        roas: 0,
      },
      insights: [{
        type: 'early_learning',
        statusLabel: 'Low volume',
        severity: 'low',
        confidence: 0.55,
        priorityGroup: 'learning',
        decisionReadiness: 'too_early',
        evidenceStrength: 'weak',
        entityName: 'Quiet Test',
        entityLabel: 'campaign',
        whatHappened: 'You spent €12 for 9 clicks and 0 conversions.',
        why: 'This campaign is active, but volume is still too low to call performance stable or weak yet.',
        action: 'Let this run longer and wait for more traffic before changing it.',
        currency: 'EUR',
        metrics: {
          spend: { current: 12, baseline: 10, deltaPercentage: 20, comparison: 'previous_window' },
          clicks: { current: 9, baseline: 8, deltaPercentage: 12.5, comparison: 'previous_window' },
          conversions: { current: 0, baseline: 1, deltaPercentage: -100, comparison: 'previous_window' },
        },
      }],
    });

    expect(message).toContain('Quiet Test is low volume right now, so wait for more activity before judging it.');
  });

  it('does not treat stable-only deliveries as watch items when overview is omitted', () => {
    const message = buildTelegramMessage('Yesterday', {
      summary: 'Performance stayed close to baseline.',
      currency: 'EUR',
      reportSummary: {
        spend: 80,
        impressions: 6000,
        clicks: 70,
        ctr: 1.17,
        cpc: 1.14,
        conversions: 5,
        cpa: 16,
        revenue: 140,
        roas: 1.75,
      },
      insights: [{
        type: 'stable_performance',
        statusLabel: 'Stable',
        severity: 'low',
        confidence: 0.72,
        priorityGroup: 'watch',
        decisionReadiness: 'actionable',
        evidenceStrength: 'strong',
        entityName: 'Always On',
        entityLabel: 'campaign',
        whatHappened: 'Performance stayed close to its recent baseline.',
        why: 'There is enough recent signal to call this steady, but no clear breakout or problem stood out.',
        action: 'Keep this running and review again after the next full range.',
        currency: 'EUR',
        metrics: {
          spend: { current: 80, baseline: 78, deltaPercentage: 2.6, comparison: 'previous_window' },
          clicks: { current: 70, baseline: 68, deltaPercentage: 2.9, comparison: 'previous_window' },
          conversions: { current: 5, baseline: 5, deltaPercentage: 0, comparison: 'previous_window' },
          cpa: { current: 16, baseline: 15.6, deltaPercentage: 2.6, comparison: 'previous_window' },
          roas: { current: 1.75, baseline: 1.79, deltaPercentage: -2.2, comparison: 'previous_window' },
        },
      }],
    });

    expect(message).not.toContain('still needs watching');
    expect(message).toContain('Best current performer\nAlways On campaign is the best current performer in the account right now.');
  });

  it('parses and renders persisted delivery decisions without mutating stored sections', () => {
    const storedDecision = {
      version: 1,
      header: 'AdPulse / Yesterday <raw>',
      sections: [
        {
          heading: 'Overall <situation>',
          lines: ['Spend & conversion trend needs review.'],
        },
        {
          heading: 'What to do next',
          lines: ['Start with the risky campaign.'],
          listItems: ['Pause Prospecting & review tomorrow.', 'Scale "Winner" only after confirmation.'],
          table: {
            headers: ['Campaign', 'Spend'],
            rows: [[
              { value: 'Prospecting & Co.' },
              { value: '€100', badge: '+20%', tone: 'positive' },
            ]],
          },
        },
        {
          heading: 'Empty list is omitted',
          lines: ['Keep this section simple.'],
          listItems: [],
        },
      ],
    };

    const parsed = parseStoredDeliveryDecisionPayload(storedDecision);
    expect(parsed).toEqual({
      version: 1,
      header: 'AdPulse / Yesterday <raw>',
      sections: [
        {
          heading: 'Overall <situation>',
          lines: ['Spend & conversion trend needs review.'],
        },
        {
          heading: 'What to do next',
          lines: ['Start with the risky campaign.'],
          listItems: ['Pause Prospecting & review tomorrow.', 'Scale "Winner" only after confirmation.'],
          table: {
            headers: ['Campaign', 'Spend'],
            rows: [[
              { value: 'Prospecting & Co.' },
              { value: '€100', badge: '+20%', tone: 'positive' },
            ]],
          },
        },
        {
          heading: 'Empty list is omitted',
          lines: ['Keep this section simple.'],
        },
      ],
    });

    storedDecision.sections[1].lines[0] = 'mutated after parse';

    const telegram = renderStoredDeliveryDecisionTelegram(parsed!, {
      detailsUrl: 'https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-10',
    });
    const html = renderStoredDeliveryDecisionHtml(parsed!, {
      detailsUrl: 'https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-10',
    });

    expect(telegram).toContain('What to do next\nStart with the risky campaign.\nCampaign | Spend\nProspecting & Co. | €100 (+20%)\n1. Pause Prospecting & review tomorrow.\n2. Scale "Winner" only after confirmation.');
    expect(telegram).toContain('Open in AdPulse: https://app.example.com/app/reports?startDate=2026-04-10&endDate=2026-04-10');
    expect(telegram).not.toContain('mutated after parse');
    expect(html).toContain('AdPulse / Yesterday &lt;raw&gt;');
    expect(html).toContain('Overall &lt;situation&gt;');
    expect(html).toContain('Pause Prospecting &amp; review tomorrow.');
    expect(html).toContain('Scale &quot;Winner&quot; only after confirmation.');
    expect(html).toContain('<table');
    expect(html).toContain('Prospecting &amp; Co.');
    expect(html).toContain('+20%');
    expect(html).toContain('startDate=2026-04-10&amp;endDate=2026-04-10');
  });

  it('rejects malformed persisted delivery decisions instead of rendering partial data', () => {
    const malformedPayloads = [
      null,
      { version: 2, header: 'AdPulse', sections: [] },
      { version: 1, header: 123, sections: [] },
      { version: 1, header: 'AdPulse', sections: [null] },
      { version: 1, header: 'AdPulse', sections: [{ heading: 'Overall', lines: ['ok', 123] }] },
      { version: 1, header: 'AdPulse', sections: [{ heading: 'Overall', lines: ['ok'], listItems: ['ok', 123] }] },
      { version: 1, header: 'AdPulse', sections: [{ heading: 'Overall', lines: ['ok'], table: { headers: ['Campaign'], rows: [[{ value: 123 }]] } }] },
    ];

    malformedPayloads.forEach((payload) => {
      expect(parseStoredDeliveryDecisionPayload(payload)).toBeNull();
    });
  });
});
