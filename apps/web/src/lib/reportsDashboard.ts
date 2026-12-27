// Public reporting helpers used by report models and components.
export { buildCampaignSelectionKey, getCampaignSelectionId } from './reportCampaignIdentity';
export {
  aggregateCampaignRows,
  aggregateTrendRows,
  buildMetricDeltas,
  getReportMetricValue,
  reportMetricMeta,
  summarizeCampaignRows,
  summarizeReportMetricSummaries,
  type ReportMetricKey,
  type ReportMetricKind,
  type ReportMetricSummary,
} from './reportMetrics';
export {
  addUtcDays,
  buildTimeSeries,
  formatInputDate,
  groupTrendPoints,
  listDateRangeDays,
  padDatePart,
  parseInputDate,
  type GroupedTrendBucket,
  type ReportBreakdownMode,
  type ReportGrouping,
  type ReportLineSeries,
} from './reportTrendCharts';
export {
  buildScatterGuide,
  buildScatterPoints,
  resolveScatterYAxisSelection,
  type ReportBubbleMetric,
  type ReportScatterActionKey,
  type ReportScatterGuide,
  type ReportScatterPoint,
  type ReportScatterQuadrant,
  type ReportScatterYAxis,
} from './reportScatter';
export { type ReportNarrativeTone } from './reportNarrativeText';
export {
  buildCampaignLabelMap,
  buildCampaignRanking,
  buildDistributionCampaignLabelMap,
  buildDistributionNarrative,
  buildPlatformDistribution,
  getPlatformColor,
  type ReportDistributionItem,
} from './reportCampaignDistribution';
export { buildInsightCards, type ReportInsightCard } from './reportInsightCards';
export { buildExecutiveSummary, type ReportExecutiveSummaryItem } from './reportExecutiveSummary';
export { buildHeatmapNarrative, type ReportDiagnosticNarrative } from './reportHeatmap';
export { buildTopMovers, formatReportMoverDelta, type ReportMover } from './reportMovers';
