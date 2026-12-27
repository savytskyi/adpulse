import { describe, expect, it } from 'vitest';
import { buildReportUrlSearch } from './reportUrlState';

describe('buildReportUrlSearch', () => {
  it('keeps the URL minimal when only the date range is active', () => {
    expect(buildReportUrlSearch({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      selectedPlatform: 'all',
      selectedAccountId: 'all',
      selectedStatus: 'all',
      searchQuery: '   ',
      focus: {
        campaignId: null,
        campaignName: null,
        entityId: null,
        entityLevel: null,
        entityName: null,
      },
    })).toBe('?startDate=2026-04-10&endDate=2026-04-12');
  });

  it('includes filters, trimmed search, and focus params when present', () => {
    expect(buildReportUrlSearch({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      audienceCalculationMode: 'net_growth',
      attributionModel: 'community_aware',
      runId: 'run-42',
      selectedPlatform: 'google',
      selectedAccountId: 'google:account-1',
      selectedStatus: 'paused',
      searchQuery: '  branded search  ',
      focus: {
        campaignId: 'campaign-1',
        campaignName: 'Brand Search',
        entityId: 'adset-1',
        entityLevel: 'adset',
        entityName: 'US exact',
      },
    })).toBe(
      '?startDate=2026-04-10&endDate=2026-04-12&selectedPlatform=google&selectedAccountId=google%3Aaccount-1&selectedStatus=paused&searchQuery=branded+search&audienceCalc=net_growth&attributionModel=community_aware&runId=run-42&focusEntityLevel=adset&focusEntityId=adset-1&focusEntityName=US+exact&focusCampaignId=campaign-1&focusCampaignName=Brand+Search',
    );
  });
});
