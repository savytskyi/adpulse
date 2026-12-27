import {
  buildConversionOutcomeCardContext,
  buildConversionOutcomeNarrativeLines,
  buildConversionOutcomeInterpretation,
  classifyConversionOutcome,
  formatOutcomeLabel,
} from '../../../modules/adPulse/adMetrics/conversionOutcomeInterpretation';

const conversionRow = (overrides: Partial<Parameters<typeof buildConversionOutcomeInterpretation>[0][number]>) => ({
  conversionKey: 'custom_event',
  conversionLabel: 'Custom Event',
  sourceLabel: 'Meta Pixel',
  metadata: null,
  count: 1,
  ...overrides,
});

describe('conversionOutcomeInterpretation', () => {
  it('humanizes technical outcome labels and uses a clear fallback for empty labels', () => {
    expect(formatOutcomeLabel('')).toBe('Unknown event');
    expect(formatOutcomeLabel('urn:li:conversion:leadFormSubmit')).toBe('Lead Form Submit');
    expect(formatOutcomeLabel('FB_CTA_CLICK')).toBe('FB CTA Click');
    expect(formatOutcomeLabel('---')).toBe('---');
  });

  it('classifies outcomes from explicit overrides, metadata, and low-signal patterns', () => {
    expect(classifyConversionOutcome(conversionRow({
      conversionKey: 'custom_checkout_started',
      conversionLabel: 'Mystery Step',
    }), {
      eventOverrides: {
        mystery_step: { category: 'secondary', priority: 8 },
      },
    })).toEqual(expect.objectContaining({
      category: 'secondary_intent_signal',
      categoryLabel: 'Secondary intent signal',
      priority: 8,
      qualityTier: 'unknown',
      strength: 'diagnostic',
    }));

    expect(classifyConversionOutcome(conversionRow({
      conversionKey: 'save_for_later',
      conversionLabel: 'Save For Later',
      metadata: { outcomeCategory: 'engagement' },
    }), {
      eventOverrides: {
        save_for_later: { category: 'primary_business_outcome', priority: 99 },
      },
    })).toEqual(expect.objectContaining({
      category: 'engagement_outcome',
      priority: 99,
    }));

    expect(classifyConversionOutcome(conversionRow({
      conversionKey: 'landing_page_view',
      conversionLabel: 'Landing Page View',
    }), {
      eventOverrides: {
        unrelated_event: { category: 'primary_business_outcome' },
      },
    })).toEqual(expect.objectContaining({
      category: 'negative_or_noisy_action',
      priority: 1,
    }));
  });

  it('returns no interpretation for empty, zero-count, or non-finite conversion totals', () => {
    expect(buildConversionOutcomeInterpretation([])).toBeNull();
    expect(buildConversionOutcomeInterpretation([
      conversionRow({ count: 0 }),
    ])).toBeNull();
    expect(buildConversionOutcomeInterpretation([
      conversionRow({ count: Number.POSITIVE_INFINITY }),
    ])).toBeNull();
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

  it('calls out business-heavy outcomes when softer intent signals are also present', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      conversionRow({ conversionKey: 'purchase', conversionLabel: 'Purchase', count: 7 }),
      conversionRow({ conversionKey: 'add_to_cart', conversionLabel: 'Add To Cart', count: 3 }),
    ]);

    expect(interpretation).toEqual(expect.objectContaining({
      dominantCategory: 'primary_business_outcome',
      dominantShare: 70,
      mode: 'business_heavy',
      hasSofterOutcomes: true,
    }));
    expect(buildConversionOutcomeNarrativeLines(interpretation)).toContain(
      'Primary tracked outcome is Purchase (hard conversion), with softer signals also in the mix.',
    );
  });

  it('warns when conversions are dominated by medium intent signals', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      conversionRow({ conversionKey: 'lead', conversionLabel: 'Lead', count: 6 }),
      conversionRow({ conversionKey: 'sign_up', conversionLabel: 'Sign Up', count: 2 }),
    ]);

    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Results are driven mainly by medium conversions such as leads, signups, or trials.',
      'Primary tracked outcome is Lead (medium conversion).',
      'These medium conversions sit earlier than purchases, so confirm they continue through to business goals.',
    ]);
    expect(buildConversionOutcomeCardContext(interpretation)).toBe(
      'Primary tracked outcome is Lead (medium conversion). These medium conversions sit earlier than purchases, so confirm they continue through to business goals.',
    );
  });

  it('warns when totals are dominated by low-signal actions', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      conversionRow({ conversionKey: 'landing_page_view', conversionLabel: 'Landing Page View', count: 10 }),
    ]);

    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Results are driven mainly by diagnostic conversions, not purchase-quality outcomes.',
      'Primary tracked outcome is Landing Page View (diagnostic event).',
      'These diagnostic events can be noisy, so do not treat them as purchase-quality conversions.',
    ]);
  });

  it('frames mixed non-hard outcomes differently for direct-response and audience-growth accounts', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      conversionRow({ conversionKey: 'lead', conversionLabel: 'Lead', count: 5 }),
      conversionRow({ conversionKey: 'post_save', conversionLabel: 'Post Save', count: 5 }),
    ]);

    expect(buildConversionOutcomeNarrativeLines(interpretation)).toEqual([
      'Tracked results are not purchase-quality; they mix medium, soft, or diagnostic signals.',
      'Primary tracked outcome is Lead (medium conversion).',
      'Read total conversions in context because non-hard conversions are carrying the volume.',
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
      'Tracked results are not purchase-quality; they mix medium, soft, or diagnostic signals.',
      'Primary tracked outcome is Lead (medium conversion).',
      'Read total conversions in context because non-hard conversions are carrying the volume, and that can still be valid for the selected KPI.',
    ]);
  });

  it('omits conversion outcome card context when there is no interpretation', () => {
    expect(buildConversionOutcomeCardContext(null)).toBeNull();
  });

  it('treats engagement-heavy delayed-monetization funnels as valid KPI progress when configured that way', () => {
    const interpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'post_save',
        conversionLabel: 'Post Save',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'post_save' },
        count: 10,
      },
      {
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversation Started',
        sourceLabel: 'Meta Pixel',
        metadata: { rawActionType: 'onsite_conversion.messaging_conversation_started_7d' },
        count: 4,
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
    })).toContain('These diagnostic engagement events match the selected primary KPI and can be read as valid success signals even when revenue lands later.');
  });
});
