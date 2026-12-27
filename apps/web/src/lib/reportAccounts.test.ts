import { describe, expect, it } from 'vitest';
import {
  buildFallbackReportAccountOptions,
  buildReportAccountOptionsFromRows,
  buildReportAccountSelection,
  matchesReportAccountSelection,
  parseReportAccountSelection,
  resolveReportAccountScope,
  resolveReportRequestAccountFilters,
  resolveReportRequestAccountSelection,
} from './reportAccounts';
import type { CampaignRow, IntegrationItem } from './types';

describe('reportAccounts', () => {
  it('resolves legacy account IDs for the current connections and preserves explicit saved-run scope', () => {
    const integrations: IntegrationItem[] = [
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['shared-1'], accounts: [
        { id: 'database-id', externalAccountId: 'shared-1', name: 'Meta', currency: 'USD', timezone: 'UTC', isSelected: true },
      ] },
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['shared-1'], accounts: [
        { id: 'google-id', externalAccountId: 'shared-1', name: 'Search', currency: 'USD', timezone: 'UTC', isSelected: true },
      ] },
    ];
    expect(resolveReportAccountScope({ platform: 'meta', selections: ['shared-1'], integrations, historical: false }))
      .toMatchObject({ selectedAccountId: 'meta:shared-1', request: { platform: 'meta', accountId: 'shared-1' } });
    expect(resolveReportAccountScope({ platform: 'all', selections: ['shared-1'], integrations, historical: false }).request).toEqual({});
    expect(resolveReportAccountScope({ platform: 'meta', selections: ['meta:old'], integrations, historical: true }).request)
      .toEqual({ platform: 'meta', accountId: 'old' });
    expect(resolveReportAccountScope({ platform: 'meta', selections: ['meta:old'], integrations: [], historical: false }).request).toEqual({});
  });
  const rows: CampaignRow[] = [
    {
      platform: 'google',
      accountId: 'shared-1',
      accountName: 'Shared Search',
      campaignId: 'google-campaign',
      campaignName: 'Google campaign',
      status: 'ENABLED',
      spend: 10,
      impressions: 100,
      clicks: 10,
      ctr: 10,
      cpc: 1,
      cpm: 100,
      conversions: 1,
      cpa: 10,
      revenue: 20,
      roas: 2,
      deltas: {},
    },
    {
      platform: 'meta',
      accountId: 'shared-1',
      accountName: 'Shared Search',
      campaignId: 'meta-campaign',
      campaignName: 'Meta campaign',
      status: 'ACTIVE',
      spend: 5,
      impressions: 80,
      clicks: 4,
      ctr: 5,
      cpc: 1.25,
      cpm: 62.5,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: 0,
      deltas: {},
    },
  ];

  it('builds and parses composite account selections', () => {
    const selection = buildReportAccountSelection('google', 'acct-1');

    expect(selection).toBe('google:acct-1');
    expect(parseReportAccountSelection(selection)).toEqual({ accountId: 'acct-1', platform: 'google' });
  });

  it('keeps legacy plain account ids readable for persisted state', () => {
    expect(parseReportAccountSelection('acct-legacy')).toEqual({ accountId: 'acct-legacy', platform: null });
  });

  it('resolves request filters from a selected account even when the platform filter is all', () => {
    expect(resolveReportRequestAccountSelection('all', 'meta:acct-1')).toEqual({ accountId: 'acct-1', platform: 'meta' });
    expect(resolveReportRequestAccountSelection('google', 'all')).toEqual({ accountId: null, platform: 'google' });
  });

  it('matches rows against composite account selections without collisions', () => {
    expect(matchesReportAccountSelection(rows[0], 'google:shared-1')).toBe(true);
    expect(matchesReportAccountSelection(rows[1], 'google:shared-1')).toBe(false);
  });

  it('builds account options from live rows without merging duplicate ids across platforms', () => {
    expect(buildReportAccountOptionsFromRows(rows, 'all')).toEqual([
      expect.objectContaining({ value: 'google:shared-1', label: 'Shared Search (Google)' }),
      expect.objectContaining({ value: 'meta:shared-1', label: 'Shared Search (Meta)' }),
    ]);
  });

  it('builds fallback account options from integrations without merging duplicate ids across platforms', () => {
    const integrations: IntegrationItem[] = [
      {
        platform: 'google',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: ['row-1'],
        accounts: [{ id: 'row-1', externalAccountId: 'shared-1', name: 'Shared Search', isSelected: true, currency: 'USD', timezone: 'UTC' }],
      },
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: ['row-2'],
        accounts: [{ id: 'row-2', externalAccountId: 'shared-1', name: 'Shared Search', isSelected: true, currency: 'USD', timezone: 'UTC' }],
      },
      {
        platform: 'telegram',
        status: 'CONNECTED',
        accountCount: 0,
        selectedAccountIds: [],
        accounts: [],
        enabled: true,
      },
    ];

    expect(buildFallbackReportAccountOptions(integrations, 'all')).toEqual([
      expect.objectContaining({ value: 'google:shared-1', label: 'Shared Search (Google)' }),
      expect.objectContaining({ value: 'meta:shared-1', label: 'Shared Search (Meta)' }),
    ]);
  });

  it('sends several accounts as exact pairs', () => {
    expect(resolveReportRequestAccountFilters('all', ['google:1', 'meta:2', 'google:1'])).toEqual({
      platforms: ['google', 'meta'],
      accountIds: ['1', '2'],
      accountScopeKeys: ['google:1', 'meta:2'],
    });
    expect(resolveReportRequestAccountFilters('all', ['google:1'])).toEqual({ platform: 'google', accountId: '1' });
  });
});
