import { readRecurrenceEvidence } from '../../../modules/adPulse/payments/paymentDailyAggregationService';

describe('what a source says about a renewal', () => {
  it.each([
    [{ rawPayload: { invoice: { billing_reason: 'subscription_cycle' } } }, 'recurring'],
    [{ metadata: { eventType: 'renewal' } }, 'recurring'],
    [{ rawPayload: { invoice: { billing_reason: 'subscription_create' } } }, 'new'],
    // A plan change is neither.
    [{ rawPayload: { invoice: { billing_reason: 'subscription_update' } } }, null],
    [{ metadata: { eventType: 'purchase' } }, null],
    [{}, null],
  ])('reads %j as %s', (payment, expected) => {
    expect(readRecurrenceEvidence({ metadata: null, rawPayload: null, ...payment })).toBe(expected);
  });
});
