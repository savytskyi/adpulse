import type { MissingFxRateWarningInput } from '../reportContract/reportDataWarnings';

export type AttributionConfidence = 'direct' | 'probable' | 'directional' | 'unknown';
export type CrossFunnelConfidenceLabel = AttributionConfidence;

export type PaymentIdentityMatchReason = 'person_id'
  | 'email'
  | 'phone'
  | 'customer_id'
  | 'platform_user_id'
  | 'order_metadata'
  | 'utm_click_session';

export interface PaymentIdentityMatch {
  paymentId: string;
  provider: string;
  personId: string | null;
  confidence: AttributionConfidence;
  matchedOn: PaymentIdentityMatchReason[];
}

export interface CrossFunnelSummary {
  confidence: CrossFunnelConfidenceLabel;
  attributionConfidence: AttributionConfidence;
  audienceMemberCount: number;
  payingAudienceMemberCount: number;
  audiencePaymentRate: number | null;
  paymentIdentityMatchCount: number;
  directPaymentCount: number;
  directGrossRevenue: number;
  directRefunds: number;
  directNetRevenue: number;
  directRevenuePerAudienceMember: number | null;
  averageDaysFromJoinToPayment: number | null;
  probableAttributedPaymentCount: number;
  probableAttributedRevenue: number;
  blendedPaymentCount: number;
  blendedNetRevenue: number;
  excludedMockRowCount: number;
  /** Payments, refunds and purchases left out of every figure because no exchange rate was available. */
  excludedMissingFxRowCount?: number;
  /** The tracked sales among them. The payment figures warn about payments and refunds themselves. */
  salesWithoutRate?: MissingFxRateWarningInput[];
}
