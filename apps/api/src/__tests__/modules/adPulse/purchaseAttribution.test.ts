import { MoneyDecimal } from '../../../modules/adPulse/money/paymentMoney';
import { calculatePurchaseAttributionModels, selectPurchaseAttribution } from '../../../modules/adPulse/attribution/purchaseAttribution';

describe('purchaseAttribution', () => {
  it('returns no attribution when no eligible touches exist', () => {
    expect(selectPurchaseAttribution({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      touches: [],
    })).toEqual({
      touchId: null,
      method: null,
      confidence: null,
    });
  });

  it('prefers the most recent community-linked touch when present', () => {
    expect(selectPurchaseAttribution({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      touches: [
        { id: 'touch-1', occurredAt: '2026-04-01T12:00:00.000Z', campaign: 'spring' },
        { id: 'touch-2', occurredAt: '2026-04-05T12:00:00.000Z', gclid: 'gclid-123' },
      ],
      communityEvents: [
        { occurredAt: '2026-04-10T08:00:00.000Z', attributionTouchId: 'touch-1' },
      ],
    })).toEqual({
      touchId: 'touch-1',
      method: 'community_touch',
      confidence: 0.7,
    });
  });

  it('falls back to the newest direct touch when no community evidence exists', () => {
    expect(selectPurchaseAttribution({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      touches: [
        { id: 'touch-1', occurredAt: '2026-04-09T10:00:00.000Z', campaign: 'warmup' },
        { id: 'touch-2', occurredAt: '2026-04-10T09:00:00.000Z', gclid: 'gclid-123' },
      ],
    })).toEqual({
      touchId: 'touch-2',
      method: 'direct_touch',
      confidence: 0.9,
    });
  });

  it('marks weak attribution methods and caps confidence', () => {
    expect(selectPurchaseAttribution({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      touches: [
        {
          id: 'touch-weak',
          occurredAt: '2026-04-10T09:00:00.000Z',
          gclid: 'gclid-123',
          matchType: 'weak',
          matchConfidence: 0.42,
        },
      ],
    })).toEqual({
      touchId: 'touch-weak',
      method: 'weak_direct_touch',
      confidence: 0.42,
    });
  });

  it('ignores touches outside the lookback window', () => {
    expect(selectPurchaseAttribution({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      lookbackDays: 7,
      touches: [
        { id: 'touch-1', occurredAt: '2026-03-20T12:00:00.000Z', gclid: 'gclid-123' },
      ],
    })).toEqual({
      touchId: null,
      method: null,
      confidence: null,
    });
  });

  it('calculates first-touch, last-touch, linear, and community-aware model credits', () => {
    const result = calculatePurchaseAttributionModels({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      amount: 120,
      touches: [
        { id: 'touch-first', occurredAt: '2026-04-01T12:00:00.000Z', campaign: 'intro' },
        { id: 'touch-middle', occurredAt: '2026-04-05T12:00:00.000Z', gclid: 'gclid-123' },
        { id: 'touch-last', occurredAt: '2026-04-10T12:00:00.000Z', campaign: 'retargeting' },
      ],
      communityEvents: [
        { occurredAt: '2026-04-09T08:00:00.000Z', attributionTouchId: 'touch-middle' },
      ],
    });

    expect(result.primary).toEqual({ touchId: 'touch-middle', method: 'community_touch', confidence: 0.98 });
    expect(result.models.first_touch).toEqual(expect.objectContaining({ touchId: 'touch-first', method: 'first_touch' }));
    expect(result.models.last_touch).toEqual(expect.objectContaining({ touchId: 'touch-last', method: 'last_touch' }));
    expect(result.models.linear).toEqual(expect.objectContaining({ touchId: null, method: 'linear' }));
    expect(result.models.linear.credits).toEqual([
      expect.objectContaining({ model: 'linear', touchId: 'touch-first', credit: 1 / 3, revenueCredit: new MoneyDecimal(40) }),
      expect.objectContaining({ model: 'linear', touchId: 'touch-middle', credit: 1 / 3, revenueCredit: new MoneyDecimal(40) }),
      expect.objectContaining({ model: 'linear', touchId: 'touch-last', credit: 1 / 3, revenueCredit: new MoneyDecimal(40) }),
    ]);
    expect(result.credits).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: 'community_aware', touchId: 'touch-middle', revenueCredit: new MoneyDecimal(120) }),
      expect.objectContaining({ model: 'first_touch', touchId: 'touch-first', revenueCredit: new MoneyDecimal(120) }),
      expect.objectContaining({ model: 'last_touch', touchId: 'touch-last', revenueCredit: new MoneyDecimal(120) }),
    ]));
  });

  it('carries the community event id into community-aware credits', () => {
    const result = calculatePurchaseAttributionModels({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      amount: 50,
      touches: [
        { id: 'touch-1', occurredAt: '2026-04-05T12:00:00.000Z', campaign: 'spring' },
      ],
      communityEvents: [
        { id: 'event-community-1', occurredAt: '2026-04-09T08:00:00.000Z', attributionTouchId: 'touch-1' },
      ],
    });

    expect(result.models.community_aware.credits).toEqual([
      expect.objectContaining({
        model: 'community_aware',
        touchId: 'touch-1',
        communityEventId: 'event-community-1',
        revenueCredit: new MoneyDecimal(50),
      }),
    ]);
  });

  it('returns empty model credits when no touch is eligible', () => {
    const result = calculatePurchaseAttributionModels({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      amount: 120,
      touches: [
        { id: 'touch-old', occurredAt: '2026-01-01T12:00:00.000Z', gclid: 'gclid-123' },
      ],
    });

    expect(result.primary).toEqual({ touchId: null, method: null, confidence: null });
    expect(result.credits).toEqual([]);
    expect(result.models.linear.credits).toEqual([]);
  });

  it('uses higher-confidence touches to break same-time first-touch ties', () => {
    const result = calculatePurchaseAttributionModels({
      purchaseOccurredAt: '2026-04-11T12:00:00.000Z',
      amount: 100,
      touches: [
        { id: 'touch-campaign', occurredAt: '2026-04-01T12:00:00.000Z', campaign: 'brand' },
        { id: 'touch-click', occurredAt: '2026-04-01T12:00:00.000Z', gclid: 'gclid-123' },
      ],
    });

    expect(result.models.first_touch.touchId).toBe('touch-click');
    expect(result.models.linear.credits.map((credit) => credit.touchId)).toEqual(['touch-click', 'touch-campaign']);
  });
});
