import { describe, expect, it } from 'vitest';
import { buildReportAccountSelection } from './reportAccounts';
import { filterRowsByReportFilters, retainAvailableIds } from './reportPageFilters';
import type { CampaignRow } from './types';

function createRow(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Main account',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    status: 'ACTIVE',
    spend: 25,
    impressions: 1000,
    clicks: 50,
    ctr: 5,
    cpc: 0.5,
    cpm: 25,
    conversions: 3,
    cpa: 8.33,
    revenue: 80,
    roas: 3.2,
    deltas: {},
    ...overrides,
  };
}

describe('reportPageFilters', () => {
  it('filters rows by platform, account, and normalized status', () => {
    const rows = [
      createRow({ campaignId: 'match', platform: 'google', accountId: 'account-1', status: 'ACTIVE' }),
      createRow({ campaignId: 'wrong-platform', platform: 'meta', accountId: 'account-1', status: 'ACTIVE' }),
      createRow({ campaignId: 'wrong-account', platform: 'google', accountId: 'account-2', status: 'ACTIVE' }),
      createRow({ campaignId: 'wrong-status', platform: 'google', accountId: 'account-1', status: 'PAUSED' }),
    ];

    expect(filterRowsByReportFilters(
      rows,
      'google',
      buildReportAccountSelection('google', 'account-1'),
      'enabled',
    ).map((row) => row.campaignId)).toEqual(['match']);
  });

  it('keeps legacy account selection behavior through matchesReportAccountSelection', () => {
    const rows = [
      createRow({ campaignId: 'google-shared', platform: 'google', accountId: 'shared-account' }),
      createRow({ campaignId: 'meta-shared', platform: 'meta', accountId: 'shared-account' }),
      createRow({ campaignId: 'different', platform: 'google', accountId: 'other-account' }),
    ];

    expect(filterRowsByReportFilters(rows, 'all', 'shared-account', 'all').map((row) => row.campaignId)).toEqual([
      'google-shared',
      'meta-shared',
    ]);
    expect(filterRowsByReportFilters(rows, 'all', buildReportAccountSelection('meta', 'shared-account'), 'all').map((row) => row.campaignId)).toEqual([
      'meta-shared',
    ]);
  });

  it('preserves the current selected id array reference when all ids remain available', () => {
    const current = ['campaign-1', 'campaign-2'];

    expect(retainAvailableIds(current, new Set(['campaign-1', 'campaign-2', 'campaign-3']))).toBe(current);
  });

  it('returns only available selected ids when some ids are no longer available', () => {
    expect(retainAvailableIds(['campaign-1', 'campaign-2'], new Set(['campaign-2']))).toEqual(['campaign-2']);
  });
});
