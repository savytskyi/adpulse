import {
  attachAudienceGrowthMetricToBreakdownSummary,
  applyAudienceGrowthMetricToCampaignRows,
  applyAudienceGrowthMetricToPerformanceRows,
  formatAudienceGrowthPrimaryResults,
  resolveAudienceGrowthCostMetricLabel,
  resolveAudienceGrowthMetric,
  usesAudienceGrowthMetric,
} from '../../../modules/adPulse/adMetrics/audienceGrowthMetrics';

function buildBreakdownRow(overrides: Record<string, unknown>) {
  return {
    platform: 'meta',
    accountId: '111',
    accountName: 'Meta Main',
    campaignId: 'camp-1',
    campaignName: 'Retargeting',
    entityLevel: 'campaign',
    entityId: 'camp-1',
    entityName: 'Retargeting',
    status: 'ACTIVE',
    conversionKey: 'custom_event',
    conversionLabel: 'Custom Event',
    sourceLabel: 'Meta platform metric',
    count: 1,
    value: null,
    availability: 'partial',
    metadata: null,
    ...overrides,
  };
}

describe('ad pulse audience growth metrics', () => {
  it('prioritizes exact follower metrics over higher-volume proxy events for follower-focused accounts', () => {
    const metric = resolveAudienceGrowthMetric([
      buildBreakdownRow({
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        count: 3,
        metadata: { rawActionType: 'profile_follow' },
      }),
      buildBreakdownRow({
        conversionKey: 'messages_started',
        conversionLabel: 'Messaging Conversations Started',
        count: 30,
        metadata: { customEventType: 'message' },
      }),
    ], 120, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'exact',
      family: 'followers',
      resultSingular: 'follower',
      resultPlural: 'followers',
      costMetricLabel: 'cost per follower',
      count: 3,
      costPerResult: 40,
      selectedConversionKeys: ['profile_follow'],
      selectedEventLabels: ['Profile Follow'],
    }));
    expect(metric?.sourceSummary).toBe('Exact metric from Profile Follow');
    expect(metric?.explanation).toBe('Using exact followers reported by Profile Follow.');
  });

  it('uses the strongest granular engagement proxy without double-counting overlapping events', () => {
    const metric = resolveAudienceGrowthMetric([
      buildBreakdownRow({
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        count: 4,
      }),
      buildBreakdownRow({
        conversionKey: 'comment',
        conversionLabel: 'Comment',
        count: 7,
      }),
    ], 70, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'engagement',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'engagement',
      resultPlural: 'engagement results',
      costMetricLabel: 'cost per engagement result (proxy)',
      count: 7,
      costPerResult: 10,
      selectedConversionKeys: ['comment'],
      selectedEventLabels: ['Comment'],
    }));
    expect(metric?.explanation).toBe('Using Comment as the closest engagement proxy because exact follower data is unavailable in this source.');
  });

  it('prioritizes messaging conversations for messaging-focused accounts even when follower events are present', () => {
    const metric = resolveAudienceGrowthMetric([
      buildBreakdownRow({
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        count: 4,
        metadata: { rawActionType: 'profile_follow' },
      }),
      buildBreakdownRow({
        conversionKey: 'messages_started',
        conversionLabel: 'Messaging Conversations Started',
        count: 6,
        metadata: { customEventType: 'messaging_conversation_started' },
      }),
    ], 90, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'messagingConversation',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'messagingConversations',
      resultSingular: 'conversation',
      resultPlural: 'conversations',
      costMetricLabel: 'cost per conversation (proxy)',
      count: 6,
      costPerResult: 15,
      selectedConversionKeys: ['messages_started'],
      selectedEventLabels: ['Messaging Conversations Started'],
    }));
    expect(metric?.sourceSummary).toBe('Proxy metric from Messaging Conversations Started');
  });

  it('uses aggregate engaged-user metrics instead of summing overlapping engagement actions', () => {
    const metric = resolveAudienceGrowthMetric([
      buildBreakdownRow({
        conversionKey: 'post_engagement',
        conversionLabel: 'Post Engagement',
        count: 18,
      }),
      buildBreakdownRow({
        conversionKey: 'comment',
        conversionLabel: 'Comment',
        count: 9,
      }),
      buildBreakdownRow({
        conversionKey: 'share',
        conversionLabel: 'Share',
        count: 3,
      }),
    ], 72, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'engagement',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'engagedUsers',
      resultSingular: 'engaged user',
      resultPlural: 'engaged users',
      costMetricLabel: 'cost per engaged user (proxy)',
      count: 18,
      costPerResult: 4,
      selectedConversionKeys: ['post_engagement'],
      selectedEventLabels: ['Post Engagement'],
    }));
  });

  it('ignores non-positive and unrelated conversion rows instead of inventing an audience metric', () => {
    const metric = resolveAudienceGrowthMetric([
      buildBreakdownRow({
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        count: 0,
      }),
      buildBreakdownRow({
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        count: 12,
      }),
    ], 120, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'audienceGrowth',
    });

    expect(metric).toBeNull();
  });

  it('does not resolve audience-growth metrics for direct-response interpretations', () => {
    const summary = {
      rows: [buildBreakdownRow({ conversionKey: 'profile_follow', conversionLabel: 'Profile Follow', count: 8 })],
    };

    expect(usesAudienceGrowthMetric({ primaryKpi: 'purchase' })).toBe(false);
    expect(resolveAudienceGrowthMetric(summary.rows, 80, { primaryKpi: 'purchase' })).toBeNull();
    expect(attachAudienceGrowthMetricToBreakdownSummary(summary as any, 80, { primaryKpi: 'purchase' })).toEqual({
      ...summary,
      audienceGrowthMetric: null,
    });
  });

  it('attaches public metric summaries without leaking selected conversion keys', () => {
    const attached = attachAudienceGrowthMetricToBreakdownSummary({
      rows: [buildBreakdownRow({ conversionKey: 'page_like', conversionLabel: 'Page Like', count: 5 })],
    } as any, 25, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(attached?.audienceGrowthMetric).toEqual(expect.objectContaining({
      family: 'pageLikes',
      kind: 'proxy',
      count: 5,
      costPerResult: 5,
    }));
    expect(attached?.audienceGrowthMetric).not.toHaveProperty('selectedConversionKeys');
  });

  it('formats exact and proxy audience-growth results while preserving normal fallbacks', () => {
    expect(formatAudienceGrowthPrimaryResults({ primaryKpi: 'costPerFollower' }, 1, '1', {
      kind: 'exact',
      family: 'followers',
      resultSingular: 'follower',
      resultPlural: 'followers',
      costMetricLabel: 'cost per follower',
      sourceSummary: 'Exact metric from Profile Follow',
      explanation: 'Using exact followers reported by Profile Follow.',
      selectedEventLabels: ['Profile Follow'],
      count: 1,
      costPerResult: 12,
    })).toBe('1 follower');
    expect(formatAudienceGrowthPrimaryResults({ primaryKpi: 'engagement' }, 7, '7', {
      kind: 'proxy',
      family: 'engagement',
      resultSingular: 'engagement result',
      resultPlural: 'engagement results',
      costMetricLabel: 'cost per engagement result (proxy)',
      sourceSummary: 'Proxy metric from Comment',
      explanation: 'Using Comment as a proxy.',
      selectedEventLabels: ['Comment'],
      count: 7,
      costPerResult: 10,
    })).toBe('7 engagement results (proxy)');
    expect(formatAudienceGrowthPrimaryResults({ primaryKpi: 'purchase' }, null, '0')).toBe('0 conversions');
  });

  it('falls back to the resolved account cost metric label when no audience-growth metric is present', () => {
    expect(resolveAudienceGrowthCostMetricLabel({ primaryKpi: 'messagingConversation' })).toBe('cost per conversation');
  });

  it('maps Instagram follows onto campaign rows and derives cost per follow', () => {
    const rows = applyAudienceGrowthMetricToCampaignRows([
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 50,
        conversions: 1,
        cpa: 50,
        revenue: 10,
        roas: 0.2,
      },
    ], {
      rows: [
        {
          platform: 'meta',
          accountId: '111',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          entityLevel: 'campaign',
          entityId: 'camp-1',
          entityName: 'Retargeting',
          status: 'ACTIVE',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          sourceLabel: 'Meta platform metric',
          count: 5,
          value: null,
          availability: 'partial',
          metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
        },
      ],
    }, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(rows).toEqual([
      expect.objectContaining({ conversions: 5, cpa: 10, revenue: null, roas: null }),
    ]);
  });

  it('maps Instagram follows from ad set rows onto performance rows', () => {
    const rows = applyAudienceGrowthMetricToPerformanceRows([
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 40,
        conversions: 1,
        cpa: 40,
        revenue: 10,
        roas: 0.25,
        entityLevel: 'subcampaign',
        entityId: 'adset-1',
        entityType: 'meta_ad_set',
      },
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 20,
        conversions: 1,
        cpa: 20,
        revenue: 10,
        roas: 0.5,
        entityLevel: 'subcampaign',
        entityId: 'adset-2',
        entityType: 'meta_ad_set',
      },
    ], {
      rows: [
        {
          platform: 'meta',
          accountId: '111',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          entityLevel: 'adset',
          entityId: 'adset-1',
          entityName: 'Warm Audience',
          status: 'ACTIVE',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          sourceLabel: 'Meta platform metric',
          count: 4,
          value: null,
          availability: 'partial',
          metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
        },
        {
          platform: 'meta',
          accountId: '111',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          entityLevel: 'adset',
          entityId: 'adset-2',
          entityName: 'Cold Audience',
          status: 'ACTIVE',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          sourceLabel: 'Meta platform metric',
          count: 1,
          value: null,
          availability: 'partial',
          metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
        },
      ],
    }, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(rows).toEqual([
      expect.objectContaining({ entityId: 'adset-1', conversions: 4, cpa: 10, revenue: null, roas: null }),
      expect.objectContaining({ entityId: 'adset-2', conversions: 1, cpa: 20, revenue: null, roas: null }),
    ]);
  });

  it('aggregates ad-level Instagram follows back onto ad set performance rows', () => {
    const rows = applyAudienceGrowthMetricToPerformanceRows([
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 30,
        conversions: 1,
        cpa: 30,
        revenue: 10,
        roas: 0.33,
        entityLevel: 'subcampaign',
        entityId: 'adset-1',
        entityType: 'meta_ad_set',
      },
    ], {
      rows: [
        {
          platform: 'meta',
          accountId: '111',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          entityLevel: 'ad',
          entityId: 'ad-1',
          entityName: 'Creator Reel A',
          adSetId: 'adset-1',
          adSetName: 'Warm Audience',
          status: 'ACTIVE',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          sourceLabel: 'Meta platform metric',
          count: 2,
          value: null,
          availability: 'partial',
          metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
        },
        {
          platform: 'meta',
          accountId: '111',
          accountName: 'Meta Main',
          campaignId: 'camp-1',
          campaignName: 'Retargeting',
          entityLevel: 'ad',
          entityId: 'ad-2',
          entityName: 'Creator Reel B',
          adSetId: 'adset-1',
          adSetName: 'Warm Audience',
          status: 'ACTIVE',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          sourceLabel: 'Meta platform metric',
          count: 1,
          value: null,
          availability: 'partial',
          metadata: { excludeFromAggregateTotal: true, outcomeCategory: 'engagement_outcome' },
        },
      ],
    }, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(rows).toEqual([
      expect.objectContaining({ entityId: 'adset-1', conversions: 3, cpa: 10, revenue: null, roas: null }),
    ]);
  });

  it('nulls non-campaign performance rows when selected audience events exist only for another entity', () => {
    const rows = applyAudienceGrowthMetricToPerformanceRows([
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 25,
        conversions: 2,
        cpa: 12.5,
        revenue: 40,
        roas: 1.6,
        entityLevel: 'subcampaign',
        entityId: 'adset-missing',
        entityType: 'meta_ad_set',
      },
    ], {
      rows: [
        buildBreakdownRow({
          entityLevel: 'adset',
          entityId: 'adset-1',
          conversionKey: 'instagram_follows',
          conversionLabel: 'Instagram Follows',
          count: 5,
        }),
      ],
    }, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(rows).toEqual([
      expect.objectContaining({
        entityId: 'adset-missing',
        conversions: null,
        cpa: null,
        revenue: null,
        roas: null,
      }),
    ]);
  });

  it('leaves performance rows unchanged when Instagram follows are missing', () => {
    const inputRows = [
      {
        platform: 'meta' as const,
        accountId: '111',
        campaignId: 'camp-1',
        spend: 25,
        conversions: 2,
        cpa: 12.5,
        revenue: 40,
        roas: 1.6,
        entityLevel: 'subcampaign',
        entityId: 'adset-1',
        entityType: 'meta_ad_set',
      },
    ];

    expect(applyAudienceGrowthMetricToPerformanceRows(inputRows, { rows: [] }, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    })).toEqual(inputRows);
  });
});
