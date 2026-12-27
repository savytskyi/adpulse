import type { AudienceMovementStatus, PaymentCoverage } from '../../lib/types';
import type { AttributionConfidence, CrossFunnelSummary, PaybackSignal } from '../../lib/types';

export type FunnelMetricSource = 'spend' | 'netAudienceChange';
export type FunnelMetricTarget = 'paymentsCount' | 'netRevenue';
export type AudienceCalculationMode = 'new_audience' | 'net_growth';
export type AudienceScopeMode = 'auto' | 'all' | 'custom';

export type FunnelImpactFilters = {
  spendProviders: string[];
  adAccountIds: string[];
  campaignIds: string[];
  audienceProviders: string[];
  audienceSourceIds: string[];
  paymentProviders?: string[];
  aggregateSpend: boolean;
  aggregateAudience: boolean;
  audienceMetric: 'growth' | 'total';
  audienceScopeMode: AudienceScopeMode;
};

export type FunnelDailyRow = {
  date: string;
  /** Null when ad spend could not be read. */
  spend: number | null;
  spendByProvider?: Record<string, number>;
  movementStatus?: AudienceMovementStatus;
  newAudience: number;
  audienceLoss: number;
  netAudienceChange: number;
  audienceTotal?: number;
  cashMeasured?: boolean;
  paymentsCount: number;
  uniquePayers?: number;
  grossRevenue: number;
  refunds: number;
  netRevenue: number;
  currency: string;
};

export type FunnelLagResult = {
  sourceMetric: FunnelMetricSource;
  targetMetric: FunnelMetricTarget;
  lagDays: number;
  correlation: number | null;
  sampleSize: number;
  sourceNonZeroDays: number;
  targetNonZeroDays: number;
  confidence: 'low' | 'medium' | 'high';
};

export type FunnelImpactTotals = {
  /** Null when ad spend could not be read. */
  spend: number | null;
  /** Some accounts returned no spend, so no ratio may use it. */
  isSpendPartial?: boolean;
  cashAvailability?: PaymentCoverage;
  cashMatchesAudience?: boolean;
  spendMatchesAudience?: boolean;
  movementStatus?: AudienceMovementStatus;
  newAudience: number;
  audienceLoss: number;
  netAudienceChange: number;
  audienceTotal?: number;
  paymentsCount: number;
  uniquePayers?: number;
  grossRevenue: number;
  refunds: number;
  netRevenue: number;
  cashToSpend: number | null;
  costPerAudienceMember: number | null;
  costPerPayer: number | null;
};

export type FunnelImpactResponse = {
  currency?: string;
  dateRange: {
    start: string;
    end: string;
  };
  totals: FunnelImpactTotals;
  comparison?: {
    dateRange: {
      start: string;
      end: string;
    };
    totals: FunnelImpactTotals;
  };
  daily: FunnelDailyRow[];
  trendDaily?: FunnelDailyRow[];
  crossFunnel?: CrossFunnelSummary;
  paybackSignal?: PaybackSignal;
  lagAnalysis: FunnelLagResult[];
  bestLag?: FunnelLagResult;
  dataQuality: {
    hasSpend: boolean;
    hasAudience: boolean;
    hasPayments: boolean;
    overlappingDays: number;
    confidence: 'low' | 'medium' | 'high';
    attributionConfidence: AttributionConfidence;
    /** A filter covers only spend, or only the other side. Their ratios are then null. */
    isSpendCashMixed?: boolean;
    isSpendAudienceMixed?: boolean;
    notes: string[];
  };
};
