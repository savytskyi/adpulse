import {
  buildPlatformAccountIdAliases,
  normalizePlatformAccountId,
  normalizeProviderAdAccount,
  platformAccountIdsMatch,
  platformToDb,
} from '../../../modules/adPulse/adMetrics/accountIds';

describe('accountIds', () => {
  it('normalizes Meta account ids by stripping the act_ prefix', () => {
    expect(normalizePlatformAccountId('meta', 'act_123')).toBe('123');
    expect(normalizePlatformAccountId('META', 'act_123')).toBe('123');
    expect(normalizePlatformAccountId('meta', '123')).toBe('123');
  });

  it('keeps non-Meta account ids unchanged', () => {
    expect(normalizePlatformAccountId('google', 'customers/123')).toBe('customers/123');
    expect(normalizePlatformAccountId('LINKEDIN', 'urn:li:sponsoredAccount:123')).toBe('urn:li:sponsoredAccount:123');
  });

  it('builds both normalized and legacy aliases for Meta account ids', () => {
    expect(buildPlatformAccountIdAliases('meta', 'act_123')).toEqual(['123', 'act_123']);
    expect(buildPlatformAccountIdAliases('META', '123')).toEqual(['123', 'act_123']);
  });

  it('normalizes provider ad accounts for Meta', () => {
    expect(normalizeProviderAdAccount('meta', {
      accountId: 'act_123',
      accountName: 'Meta Main',
      currency: 'EUR',
      timezone: 'UTC',
      metadata: null,
    })).toEqual(expect.objectContaining({ accountId: '123' }));
  });

  it('compares account ids using platform normalization', () => {
    expect(platformAccountIdsMatch('meta', 'act_123', '123')).toBe(true);
    expect(platformAccountIdsMatch('google', '123', '123')).toBe(true);
    expect(platformAccountIdsMatch('meta', 'act_123', '456')).toBe(false);
  });

  it('converts supported platforms back to db values', () => {
    expect(platformToDb('meta')).toBe('META');
    expect(platformToDb('META')).toBe('META');
  });
});
