export type PaymentProviderSlug = 'stripe' | 'apple_iap' | 'google_play' | 'wayforpay' | 'shopify' | 'paddle';

export const paymentProviderSlugs: PaymentProviderSlug[] = ['stripe', 'apple_iap', 'google_play', 'wayforpay', 'shopify', 'paddle'];

export const paymentProviderSlugToDb = {
  stripe: 'STRIPE',
  apple_iap: 'APPLE_IAP',
  google_play: 'GOOGLE_PLAY',
  wayforpay: 'WAYFORPAY',
  shopify: 'SHOPIFY',
  paddle: 'PADDLE',
} as const satisfies Record<PaymentProviderSlug, 'STRIPE' | 'APPLE_IAP' | 'GOOGLE_PLAY' | 'WAYFORPAY' | 'SHOPIFY' | 'PADDLE'>;

export const paymentProviderDbToSlug = {
  STRIPE: 'stripe',
  APPLE_IAP: 'apple_iap',
  GOOGLE_PLAY: 'google_play',
  WAYFORPAY: 'wayforpay',
  SHOPIFY: 'shopify',
  PADDLE: 'paddle',
} as const satisfies Record<'STRIPE' | 'APPLE_IAP' | 'GOOGLE_PLAY' | 'WAYFORPAY' | 'SHOPIFY' | 'PADDLE', PaymentProviderSlug>;

export interface PaymentIntegrationStatusResponse {
  provider: PaymentProviderSlug;
  label: string;
  status: 'CONNECTED' | 'RECONNECT_REQUIRED' | 'DISCONNECTED';
  isConfigured: boolean;
  accountName: string | null;
  lastSyncedAt: string | null;
  connectedAt: string | null;
  appName?: string | null;
  appIdentifier?: string | null;
  appIdentifierLabel?: string | null;
  environment?: string | null;
  webhookUrl?: string | null;
  webhookHeaderName?: string | null;
  hasWebhookSecret?: boolean;
  supportsSync?: boolean;
}

export interface PaymentConnectionsOverviewResponse {
  statuses: PaymentIntegrationStatusResponse[];
}

export interface DailyPaymentRow {
  date: string;
  provider: PaymentProviderSlug;
  sourceId: string;
  sourceName: string;
  grossAmount: number;
  refundAmount: number;
  netAmount: number;
  paymentCount: number;
  refundCount: number;
}

export interface PaymentSourceMetadata {
  provider: PaymentProviderSlug;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
}

export interface PaymentCoverage {
  state: 'no_source' | 'never_synced' | 'unavailable' | 'partial' | 'complete' | 'verified_zero';
  data: 'available' | 'partial' | 'unavailable';
  configuredCount: number;
  connectedCount: number;
  measuredMovements: number;
  excludedMovements: number;
  uncoveredProviders: PaymentProviderSlug[];
}

export interface PaymentSummary {
  grossReceived: number;
  refunds: number;
  netReceived: number;
  exact?: { grossReceived: string; refunds: string; netReceived: string };
  paymentCount: number;
  uniquePayerCount: number;
  unidentifiedPaymentCount?: number;
  refundCount: number;
}

export interface PaymentSummaryDeltaSet {
  grossReceived?: number;
  refunds?: number;
  netReceived?: number;
  paymentCount?: number;
  uniquePayerCount?: number;
  refundCount?: number;
}

export interface PaymentReportPoint extends PaymentSummary {
  date: string;
  availability?: PaymentCoverage;
}

export interface PaymentInsightItem {
  type: 'payment_growth' | 'payment_drop' | 'refund_spike' | 'fx_rate_missing' | 'fx_rate_provisional' | 'payment_coverage';
  tone: 'positive' | 'warning';
  title: string;
  description: string;
}

export interface PaymentBreakdownRow extends PaymentSummary {
  label: string;
  sourceType: string | null;
}

export interface PaymentSourceContributionPoint extends PaymentBreakdownRow {
  date: string;
}

export interface PaymentsReportResponse {
  availability?: PaymentCoverage;
  comparisonAvailability?: { startDate: string; endDate: string; availability: PaymentCoverage; summary: PaymentSummary | null } | null;
  dayAvailability?: Array<{ date: string; availability: PaymentCoverage }>;
  provenance?: {
    workspaceId: string;
    scope: 'workspace';
    paymentProviders: PaymentProviderSlug[];
    generatedAt: string;
    readRevision?: string;
    completeness: 'complete' | 'partial' | 'unavailable';
    warnings: string[];
  };
  timezone: string;
  startDate: string;
  endDate: string;
  currency: string;
  summary: PaymentSummary | null;
  points: PaymentReportPoint[];
  sourceContributionPoints: PaymentSourceContributionPoint[];
  providerBreakdown: PaymentBreakdownRow[];
  sourceBreakdown: PaymentBreakdownRow[];
  omittedSourceCount?: number;
  insights: PaymentInsightItem[];
  comparison: {
    startDate: string;
    endDate: string;
    summary: PaymentSummary;
    deltas: PaymentSummaryDeltaSet;
  } | null;
}

/** Cash figures locked to the saved report period and currency. */
export type SavedPaymentReport = Pick<PaymentsReportResponse,
  'startDate' | 'endDate' | 'currency' | 'timezone' | 'summary' | 'availability' | 'provenance' | 'comparison' | 'comparisonAvailability'
>;

export function savePaymentReport(report: PaymentsReportResponse): SavedPaymentReport {
  const { startDate, endDate, timezone, currency, summary, availability, provenance, comparison, comparisonAvailability } = report;
  return { startDate, endDate, timezone, currency, summary, availability, provenance, comparison, comparisonAvailability };
}

const paymentProviderLabels: Record<PaymentProviderSlug, string> = {
  stripe: 'Stripe',
  apple_iap: 'Apple App Store',
  google_play: 'Google Play',
  wayforpay: 'WayForPay',
  shopify: 'Shopify',
  paddle: 'Paddle',
};

export function getPaymentProviderLabel(provider: PaymentProviderSlug) {
  return paymentProviderLabels[provider] || provider;
}
