import { describe, expect, it } from 'vitest';
import {
  applyReportFocusSearchParams,
  filterRowsByCampaignSelectionIds,
  parseReportFocusQuery,
  resolveReportFocus,
} from './reportFocus';
import type { CampaignRow } from './types';

const rows: CampaignRow[] = [
  {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Search',
    campaignId: 'campaign-1',
    campaignName: 'Retargeting',
    status: 'ENABLED',
    spend: 40,
    impressions: 1000,
    clicks: 100,
    ctr: 10,
    cpc: 0.4,
    cpm: 40,
    conversions: 10,
    cpa: 4,
    revenue: 120,
    roas: 3,
    deltas: {},
  },
  {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Search',
    campaignId: 'campaign-2',
    campaignName: 'Brand',
    status: 'ENABLED',
    spend: 20,
    impressions: 800,
    clicks: 40,
    ctr: 5,
    cpc: 0.5,
    cpm: 25,
    conversions: 2,
    cpa: 10,
    revenue: 30,
    roas: 1.5,
    deltas: {},
  },
];

describe('reportFocus', () => {
  it('parses valid campaign focus query params', () => {
    const searchParams = new URLSearchParams('focusEntityLevel=campaign&focusEntityId=campaign-1&focusEntityName=Retargeting');

    expect(parseReportFocusQuery(searchParams)).toEqual({
      campaignId: null,
      campaignName: null,
      entityId: 'campaign-1',
      entityLevel: 'campaign',
      entityName: 'Retargeting',
    });
  });

  it('ignores incomplete or unsupported focus query params', () => {
    expect(parseReportFocusQuery(new URLSearchParams('focusEntityLevel=campaign'))).toEqual({
      campaignId: null,
      campaignName: null,
      entityId: null,
      entityLevel: null,
      entityName: null,
    });

    expect(parseReportFocusQuery(new URLSearchParams('focusEntityLevel=account&focusEntityId=account-1'))).toEqual({
      campaignId: null,
      campaignName: null,
      entityId: null,
      entityLevel: null,
      entityName: null,
    });
  });

  it('resolves a campaign focus into scoped campaign selection ids', () => {
    expect(resolveReportFocus(rows, {
      campaignId: null,
      campaignName: null,
      entityId: 'campaign-1',
      entityLevel: 'campaign',
      entityName: 'Retargeting',
    })).toEqual({
      campaignSelectionIds: ['google:account-1:campaign-1'],
      label: 'Retargeting',
      note: 'Reports is focused on this campaign so the summary, charts, diagnostics, and table stay aligned with the selected insight.',
      state: 'campaign',
    });
  });

  it('keeps unsupported ad set focus honest', () => {
    expect(resolveReportFocus(rows, {
      campaignId: null,
      campaignName: null,
      entityId: 'adset-1',
      entityLevel: 'adset',
      entityName: 'Warm audience',
    })).toEqual({
      campaignSelectionIds: [],
      label: 'Warm audience',
      note: 'This insight points to a lower-level entity. Reports keeps the main charts at campaign scope and adds lower-level details above when live breakdown data is available.',
      state: 'unsupported',
    });
  });

  it('narrows lower-level focus to the related campaign when the link includes one', () => {
    expect(resolveReportFocus(rows, {
      campaignId: 'campaign-1',
      campaignName: 'Retargeting',
      entityId: 'adset-1',
      entityLevel: 'adset',
      entityName: 'Warm audience',
    })).toEqual({
      campaignSelectionIds: ['google:account-1:campaign-1'],
      label: 'Warm audience',
      note: 'Reports is narrowed to Retargeting for the campaign-level charts. When live lower-level data is available, the selected ad set also gets its own detail panel above.',
      state: 'campaign_fallback',
    });
  });

  it('keeps the broader report visible when a campaign cannot be isolated', () => {
    expect(resolveReportFocus(rows, {
      campaignId: null,
      campaignName: null,
      entityId: 'missing-campaign',
      entityLevel: 'campaign',
      entityName: 'Missing campaign',
    })).toEqual({
      campaignSelectionIds: [],
      label: 'Missing campaign',
      note: 'Reports could not isolate this campaign in the current data, so the broader account view is still visible.',
      state: 'unresolved',
    });
  });

  it('filters rows by selected campaign ids only when focus is active', () => {
    expect(filterRowsByCampaignSelectionIds(rows, ['google:account-1:campaign-1']).map((row) => row.campaignName)).toEqual(['Retargeting']);
    expect(filterRowsByCampaignSelectionIds(rows, []).map((row) => row.campaignName)).toEqual(['Retargeting', 'Brand']);
  });

  it('writes only valid focus params back into the URL state', () => {
    const searchParams = new URLSearchParams('startDate=2026-04-10&focusEntityLevel=campaign&focusEntityId=old');

    applyReportFocusSearchParams(searchParams, {
      campaignId: 'campaign-1',
      campaignName: 'Retargeting',
      entityId: 'adset-1',
      entityLevel: 'adset',
      entityName: 'Warm audience',
    });

    expect(searchParams.toString()).toBe(
      'startDate=2026-04-10&focusEntityLevel=adset&focusEntityId=adset-1&focusEntityName=Warm+audience&focusCampaignId=campaign-1&focusCampaignName=Retargeting',
    );

    applyReportFocusSearchParams(searchParams, {
      campaignId: null,
      campaignName: null,
      entityId: null,
      entityLevel: null,
      entityName: null,
    });

    expect(searchParams.toString()).toBe('startDate=2026-04-10');
  });
});
