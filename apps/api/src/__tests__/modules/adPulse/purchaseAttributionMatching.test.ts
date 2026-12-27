import { buildWeakPurchaseAttributionTouchConditions } from '../../../modules/adPulse/attribution/purchaseAttributionMatching';

describe('matching a purchase to earlier touches by name', () => {
  it('compares the exact campaign name, so spring_sale never takes the touches of spring-sale', () => {
    const conditions = buildWeakPurchaseAttributionTouchConditions({ metadata: { utm_source: 'instagram', utm_campaign: 'spring_sale_50%' } });

    // PostgreSQL reads an unescaped _ or % as a wildcard.
    expect(JSON.stringify(conditions)).toContain(JSON.stringify({ equals: 'spring\\_sale\\_50\\%', mode: 'insensitive' }));
  });
});
