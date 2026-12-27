import { describe, expect, it } from 'vitest';
import {
  buildAccountModeMismatchNote,
  buildConversionMetricCopy,
  buildConversionOutcomeCardContext,
  buildConversionOutcomeInterpretation,
  buildConversionOutcomeNarrativeLines,
} from './conversionOutcomeInterpretation';

describe('conversionOutcomeInterpretation', () => {
  it('classifies a Google signup and purchase mix as business-led outcomes', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 14,
      },
      {
        conversionKey: 'sign_up',
        conversionLabel: 'Sign up',
        sourceLabel: 'Sign up',
        metadata: null,
        count: 8,
      },
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      mode: 'business_heavy',
      primaryTrackedOutcome: expect.objectContaining({
        label: 'Purchase',
        category: 'primary_business_outcome',
      }),
    }));
    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Results are driven mainly by hard conversions.',
      'Primary tracked outcome is Purchase (hard conversion), with softer signals also in the mix.',
    ]);
  });

  it('classifies a Meta engagement-heavy mix without treating it as misconfigured', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 12,
      },
      {
        conversionKey: 'post_reaction',
        conversionLabel: 'Post Reaction',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_reaction' },
        count: 7,
      },
      {
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversation Started',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'onsite_conversion.messaging_conversation_started_7d' },
        count: 3,
      },
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      mode: 'engagement_heavy',
      primaryTrackedOutcome: expect.objectContaining({
        label: 'Post Save',
        category: 'engagement_outcome',
      }),
    }));
    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Results are driven mainly by diagnostic engagement events.',
      'Primary tracked outcome is Post Save (diagnostic event).',
      'This account is generating diagnostic engagement events; confirm whether these correlate with business goals.',
    ]);
  });

  it('treats engagement-heavy creator funnels as valid success signals when the primary KPI is audience growth', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 12,
      },
      {
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversation Started',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'onsite_conversion.messaging_conversation_started_7d' },
        count: 5,
      },
    ]);

    expect(buildConversionOutcomeNarrativeLines(interpretation, {
      funnelType: 'audienceGrowth',
      funnelTypeLabel: 'Audience growth / creator / infobiz',
      primaryKpi: 'costPerFollower',
      primaryKpiLabel: 'Cost per follower',
      narrative: 'This account is optimized for audience growth, not immediate sales.',
      detail: 'Primary KPI is cost per follower.',
      delayedMonetization: true,
      audienceBuildingMode: true,
      engagementSignalsCountAsSuccess: true,
      creativeFatigueSensitive: true,
    })).toEqual([
      'Results are driven mainly by diagnostic engagement events.',
      'Primary tracked outcome is Post Save (diagnostic event).',
      'These diagnostic engagement events match the selected primary KPI and can be read as valid success signals even when revenue lands later.',
    ]);
  });

  it('marks mixed event accounts when hard and diagnostic outcomes coexist without a dominant type', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 4,
      },
      {
        conversionKey: 'add_to_cart',
        conversionLabel: 'Add to cart',
        sourceLabel: 'Add to cart',
        metadata: null,
        count: 2,
      },
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 2,
      },
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      mode: 'mixed',
      hasPrimaryBusinessOutcomes: true,
      hasSofterOutcomes: true,
    }));
    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Tracked results mix hard conversions with medium, soft, or diagnostic signals.',
      'Primary tracked outcome is Purchase (hard conversion).',
      'Read total conversions in context because medium, soft, or diagnostic signals are also part of the mix.',
    ]);
  });

  it('keeps softer and harder events visible together when business outcomes still lead the mix', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 18,
      },
      {
        conversionKey: 'complete_registration',
        conversionLabel: 'Complete registration',
        sourceLabel: 'Sign up',
        metadata: null,
        count: 7,
      },
      {
        conversionKey: 'add_to_cart',
        conversionLabel: 'Add to cart',
        sourceLabel: 'Add to cart',
        metadata: null,
        count: 3,
      },
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 2,
      },
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      mode: 'business_heavy',
      hasSofterOutcomes: true,
    }));
    expect(buildConversionOutcomeCardContext(interpretation)).toBe(
      'Primary tracked outcome is Purchase (hard conversion), with softer signals also in the mix.',
    );
  });

  it('keeps mixed soft outcomes in context when the account is judged on a non-purchase KPI', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'add_to_cart',
        conversionLabel: 'Add to cart',
        sourceLabel: 'Add to cart',
        metadata: null,
        count: 6,
      },
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 5,
      },
    ]);

    expect(buildConversionOutcomeCardContext(interpretation, {
      funnelType: 'leadGenDelayedConversion',
      funnelTypeLabel: 'Lead gen / delayed conversion',
      primaryKpi: 'lead',
      primaryKpiLabel: 'Lead',
      narrative: 'This account is optimized for delayed conversion, not immediate purchases.',
      detail: 'Primary KPI is lead.',
      delayedMonetization: true,
      audienceBuildingMode: false,
      engagementSignalsCountAsSuccess: false,
      creativeFatigueSensitive: false,
    })).toBe(
      'Primary tracked outcome is Add to cart (diagnostic event). This account is generating diagnostic engagement events; confirm whether these correlate with business goals.',
    );
  });

  it('builds metric labels for soft profile-visit conversions', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'profile_visit',
        conversionLabel: 'Profile Visit',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'profile_visit' },
        count: 329,
      },
    ]);

    expect(buildConversionMetricCopy(interpretation)).toEqual({
      conversions: {
        label: 'Profile visits',
        labelTooltip: 'Profile visits are soft conversions; AdPulse does not treat them as purchase-quality conversions.',
      },
      cpa: {
        label: 'Cost per profile visit',
        labelTooltip: 'Cost per profile visit is ad spend divided by profile visits. It is not purchase CPA unless the tracked outcome is a hard conversion.',
      },
    });
  });

  it('aggregates the same visible event label before choosing the primary tracked outcome', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'google_purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 5,
      },
      {
        conversionKey: 'meta_purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 4,
      },
      {
        conversionKey: 'lead',
        conversionLabel: 'Lead',
        sourceLabel: 'Lead',
        metadata: null,
        count: 6,
      },
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      mode: 'business_heavy',
      primaryTrackedOutcome: expect.objectContaining({
        label: 'Purchase',
        count: 9,
      }),
    }));
  });

  it('does not flag a direct-response account when real purchases lead the mix', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 10,
      },
      {
        conversionKey: 'add_to_cart',
        conversionLabel: 'Add to cart',
        sourceLabel: 'Add to cart',
        metadata: null,
        count: 3,
      },
    ]);

    expect(buildAccountModeMismatchNote(interpretation, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    }, {
      revenue: 420,
      roas: 3.5,
    })).toBeNull();
  });

  it('flags a purchase-configured account when engagement events dominate the tracked mix', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 8,
      },
      {
        conversionKey: 'post_reaction',
        conversionLabel: 'Post Reaction',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_reaction' },
        count: 4,
      },
      {
        conversionKey: 'comment',
        conversionLabel: 'Comment',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'comment' },
        count: 3,
      },
    ]);

    expect(buildAccountModeMismatchNote(interpretation, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    }, {
      revenue: 0,
      roas: 0,
    })).toBe(
      'This account is configured for direct response with purchase as the primary KPI, but current tracked outcomes are mostly diagnostic events. Confirm that primary KPI and tracked outcomes reflect your real goal.',
    );
  });

  it('does not flag an audience-growth account when engagement outcomes match the configured goal', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 9,
      },
      {
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversation Started',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'message' },
        count: 4,
      },
    ]);

    expect(buildAccountModeMismatchNote(interpretation, {
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    }, {
      revenue: 0,
      roas: 0,
    })).toBeNull();
  });

  it('does not flag mixed accounts when engagement is only part of the outcome mix', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'purchase',
        conversionLabel: 'Purchase',
        sourceLabel: 'Purchase',
        metadata: null,
        count: 4,
      },
      {
        conversionKey: 'add_to_cart',
        conversionLabel: 'Add to cart',
        sourceLabel: 'Add to cart',
        metadata: null,
        count: 4,
      },
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 3,
      },
    ]);

    expect(buildAccountModeMismatchNote(interpretation, {
      funnelType: 'directResponse',
      primaryKpi: 'purchase',
    }, {
      revenue: 0,
      roas: 0,
    })).toBeNull();
  });
});
