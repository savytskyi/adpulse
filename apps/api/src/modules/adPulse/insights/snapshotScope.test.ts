import { buildInsightSnapshotScopeKey } from './snapshotScope';

describe('buildInsightSnapshotScopeKey', () => {
  it('returns the versioned base key when no filters are present', () => {
    expect(buildInsightSnapshotScopeKey()).toBe('v3');
  });

  it('normalizes and sorts each filter group', () => {
    expect(buildInsightSnapshotScopeKey({
      accountIds: [' account-2 ', 'account-1', 'account-2'],
      accountScopeKeys: ['google:2', 'meta:1', 'google:2'],
      platforms: ['meta', 'google', 'meta'],
    })).toBe('v3|account:account-1,account-2|scope:google:2,meta:1|platform:google,meta');
  });

  it('includes singular values alongside plural values', () => {
    expect(buildInsightSnapshotScopeKey({
      accountId: 'account-3',
      platform: 'linkedin',
    })).toBe('v3|account:account-3|platform:linkedin');
  });
});
