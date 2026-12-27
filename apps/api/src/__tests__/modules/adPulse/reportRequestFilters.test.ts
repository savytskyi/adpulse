import { percentChange } from '../../../modules/adPulse/money/percentChange';
import { filterReportingAccountsForRequest, isNarrowedReportRequest, normalizeReportCampaignStatus } from '../../../modules/adPulse/reportContract/reportRequestFilters';
import { buildAccountScopeKey, parseAccountScopeKey } from '../../../modules/adPulse/adMetrics/scopeKeys';

const account = (platform: string, externalAccountId: string) => ({ externalAccountId, platformConnection: { platform } });
const accounts = [account('GOOGLE', '1'), account('GOOGLE', '2'), account('META', 'act_1'), account('META', 'act_2')];
const names = (filters: Parameters<typeof filterReportingAccountsForRequest>[1]) => filterReportingAccountsForRequest(accounts as any, filters)
  .map((item: any) => `${item.platformConnection.platform}:${item.externalAccountId}`);

describe('exact account pairs', () => {
  it('selects only the named pairs, not every combination of their parts', () => {
    expect(names({ accountScopeKeys: ['google:1', 'meta:2'] })).toEqual(['GOOGLE:1', 'META:act_2']);
    expect(names({ accountScopeKeys: ['google:1', 'meta:act_2'], platforms: ['google', 'meta'], accountIds: ['1', '2'] })).toEqual(['GOOGLE:1', 'META:act_2']);
  });

  it('refuses a bare ID that exists on two platforms and accepts it with a platform', () => {
    expect(() => names({ accountId: '1' })).toThrow('more than one platform');
    expect(() => names({ accountIds: ['2'], platforms: ['google', 'meta'] })).toThrow('more than one platform');
    expect(names({ accountId: '1', platform: 'meta' })).toEqual(['META:act_1']);
  });

  it('selects nothing for an empty or unreadable list and counts it as a filter', () => {
    expect(names({ accountScopeKeys: [] })).toEqual([]);
    expect(names({ accountScopeKeys: ['1', 'unknown:1', 'google:'] })).toEqual([]);
    expect(isNarrowedReportRequest({ accountScopeKeys: ['google:1'] })).toBe(true);
    expect(buildAccountScopeKey(parseAccountScopeKey('META:act_7')!)).toBe('meta:7');
  });
});

it.each([
  ['ACTIVE', 'enabled'], ['ENABLED', 'enabled'], ['CAMPAIGN_STATUS_ENABLE', 'enabled'], ['LIMITED', 'enabled'],
  ['INACTIVE', 'paused'], ['PAUSED', 'paused'], ['CAMPAIGN_STATUS_DISABLE', 'paused'], ['CAMPAIGN_PAUSED', 'paused'], ['NOT_ACTIVE', 'paused'],
  ['ARCHIVED', 'removed'], ['REMOVED', 'removed'], ['CAMPAIGN_STATUS_DELETE', 'removed'],
  ['PENDING_REVIEW', 'unknown'], ['COMPLETED', 'unknown'], ['DRAFT', 'unknown'], ['', 'unknown'],
])('classifies the provider status %s as %s', (status, expected) => {
  expect(normalizeReportCampaignStatus(status)).toBe(expected);
});

it.each([
  [120, 100, 20], [0, 0, 0], [5, 0, null], [null, 100, null], [100, null, null], [-50, -100, 50], [-150, -100, -50], [50, -100, 150],
])('changes from %s against %s by %s', (current, previous, expected) => {
  expect(percentChange(current, previous)).toBe(expected);
});
