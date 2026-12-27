import {
  buildMissingReportAccountMessage,
  filterReportMetricRowsForRequest,
  filterReportRowsForRequest,
  filterReportingAccountsForRequest,
  normalizeReportCampaignStatus,
} from './reportRequestFilters';

describe('reportRequestFilters', () => {
  it('filters reporting accounts by platform and account selection', () => {
    const accounts = [
      {
        externalAccountId: 'meta-1',
        platformConnection: { platform: 'META' },
      },
      {
        externalAccountId: 'google-1',
        platformConnection: { platform: 'GOOGLE' },
      },
    ];

    expect(filterReportingAccountsForRequest(accounts, { platform: 'google' })).toEqual([accounts[1]]);
    expect(filterReportingAccountsForRequest(accounts, { accountId: 'google-1' })).toEqual([accounts[1]]);
  });

  it('filters report rows by platform, account, and normalized status', () => {
    const rows = [
      { platform: 'meta', accountId: 'meta-1', status: 'ACTIVE' },
      { platform: 'google', accountId: 'google-1', status: 'LIMITED' },
      { platform: 'google', accountId: 'google-2', status: 'PAUSED' },
    ];

    expect(filterReportRowsForRequest(rows, { platform: 'google', status: 'enabled' })).toEqual([rows[1]]);
    expect(filterReportRowsForRequest(rows, { accountId: 'google-2' })).toEqual([rows[2]]);
  });

  it('keeps all statuses when requested and requires campaign ids to be present for campaign filters', () => {
    const rows = [
      { platform: 'google', accountId: 'google-1', campaignId: 'cmp-1', status: 'DELETED' },
      { platform: 'google', accountId: 'google-1', status: 'ACTIVE' },
      { platform: 'meta', accountId: 'meta-1', campaignId: 'cmp-2', status: 'UNKNOWN' },
    ];

    expect(filterReportRowsForRequest(rows, { status: 'all', platforms: ['google'] })).toEqual([rows[0], rows[1]]);
    expect(filterReportRowsForRequest(rows, { status: 'removed' })).toEqual([rows[0]]);
    expect(filterReportRowsForRequest(rows, { campaignIds: ['cmp-1', 'cmp-2'] })).toEqual([rows[0], rows[2]]);
  });

  it('supports multi-provider, multi-account, and campaign filters for audience growth vs spend', () => {
    const accounts = [
      {
        externalAccountId: 'meta-1',
        platformConnection: { platform: 'META' },
      },
      {
        externalAccountId: 'google-1',
        platformConnection: { platform: 'GOOGLE' },
      },
      {
        externalAccountId: 'linkedin-1',
        platformConnection: { platform: 'LINKEDIN' },
      },
    ];
    const rows = [
      { platform: 'meta', accountId: 'meta-1', campaignId: 'cmp-1', status: 'ACTIVE' },
      { platform: 'google', accountId: 'google-1', campaignId: 'cmp-2', status: 'LIMITED' },
      { platform: 'linkedin', accountId: 'linkedin-1', campaignId: 'cmp-3', status: 'PAUSED' },
    ];

    expect(filterReportingAccountsForRequest(accounts, { platforms: ['meta', 'google'], accountIds: ['google-1'] })).toEqual([accounts[1]]);
    expect(filterReportRowsForRequest(rows, { platforms: ['meta', 'google'], accountIds: ['google-1'], campaignIds: ['cmp-2'] })).toEqual([rows[1]]);
    expect(filterReportRowsForRequest([{ platform: 'meta', accountId: 'meta-1', status: 'ACTIVE' }], { campaignIds: ['cmp-1'] })).toEqual([]);
  });

  it('filters metric rows by campaign, account, status, and requested entity level', () => {
    const rows = [
      { platform: 'meta', accountId: 'act_123', campaignId: 'cmp-1', entityLevel: 'campaign', entityType: null, status: 'ACTIVE' },
      { platform: 'meta', accountId: '123', campaignId: 'cmp-1', entityLevel: 'subcampaign', entityType: 'meta_adset', status: 'ACTIVE' },
      { platform: 'meta', accountId: '123', campaignId: 'cmp-1', adSetId: 'adset-1', entityLevel: 'subcampaign', entityType: 'meta_ad', status: 'ACTIVE' },
      { platform: 'google', accountId: 'google-1', campaignId: 'cmp-2', entityLevel: 'campaign', entityType: null, status: 'PAUSED' },
    ] as any[];

    expect(filterReportMetricRowsForRequest(rows, { accountId: 'act_123', entityLevel: 'campaign' })).toEqual([rows[0]]);
    expect(filterReportMetricRowsForRequest(rows, { accountIds: ['act_123'], campaignId: 'cmp-1', entityLevel: 'ad' })).toEqual([rows[2]]);
    expect(filterReportMetricRowsForRequest(rows, { platforms: ['google'], status: 'paused', campaignIds: ['cmp-2'] })).toEqual([rows[3]]);
    expect(filterReportMetricRowsForRequest(rows, { platform: 'reddit' as any })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { accountIds: ['missing'] })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { campaignId: 'missing' })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { campaignIds: ['missing'] })).toEqual([]);
  });

  it('excludes metric rows outside the selected scope and treats adset detail as stored subcampaign rows', () => {
    const rows = [
      { platform: 'meta', accountId: 'meta-1', campaignId: 'cmp-1', entityLevel: 'campaign', entityType: null, status: 'ACTIVE' },
      { platform: 'meta', accountId: 'meta-1', campaignId: 'cmp-1', entityLevel: 'subcampaign', entityType: 'meta_adset', status: 'ACTIVE' },
      { platform: 'meta', accountId: 'meta-1', campaignId: 'cmp-1', entityLevel: 'subcampaign', entityType: 'meta_ad', status: 'ACTIVE' },
      { platform: 'google', accountId: 'google-1', campaignId: 'cmp-2', entityLevel: 'campaign', entityType: null, status: 'PAUSED' },
    ] as any[];

    expect(filterReportMetricRowsForRequest(rows, { platform: 'linkedin' })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { platforms: ['google'], accountId: 'missing' })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { accountIds: ['missing'] })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { campaignId: 'missing' })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { campaignIds: ['missing'] })).toEqual([]);
    expect(filterReportMetricRowsForRequest(rows, { entityLevel: 'adset' })).toEqual([rows[1], rows[2]]);
  });

  it('normalizes raw campaign statuses into reporting buckets', () => {
    expect(normalizeReportCampaignStatus('ACTIVE')).toBe('enabled');
    expect(normalizeReportCampaignStatus('LIMITED')).toBe('enabled');
    expect(normalizeReportCampaignStatus('PAUSED')).toBe('paused');
    expect(normalizeReportCampaignStatus('ARCHIVED')).toBe('removed');
    expect(normalizeReportCampaignStatus('eligible')).toBe('unknown');
    expect(normalizeReportCampaignStatus('')).toBe('unknown');
  });

  it('builds clear empty-filter error messages for live report endpoints', () => {
    expect(buildMissingReportAccountMessage({ accountId: 'google:1' })).toBe(
      'The selected ad account is no longer available for this report view. Clear the account filter and try again.',
    );
    expect(buildMissingReportAccountMessage({ platform: 'google' })).toBe(
      'No connected Google Ads accounts are available for this report view.',
    );
    expect(buildMissingReportAccountMessage({ accountIds: ['google:1'] })).toBe(
      'One or more selected ad accounts are no longer available for this report view. Clear the account filter and try again.',
    );
    expect(buildMissingReportAccountMessage({ platforms: ['meta'] })).toBe(
      'No connected Meta Ads accounts are available for this report view.',
    );
    expect(buildMissingReportAccountMessage({ platforms: ['meta', 'google'] })).toBe(
      'No connected ad accounts match the current report filters.',
    );
    expect(buildMissingReportAccountMessage({})).toBe(
      'No connected ad accounts match the current report filters.',
    );
  });
});
