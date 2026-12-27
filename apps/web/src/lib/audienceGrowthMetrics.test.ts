import { describe, expect, it } from 'vitest';
import {
  attachAudienceGrowthMetricToBreakdownSummary,
  resolveAudienceGrowthMetric,
  syncInstagramFollowMetricsToCampaignRows,
  usesAudienceGrowthMetric,
} from './audienceGrowthMetrics';

describe('audienceGrowthMetrics', () => {
  it('uses exact follower events when they are available', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'follow',
        conversionLabel: 'Follow',
        sourceLabel: 'Instagram',
        count: 12,
      },
      {
        platform: 'meta',
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Instagram',
        count: 40,
        metadata: { rawActionType: 'post_save' },
      },
    ], 48, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'exact',
      family: 'followers',
      count: 12,
      costPerResult: 4,
      resultPlural: 'followers',
      costMetricLabel: 'cost per follower',
    }));
    expect(metric?.explanation).toContain('Using exact followers');
  });

  it('falls back to a proxy engagement metric when follower events are unavailable', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Instagram',
        count: 10,
        metadata: { rawActionType: 'post_save' },
      },
      {
        platform: 'meta',
        conversionKey: 'post_reaction',
        conversionLabel: 'Post Reaction',
        sourceLabel: 'Instagram',
        count: 14,
        metadata: { rawActionType: 'post_reaction' },
      },
    ], 35, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'engagement',
      count: 14,
      costMetricLabel: 'cost per follower (proxy)',
      selectedEventLabels: ['Post Reaction'],
    }));
    expect(metric?.explanation).toContain('closest audience-growth proxy');
  });

  it('prefers exact follower data over softer proxy signals in mixed accounts', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        sourceLabel: 'Instagram',
        count: 6,
      },
      {
        platform: 'meta',
        conversionKey: 'page_engagement',
        conversionLabel: 'Page Engagement',
        sourceLabel: 'Instagram',
        count: 55,
        metadata: { rawActionType: 'page_engagement' },
      },
    ], 24, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'exact',
      family: 'followers',
      count: 6,
      selectedEventLabels: ['Profile Follow'],
    }));
  });

  it('prefers aggregate engaged-user style events over many smaller Meta engagement actions', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'page_engagement',
        conversionLabel: 'Page Engagement',
        sourceLabel: 'Instagram',
        count: 28,
        metadata: { rawActionType: 'page_engagement' },
      },
      {
        platform: 'meta',
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Instagram',
        count: 40,
        metadata: { rawActionType: 'post_save' },
      },
      {
        platform: 'meta',
        conversionKey: 'post_reaction',
        conversionLabel: 'Post Reaction',
        sourceLabel: 'Instagram',
        count: 70,
        metadata: { rawActionType: 'post_reaction' },
      },
    ], 56, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'engagement',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'engagedUsers',
      count: 28,
      costMetricLabel: 'cost per engaged user (proxy)',
      selectedEventLabels: ['Page Engagement'],
    }));
  });

  it('prioritizes messaging conversation outcomes for messaging-focused accounts', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        sourceLabel: 'Instagram',
        count: 6,
      },
      {
        platform: 'meta',
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversations Started',
        sourceLabel: 'Messenger',
        count: 8,
        metadata: { rawActionType: 'messaging_conversation_started' },
      },
    ], 80, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'messagingConversation',
    });

    expect(metric).toEqual(expect.objectContaining({
      kind: 'proxy',
      family: 'messagingConversations',
      count: 8,
      costPerResult: 10,
      costMetricLabel: 'cost per conversation (proxy)',
      selectedConversionKeys: ['messaging_conversation_started'],
    }));
  });

  it('does not resolve audience-growth metrics for non-audience-growth interpretations', () => {
    expect(usesAudienceGrowthMetric({ funnelType: 'directResponse', primaryKpi: 'purchase' })).toBe(false);

    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        sourceLabel: 'Instagram',
        count: 10,
      },
    ], 20, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(metric).toBeNull();
  });

  it('attaches a public audience-growth metric to conversion summaries and clears it for unrelated accounts', () => {
    const summary = {
      rows: [
        {
          platform: 'meta',
          accountId: '1',
          accountName: 'Meta Account',
          campaignId: 'camp-1',
          campaignName: 'Follow Push',
          status: 'ACTIVE',
          conversionKey: 'page_like',
          conversionLabel: 'Page Like',
          sourceLabel: 'Facebook',
          count: 9,
          value: null,
          availability: 'full',
          metadata: { rawActionType: 'page_like' },
        },
      ],
    } as any;

    const attached = attachAudienceGrowthMetricToBreakdownSummary(summary, 45, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(attached?.audienceGrowthMetric).toEqual(expect.objectContaining({
      family: 'pageLikes',
      count: 9,
      costPerResult: 5,
      selectedEventLabels: ['Page Like'],
    }));
    expect(attached?.audienceGrowthMetric).not.toHaveProperty('selectedConversionKeys');

    expect(attachAudienceGrowthMetricToBreakdownSummary(summary, 45, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    })?.audienceGrowthMetric).toBeNull();
  });

  it('ignores empty, non-positive, and unknown conversion rows instead of manufacturing a proxy', () => {
    const metric = resolveAudienceGrowthMetric([
      {
        platform: 'meta',
        conversionKey: 'profile_follow',
        conversionLabel: 'Profile Follow',
        sourceLabel: 'Instagram',
        count: 0,
      },
      {
        platform: 'meta',
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Website',
        count: 4,
      },
    ], 25, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    });

    expect(metric).toBeNull();
  });

  it('syncs exact follower rows into campaign metrics even for non-audience-growth accounts', () => {
    const rows = syncInstagramFollowMetricsToCampaignRows([
      {
        platform: 'meta',
        accountId: '1',
        campaignId: 'camp-1',
        spend: 24,
        instagramFollows: null,
        costPerInstagramFollow: null,
      },
    ], {
      rows: [
        {
          platform: 'meta',
          accountId: '1',
          accountName: 'Meta Account',
          campaignId: 'camp-1',
          campaignName: 'Follow Push',
          status: 'ACTIVE',
          conversionKey: 'profile_follow',
          conversionLabel: 'Profile Follow',
          sourceLabel: 'Instagram',
          count: 6,
          value: null,
          availability: 'full',
          metadata: { rawActionType: 'profile_follow' },
        },
      ],
    }, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    });

    expect(rows).toEqual([
      expect.objectContaining({
        instagramFollows: 6,
        costPerInstagramFollow: 4,
      }),
    ]);
  });

  it('preserves existing follow metrics for campaigns missing from the breakdown rows', () => {
    const rows = syncInstagramFollowMetricsToCampaignRows([
      {
        platform: 'meta',
        accountId: '1',
        campaignId: 'camp-1',
        spend: 24,
        instagramFollows: null,
        costPerInstagramFollow: null,
      },
      {
        platform: 'meta',
        accountId: '1',
        campaignId: 'camp-2',
        spend: 20,
        instagramFollows: 5,
        costPerInstagramFollow: 4,
      },
    ], {
      rows: [
        {
          platform: 'meta',
          accountId: '1',
          accountName: 'Meta Account',
          campaignId: 'camp-1',
          campaignName: 'Follow Push',
          status: 'ACTIVE',
          conversionKey: 'profile_follow',
          conversionLabel: 'Profile Follow',
          sourceLabel: 'Instagram',
          count: 6,
          value: null,
          availability: 'full',
          metadata: { rawActionType: 'profile_follow' },
        },
      ],
    });

    expect(rows).toEqual([
      expect.objectContaining({ campaignId: 'camp-1', instagramFollows: 6, costPerInstagramFollow: 4 }),
      expect.objectContaining({ campaignId: 'camp-2', instagramFollows: 5, costPerInstagramFollow: 4 }),
    ]);
  });
});
