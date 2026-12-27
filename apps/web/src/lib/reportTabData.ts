import type { ReportTabId } from './reportTabs';

export type ReportDataset =
  | 'adAnalytics'
  | 'adStatus'
  | 'audienceConnections'
  | 'audienceChannels'
  | 'conversionBreakdown'
  | 'coreFunnel'
  | 'domainRating'
  | 'funnelImpact'
  | 'hourly'
  | 'keyMetricsTrend'
  | 'mobileAttribution'
  | 'paymentConnections'
  | 'savedRuns'
  | 'payments'
  | 'telegram';

/** Data requests shared by the report tab and its filters. */
export const reportTabDatasets: Record<ReportTabId, ReadonlySet<ReportDataset>> = {
  general: new Set(['adAnalytics', 'audienceConnections', 'paymentConnections', 'coreFunnel', 'conversionBreakdown', 'keyMetricsTrend']),
  business: new Set(['adAnalytics', 'audienceConnections', 'paymentConnections', 'coreFunnel', 'funnelImpact', 'domainRating']),
  ads: new Set(['adAnalytics', 'audienceConnections', 'paymentConnections', 'coreFunnel', 'conversionBreakdown', 'hourly', 'payments']),
  audience: new Set(['adAnalytics', 'audienceConnections', 'paymentConnections', 'coreFunnel', 'conversionBreakdown', 'funnelImpact', 'audienceChannels', 'mobileAttribution', 'telegram']),
  sales: new Set(['adStatus', 'paymentConnections', 'payments']),
  reports: new Set(['adStatus', 'savedRuns']),
};
