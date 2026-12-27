import { describe, expect, it } from 'vitest';
import {
  getHourlyFailedPlatforms,
  getVisibleFailedHourlyPlatforms,
  getVisibleUnsupportedHourlyPlatforms,
  hasLiveAnalyticsResponse,
  resolveReportHourlyAvailabilityStatus,
  resolveHourlySectionState,
  resolveSectionState,
} from './reportAvailability';
import type { CampaignRow } from './types';

describe('reportAvailability', () => {
  const analyticsRows: CampaignRow[] = [
    {
      platform: 'google',
      accountId: 'google-1',
      accountName: 'Google Search',
      campaignId: 'camp-1',
      campaignName: 'Search',
      status: 'ENABLED',
      spend: 12,
      impressions: 100,
      clicks: 8,
      ctr: 8,
      cpc: 1.5,
      cpm: 120,
      conversions: 1,
      cpa: 12,
      revenue: 20,
      roas: 1.67,
      deltas: {},
    },
    {
      platform: 'linkedin',
      accountId: 'linkedin-1',
      accountName: 'LinkedIn Demand Gen',
      campaignId: 'camp-2',
      campaignName: 'Demand Gen',
      status: 'ACTIVE',
      spend: 7,
      impressions: 80,
      clicks: 4,
      ctr: 5,
      cpc: 1.75,
      cpm: 87.5,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: 0,
      deltas: {},
    },
  ];

  it('keeps the generic section-state behavior intact', () => {
    expect(resolveSectionState({ loading: true, available: false, hasData: false })).toBe('loading');
    expect(resolveSectionState({ loading: false, available: false, hasData: false })).toBe('unavailable');
    expect(resolveSectionState({ loading: false, available: true, hasData: false })).toBe('no_data');
    expect(resolveSectionState({ loading: false, available: true, hasData: true })).toBe('ready');
  });

  it('treats any successful live analytics response as live analytics being available', () => {
    expect(hasLiveAnalyticsResponse({
      trend: null,
      summary: null,
      distribution: null,
      hourly: null,
    })).toBe(false);

    expect(hasLiveAnalyticsResponse({
      trend: null,
      summary: {
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        summary: { spend: 12, revenue: 24, roas: 2, conversions: 2, impressions: 100, clicks: 8, ctr: 8, cpc: 1.5, cpa: 6 },
        comparison: null,
      },
      distribution: null,
      hourly: null,
    })).toBe(true);
  });

  it('filters unsupported hourly platforms to the selected account platform', () => {
    expect(getVisibleUnsupportedHourlyPlatforms({
      analyticsRows,
      selectedAccount: 'linkedin:linkedin-1',
      selectedPlatform: 'all',
      unsupportedPlatforms: ['linkedin', 'reddit'],
    })).toEqual(['linkedin']);
  });

  it('keeps unsupported hourly messaging available for account selections even when trend rows are unavailable', () => {
    expect(getVisibleUnsupportedHourlyPlatforms({
      analyticsRows: [],
      selectedAccount: 'linkedin:linkedin-1',
      selectedPlatform: 'all',
      unsupportedPlatforms: ['linkedin', 'reddit'],
    })).toEqual(['linkedin']);
  });

  it('filters unsupported hourly platforms to the selected platform when no account is selected', () => {
    expect(getVisibleUnsupportedHourlyPlatforms({
      analyticsRows,
      selectedAccount: 'all',
      selectedPlatform: 'linkedin',
      unsupportedPlatforms: ['linkedin', 'reddit'],
    })).toEqual(['linkedin']);
  });

  it('exposes temporary-failure platforms from the backend response', () => {
    expect(getHourlyFailedPlatforms({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      cells: [],
      unsupportedPlatforms: [],
      availability: {
        status: 'temporary_failure',
        failedPlatforms: ['reddit'],
      },
    })).toEqual(['reddit']);
  });

  it('filters failed hourly platforms to the selected account platform', () => {
    expect(getVisibleFailedHourlyPlatforms({
      analyticsRows,
      selectedAccount: 'linkedin:linkedin-1',
      selectedPlatform: 'all',
      failedPlatforms: ['linkedin', 'reddit'],
    })).toEqual(['linkedin']);
  });

  it('derives legacy hourly availability when the response has no explicit availability field', () => {
    expect(resolveReportHourlyAvailabilityStatus({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      cells: [],
      unsupportedPlatforms: ['linkedin'],
    })).toBe('unsupported');
  });

  it('marks hourly sections as not supported when the current selection is unsupported', () => {
    expect(resolveHourlySectionState({
      availabilityStatus: 'unsupported',
      loading: false,
      hasHourlyResponse: true,
      hasData: false,
      hasUnexpectedError: false,
    })).toBe('not_supported');
  });

  it('marks hourly sections as temporary failures when the provider fetch failed', () => {
    expect(resolveHourlySectionState({
      availabilityStatus: 'temporary_failure',
      loading: false,
      hasHourlyResponse: true,
      hasData: false,
      hasUnexpectedError: false,
    })).toBe('temporary_failure');
  });

  it('falls back to no-data only when hourly support exists but no rows were returned', () => {
    expect(resolveHourlySectionState({
      availabilityStatus: 'no_data',
      loading: false,
      hasHourlyResponse: true,
      hasData: false,
      hasUnexpectedError: false,
    })).toBe('no_data');
  });

  it('treats request-level failures as unexpected hourly errors', () => {
    expect(resolveHourlySectionState({
      availabilityStatus: null,
      loading: false,
      hasHourlyResponse: false,
      hasData: false,
      hasUnexpectedError: true,
    })).toBe('unexpected_error');
  });
});
