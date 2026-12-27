import { describe, expect, it } from 'vitest';
import {
  buildDeliveryPreviewNote,
  buildReportScopeLabel,
  getMetricDeltaDirection,
  hasSummaryData,
} from './reportPagePresentation';

describe('reportPagePresentation helpers', () => {
  it('classifies delta directions by metric', () => {
    expect(getMetricDeltaDirection('cpa')).toBe('lower_is_better');
    expect(getMetricDeltaDirection('spend')).toBe('directional');
    expect(getMetricDeltaDirection('roas')).toBe('higher_is_better');
  });

  it('detects whether summary data is present', () => {
    expect(hasSummaryData({ spend: 0, revenue: null, impressions: 0, clicks: 0, conversions: null })).toBe(false);
    expect(hasSummaryData({ spend: 0, revenue: null, impressions: 0, clicks: 0, conversions: 1 })).toBe(true);
  });

  it('builds scope labels for focused and filtered reports', () => {
    expect(buildReportScopeLabel({ hasCampaignFocus: true, selectedAccountId: 'all', selectedPlatform: 'all', selectedStatus: 'all' })).toBe('Selected campaign');
    expect(buildReportScopeLabel({ hasCampaignFocus: false, selectedAccountId: 'acct-1', selectedPlatform: 'all', selectedStatus: 'all' })).toBe('Filtered reporting scope');
    expect(buildReportScopeLabel({ hasCampaignFocus: false, selectedAccountId: 'all', selectedPlatform: 'all', selectedStatus: 'all' })).toBe('Full reporting scope');
  });

  it('describes the selected date range or an existing saved preview', () => {
    expect(buildDeliveryPreviewNote({
      selectedRun: null,
      selectedRunMatchesSelectedRange: false,
    })).toBe('Generate a preview to save the selected date range.');

    expect(buildDeliveryPreviewNote({
      selectedRun: {
        periodStart: '2026-04-10T00:00:00.000Z',
        periodEnd: '2026-04-12T23:59:59.999Z',
      } as never,
      selectedRunMatchesSelectedRange: true,
    })).toBe('This preview shows the saved run for the selected date range.');
  });
});
