import { describe, expect, it } from 'vitest';
import * as api from '../../../api/src/modules/adPulse/adMetrics/conversionOutcomeInterpretation';
import * as web from './conversionOutcomeInterpretation';

const event = {
  conversionKey: 'opaque',
  conversionLabel: 'Imported event',
  sourceLabel: 'Offline',
  count: 1.25,
  metadata: null,
};

describe('conversion outcome policy across report runtimes', () => {
  it('honors stored quality and metadata category before matching rules and overrides', () => {
    const row = {
      ...event,
      conversionLabel: 'Purchase',
      conversionQualityTier: 'profile_visit' as const,
      metadata: { outcomeCategory: 'secondary_intent_signal', qualityTier: 'purchase' },
    };
    const options = { eventOverrides: { opaque: { qualityTier: 'lead' as const, priority: 12 } } };
    expect(web.classifyConversionOutcome(row, options)).toEqual(api.classifyConversionOutcome(row, options));
    expect(web.classifyConversionOutcome(row, options)).toMatchObject({
      category: 'secondary_intent_signal',
      qualityTier: 'profile_visit',
      strength: 'soft',
      priority: 12,
    });
  });

  it('preserves fractional grouping, tie priority, and scheduled narrative for the same input', () => {
    const purchase = { ...event, conversionLabel: 'Purchase' };
    const rows = [
      { ...event, conversionLabel: 'Post save', count: 2.5 },
      purchase,
      { ...purchase, conversionLabel: ' purchase ' },
      { ...event, conversionLabel: 'Sign up', count: 0 },
    ];
    const apiResult = api.buildConversionOutcomeInterpretation(rows);
    const webResult = web.buildConversionOutcomeInterpretation(rows);

    expect(webResult).toEqual(apiResult);
    expect(webResult).toMatchObject({
      totalCount: 5,
      mode: 'mixed',
      dominantShare: 50,
      primaryTrackedOutcome: { label: 'Purchase', count: 2.5, strength: 'hard' },
    });
    expect(web.buildConversionOutcomeNarrativeLines(webResult)).toEqual(api.buildConversionOutcomeNarrativeLines(apiResult));
    expect(web.buildConversionOutcomeCardContext(webResult)).toEqual(api.buildConversionOutcomeCardContext(apiResult));
  });
});
