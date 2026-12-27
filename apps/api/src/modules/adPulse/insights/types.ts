import type { CoverageMetric, MetricAccumulator as ReportingMetricAccumulator } from '../reportMetricPolicy';
import type { AdPlatformSlug, DateRange, ReportingProvenance } from '../types';
import type { AccountInterpretationSummary, ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';
import type { ConfidenceProgression } from './confidenceProgression';
import type { ContextualInterpretation } from './contextualInterpretation';
import type { CampaignDecisionContext, CampaignDecisionContextSummary } from './context';
import type { FinancialImpactEstimate } from './impactEstimation';
import type { OperationalPriority } from './prioritization';
import type { RecommendationPolicy, RecommendationPolicySummary } from './recommendationPolicy';
import type { OperationalAnomaly } from './anomalyDetection';
import type { AccountDecisionSummary, CampaignRoleAssignment } from './campaignRoleModel';
import type { InsightRelatedChange } from './changeMarkers/changeMarkerInfluence';

export type InsightType =
  | 'performance_drop'
  | 'early_learning'
  | 'traffic_without_results'
  | 'funnel_mismatch'
  | 'wasted_spend'
  | 'scaling_opportunity'
  | 'cost_increase'
  | 'engagement_drop'
  | 'traffic_quality_issue'
  | 'positive_spike'
  | 'data_tracking_issue'
  | 'change_improved'
  | 'change_worsened'
  | 'stable_performance';

export type InsightSeverity = 'critical' | 'high' | 'medium' | 'low';
export type InsightEntityLevel = 'account' | 'campaign' | 'adset';
export type InsightBaselineKey = 'previous_day' | 'previous_window' | 'trailing_7d_avg';
export type InsightContributorMetric = 'spend' | 'impressions' | 'clicks' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits';
export type InsightEvidenceStrength = 'weak' | 'moderate' | 'strong';
export type InsightDecisionReadiness = 'too_early' | 'directional' | 'actionable';
export type InsightActionability = 'watch' | 'review' | 'act';
export type InsightPriorityGroup = 'fix_now' | 'opportunity' | 'watch' | 'learning';
export type InsightConfidenceLevel = 'high' | 'medium' | 'low';
export type InsightSignalBucket = 'low_volume' | 'too_new' | 'limited_trend' | 'sparse_outcomes' | 'mixed_signal' | 'ready';
export type InsightDeliveryStatus = 'enabled' | 'paused' | 'removed' | 'unknown';
export type InsightComparativeState =
  | 'provisional_leader'
  | 'confirmed_leader'
  | 'emerging_challenger'
  | 'comparable_watcher'
  | 'learning_low_volume'
  | 'underperforming_candidate';
export type InsightOperatorAction =
  | 'hold_budget_flat'
  | 'recheck_in_2_days'
  | 'compare_primary_kpi'
  | 'consolidate_to_top_2'
  | 'do_not_scale_yet'
  | 'test_small_budget_increase'
  | 'pause_only_if_efficiency_breaks'
  | 'rotate_creative_if_ctr_or_cpc_worsens'
  | 'keep_learning_until_min_days'
  | 'split_winner_vs_challenger'
  | 'scale_budget_cautiously'
  | 'reduce_budget'
  | 'pause_campaign'
  | 'investigate_tracking'
  | 'fix_landing_page'
  | 'refresh_creative'
  | 'monitor_cpa_roas';
export type InsightAttributionMode = 'audience_efficiency' | 'revenue_attributed' | 'mixed' | 'unattributed';
export type InsightProofLevel = 'learning' | 'directional' | 'actionable' | 'confirmed';

export type InsightMetricName =
  | 'spend'
  | 'impressions'
  | 'clicks'
  | 'conversions'
  | 'instagramFollows'
  | 'instagramProfileVisits'
  | 'revenue'
  | 'ctr'
  | 'cpc'
  | 'cpm'
  | 'cpa'
  | 'costPerInstagramFollow'
  | 'costPerInstagramProfileVisit'
  | 'roas'
  | 'frequency'
  | 'conversionRate';

export interface InsightMetricDetails {
  current: number | null;
  baseline: number | null;
  deltaPercentage: number | null;
  comparison: InsightBaselineKey | null;
}

export type InsightMetrics = Partial<Record<InsightMetricName, InsightMetricDetails>>;

export interface InsightDebugDetails {
  ruleTriggered: InsightType;
  baselineWindow: {
    key: InsightBaselineKey | null;
    label: string | null;
    start: string | null;
    end: string | null;
  };
  deltaPercentages: Partial<Record<InsightMetricName, number | null>>;
  confidenceInputs: {
    currentDaysWithData: number;
    currentWindowDays: number;
    baselineDaysWithData: number;
    spend: number;
    impressions: number;
    clicks: number;
    conversions: number | null;
    instagramFollows?: number | null;
  };
}

export interface InsightContributor {
  entityLevel: InsightEntityLevel;
  entityLabel: string;
  entityId: string;
  entityName: string;
  metric: InsightContributorMetric;
  value: number;
  share: number | null;
}

export interface InsightPriority {
  score: number;
  tier: InsightPriorityGroup;
  tierLabel: string;
  confidenceLevel: InsightConfidenceLevel;
  confidenceLabel: string;
  summary: string;
  explanation: string;
  reasons: string[];
  inputs?: {
    spendBucket: 'none' | 'low' | 'meaningful' | 'high' | 'very_high';
    spendThresholds: {
      meaningful: number;
      high: number;
      veryHigh: number;
    };
    spendWeight: number;
    resultSignal: string | null;
    trendSignal: string | null;
    confidenceWeight: number;
    readiness: InsightDecisionReadiness | null;
    evidenceStrength: InsightEvidenceStrength | null;
    isLearning: boolean;
    isOngoing: boolean;
  };
}

export interface InsightConfidenceAssessment {
  level: InsightConfidenceLevel;
  label: string;
  score: number;
  reason: string;
}

export interface InsightConfidenceBreakdown {
  signal: InsightConfidenceAssessment;
  businessOutcome: InsightConfidenceAssessment;
  recommendation: InsightConfidenceAssessment;
  summary: string;
}

export interface InsightNarrative {
  entityId: string;
  entityName: string;
  mainDiagnosis: string;
  supportingSignals: string[];
  primaryAction: string;
  confidence: number;
  estimatedImpact: FinancialImpactEstimate | null;
  explanation: string;
  trustExplanation?: InsightTrustExplanation;
  suppressedInsightIds: string[];
}

export interface InsightTrustExplanation {
  why: string;
  evidence: string[];
  missingEvidence: string[];
  confidenceReason: string;
  expectedOutcome: string;
  whatWouldChangeThis: string;
  caveats: string[];
}

export interface DailyInsight {
  id: string;
  type: InsightType;
  severity: InsightSeverity;
  score: number;
  confidence: number;
  signalBucket?: InsightSignalBucket;
  signalReason?: string;
  evidenceStrength?: InsightEvidenceStrength;
  decisionReadiness?: InsightDecisionReadiness;
  actionability?: InsightActionability;
  isProvisional?: boolean;
   statusLabel?: string;
   priorityGroup?: InsightPriorityGroup;
  platform: AdPlatformSlug | null;
  entityLevel: InsightEntityLevel;
  entityLabel: string;
  entityId: string;
  entityName: string;
  parentCampaignId?: string | null;
  parentCampaignName?: string | null;
  accountId: string | null;
  accountName: string | null;
  observedAt?: string | null;
  externalAccountId?: string | null;
  currency?: string | null;
  contributor?: InsightContributor;
  isOngoing?: boolean;
  priority?: InsightPriority;
  confidenceBreakdown?: InsightConfidenceBreakdown;
  confidenceProgression?: ConfidenceProgression;
  contextualInterpretation?: ContextualInterpretation;
  financialImpactEstimate?: FinancialImpactEstimate;
  narrative?: InsightNarrative;
  trustExplanation?: InsightTrustExplanation;
  lifecycleStageLabel?: string;
  whatHappened: string;
  why: string;
  action: string;
  metrics?: InsightMetrics;
  debug?: InsightDebugDetails;
  copyContext?: {
    creativeFatigueAfterDays?: number;
  };
  context?: CampaignDecisionContextSummary;
  policy?: RecommendationPolicySummary;
  campaignRole?: CampaignRoleAssignment;
  comparativeState?: InsightComparativeState;
  operatorAction?: InsightOperatorAction;
  sharedCaveats?: string[];
  hiddenRepeatedCaveats?: string[];
  primaryDecisionMetric?: string;
  attributionMode?: InsightAttributionMode;
  proofLevel?: InsightProofLevel;
  nextCheckReason?: string;
  relatedChanges?: InsightRelatedChange[];
}

export interface DailyInsightsResponse {
  provenance?: ReportingProvenance;
  range: DateRange;
  summary: string;
  brief: string;
  interpretation?: AccountInterpretationSummary;
  globalRecommendation?: {
    summary: string;
    steps: string[];
    trustExplanation?: InsightTrustExplanation;
    leadOpportunity?: {
      entityName: string;
      mode: 'measured_budget_test' | 'current_efficiency_winner';
    };
  };
  accountDecisionSummary?: AccountDecisionSummary;
  sharedCaveats?: string[];
  groupDecision?: NonNullable<AccountDecisionSummary['groupDecisions']>[number];
  topPriority?: OperationalPriority | null;
  primaryRecommendation?: OperationalPriority | null;
  anomalies?: OperationalAnomaly[];
  insights: DailyInsight[];
  groupedBySeverity: Record<InsightSeverity, DailyInsight[]>;
  overview?: {
    evaluatedCampaigns: number;
    fixNow: number;
    opportunities: number;
    watch: number;
    learning: number;
    stable: number;
  };
  meta: {
    selectedAccountId: string | null;
    selectedPlatform: AdPlatformSlug | null;
    returnedInsights: number;
    evaluatedEntities: number;
    availableDataDays: number;
    latestDataDate: string | null;
  };
}

export interface DailyMetricRow {
  partialMetrics?: CoverageMetric[];
  date: string;
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  currency?: string | null;
  entityLevel?: 'campaign' | 'subcampaign';
  entityId?: string;
  entityName?: string;
  entityType?: string | null;
  adSetId?: string | null;
  adSetName?: string | null;
  campaignId: string;
  campaignName: string;
  status?: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
  revenue: number | null;
  frequency: number | null;
  objective?: string | null;
  optimizationGoal?: string | null;
  bidStrategy?: string | null;
  learningStatus?: string | null;
  dailyBudgetMinor?: number | null;
  lifetimeBudgetMinor?: number | null;
  startDate?: string | null;
  endDate?: string | null;
}

export interface MetricAccumulator extends ReportingMetricAccumulator {
  frequency: number;
  frequencyCount: number;
}

export interface AggregateMetrics {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number | null;
  instagramFollows: number | null;
  instagramProfileVisits: number | null;
  revenue: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  cpa: number | null;
  costPerInstagramFollow: number | null;
  costPerInstagramProfileVisit: number | null;
  roas: number | null;
  frequency: number | null;
  conversionRate: number | null;
}

export interface AggregateWindow {
  range: DateRange;
  totalDays: number;
  daysWithData: number;
  hasData: boolean;
  totals: MetricAccumulator;
  metrics: AggregateMetrics;
}

export interface EntitySeries {
  key: string;
  seriesLevel: 'account_total' | 'account' | 'campaign' | 'adset';
  entityLevel: InsightEntityLevel;
  entityId: string;
  entityName: string;
  parentCampaignId?: string | null;
  parentCampaignName?: string | null;
  platform: AdPlatformSlug | null;
  accountId: string | null;
  accountName: string | null;
  status?: string | null;
  statusDate?: string | null;
  daily: Map<string, MetricAccumulator>;
}

export interface SelectedBaseline {
  key: InsightBaselineKey;
  label: string;
  window: AggregateWindow;
}

export interface EvaluatedEntity {
  key: string;
  seriesLevel: EntitySeries['seriesLevel'];
  entityLevel: InsightEntityLevel;
  entityId: string;
  entityName: string;
  parentCampaignId?: string | null;
  parentCampaignName?: string | null;
  platform: AdPlatformSlug | null;
  accountId: string | null;
  accountName: string | null;
  status?: string | null;
  latestObservedDate: string | null;
  daily: Map<string, MetricAccumulator>;
  windows: {
    current: AggregateWindow;
    previousDay: AggregateWindow;
    previousWindow: AggregateWindow;
    trailing7Average: AggregateWindow;
  };
  selectedBaseline: SelectedBaseline | null;
  metrics: Record<InsightMetricName, InsightMetricDetails>;
}

export interface AnalyzeInsightsInput {
  rows: DailyMetricRow[];
  currentRange: DateRange;
  interpretation?: ResolvedAccountInterpretation;
  selectedAccountId?: string | null;
  selectedPlatform?: AdPlatformSlug | null;
  limit?: number;
  includeDebug?: boolean;
  referenceDate?: string;
}

export interface RuleEvaluationContext {
  currentRange: DateRange;
  windowLabel: string;
  includeDebug: boolean;
  interpretation: ResolvedAccountInterpretation;
  activeCurrentPlatforms: Set<AdPlatformSlug>;
  activeCurrentAccountIds: Set<string>;
  decisionContexts?: Map<string, CampaignDecisionContext>;
  recommendationPolicies?: Map<string, RecommendationPolicy>;
}

export type InsightRule = (entity: EvaluatedEntity, context: RuleEvaluationContext) => DailyInsight | null;
