import { validateReportDateRange } from '../../lib/reportDateRange';
import { addUtcDays, formatInputDate } from '../../lib/reportsDashboard';
import type { FunnelImpactResponse } from './funnelImpactModels';

export function buildEmptyFunnelImpactResponse(dateFrom: string, dateTo: string, currency: string | null | undefined): FunnelImpactResponse {
  const normalizedCurrency = currency || 'USD';
  const daily: FunnelImpactResponse['daily'] = [];
  let cursor = dateFrom;
  const isValidRange = validateReportDateRange(dateFrom, dateTo) === null;
  while (isValidRange && cursor <= dateTo) {
    daily.push({
      date: cursor,
      spend: 0,
      newAudience: 0,
      audienceLoss: 0,
      netAudienceChange: 0,
      paymentsCount: 0,
      grossRevenue: 0,
      refunds: 0,
      netRevenue: 0,
      currency: normalizedCurrency,
    });
    cursor = formatInputDate(addUtcDays(new Date(`${cursor}T00:00:00Z`), 1));
  }

  return {
    dateRange: {
      start: dateFrom,
      end: dateTo,
    },
    totals: {
      spend: 0,
      newAudience: 0,
      audienceLoss: 0,
      netAudienceChange: 0,
      paymentsCount: 0,
      grossRevenue: 0,
      refunds: 0,
      netRevenue: 0,
      cashToSpend: null,
      costPerAudienceMember: null,
      costPerPayer: null,
    },
    daily,
    lagAnalysis: [],
    dataQuality: {
      hasSpend: false,
      hasAudience: false,
      hasPayments: false,
      overlappingDays: 0,
      confidence: 'low',
      attributionConfidence: 'unknown',
      notes: ['Selected direct audience channel sources do not produce funnel audience signals.'],
    },
  };
}
