// The only module that a commercial edition imports. It lists what such an edition needs today, and nothing for later.
// Changing or removing an export breaks that edition, so treat it like a public API.

export { startServer } from './server';
export { deployWithMigrations } from './scripts/deployWithMigrations';
export type {
  AccessCheckOptions, AccessPurpose, ConfigurationProblems, EntitlementPolicy, ExtensionWorker, GrantedAccess, OperatorAlertReview, ProductTelemetry,
  ProviderSync, ServerExtension,
  SignupTracking, WorkspaceRef,
} from './serverExtension';
export { installServerExtension } from './serverExtension';

// One copy of each runtime package for both editions.
export { default as express } from 'express';
export type { Request, RequestHandler, Response } from 'express';
export { default as Joi } from 'joi';
export { default as prisma } from './lib/database';
export { Prisma, SubscriptionInterval } from './generated/prisma/client';
export type {
  PaymentMethod, Subscription, SubscriptionPlan, SubscriptionStatus, SupportRequest, User, UserAttribution,
} from './generated/prisma/client';

// Requests. The type also brings in the fields that the middleware adds to `Request`.
export type { RequestWorkspaceContext } from './types';
export { authenticate, requireStaffAccess } from './middleware/auth';
export { requireWorkspaceHeader, requireWorkspaceOwner, resolveWorkspace } from './middleware/workspace';
export { requireAccessTo, requireActiveSubscription } from './modules/adPulse/workspace/subscriptionAccess';
export { getWorkspaceTenantScope } from './modules/adPulse/workspace/workspaceScope';
export type { AdPulseTenantScope } from './modules/adPulse/workspace/workspaceTenant';
export { asyncHandler, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from './middleware/errorHandler';
export { adPulseSchemas, attributionContextSchema, attributionSchema, validate } from './middleware/validation';
export { requestMethod, requestRoute } from './lib/requestDiagnostics';

// Configuration and logs.
export { isLinkedInAdsEnabled, isYouTubeEnabled } from './config/deployment';
export { assertProductionConfig, isLikelyPlaceholder } from './config/productionConfig';
export { logger } from './lib/logger';
export { captureObservabilityEvent, identifyUserInObservability } from './lib/observability';

// Stripe client with the API version and the timeouts of the core.
export { createStripeClient } from './lib/stripeClient';
export type {
  StripeCheckoutSession, StripeClient, StripeEvent, StripePaymentIntent, StripePaymentMethod, StripeSetupIntent, StripeSubscription,
} from './lib/stripeClient';

// Exactly-once webhook handling across processes.
export { hasReplayNonce, reserveReplayNonce, shouldUseDatabaseReplayStore } from './lib/replayNonceStore';
export { runWithSchedulerLock } from './lib/schedulerLock';

// Core features that the hosted administration and the signup tracking use.
export { attributionParams, attributionReferrer, attributionText, campaignLandingPath } from './lib/attributionPrivacy';
export { adPulseEventStoreService } from './modules/adPulse/events/eventStoreService';
export { identityResolutionService } from './modules/adPulse/events/identityResolutionService';
export { isSupportedCurrency, normalizeCurrency, resolveMoneyCurrency } from './modules/adPulse/money/reportCurrency';
export { fetchMetaProfile } from './modules/adPulse/conversations/metaProfile';
export { adDailySyncService } from './modules/adPulse/adAccounts/adDailySyncService';
export { ReportingService } from './modules/adPulse/reporting/reportingService';
export { getPlatformDisplayName } from './modules/adPulse/adMetrics/platformCatalog';
export { EmailService } from './services/emailService';
export { rememberSignIn } from './services/signInThrottle';
export { workspaceService } from './services/workspaceService';

// Reading the stored daily reports of several workspaces at once, by the rules of the core.
export { resolveAccountInterpretation } from './modules/adPulse/adMetrics/accountInterpretation';
export { buildAccountScopeKey } from './modules/adPulse/adMetrics/scopeKeys';
export { compareInsightsByPriority } from './modules/adPulse/insights/priority';
export { getEffectiveInsightPriorityGroup, getInsightStatusLabel } from './modules/adPulse/insights/classification';
export type { DailyInsight } from './modules/adPulse/insights/types';
export { canonicalReportingTimezone, shiftDateString, zonedDateString } from './modules/adPulse/reportContract/reportCalendar';
export { readOptionalReportRange } from './modules/adPulse/reportContract/reportDateRange';
export { formatPeriodLabelFromRange, listDateRangeDays, resolveReportRanges, toUtcDate } from './modules/adPulse/reportContract/reportRanges';
export { isCompleteDailySnapshot, isUsableHistoryRun } from './modules/adPulse/reportData/reportRunEligibility';
/** The only model of the runs that `isUsableHistoryRun` accepts. */
export { CANONICAL_ATTRIBUTION_MODEL } from './modules/adPulse/attribution/attributionModels';
export { buildScopeAccountKeys, reportScopeAccountSelect, resolveReportScope, toReportScopeStatus } from './modules/adPulse/reportData/reportScope';
export { formatMoney, percentDelta } from './modules/adPulse/reportData/reportSummaries';
export { extractStoredReportSummary } from './modules/adPulse/reportData/storedRuns';
export { accumulateMetricValues, createMetricAccumulator, finalizeMoneyMetrics } from './modules/adPulse/reportMetricPolicy';
export type { MetricInputs } from './modules/adPulse/reportMetricPolicy';
export { platformDbToSlug } from './modules/adPulse/types';
export type { DateRange } from './modules/adPulse/types';

// Alerts of an edition, with the thresholds, quiet hours and channels of the core.
export { validateDeliveryChannels } from './modules/adPulse/delivery/deliveryChannels';
export { rejectedByProvider } from './modules/adPulse/delivery/scheduledReportDelivery';
export { SlackNotificationService } from './modules/adPulse/delivery/slackNotificationService';
export { TelegramService } from './modules/adPulse/delivery/telegramService';
export { insightsConfig } from './modules/adPulse/insights/config';
export { isCompletePaymentCoverage } from './modules/adPulse/payments/paymentCoverage';
export { getPaymentProviderLabel } from './modules/adPulse/payments/paymentTypes';
export type { SavedPaymentReport } from './modules/adPulse/payments/paymentTypes';
export { buildPlainTextEmailHtml } from './modules/adPulse/reportMessages/deliveryFormatting';
export { isWithinQuietHours } from './modules/adPulse/reportMessages/operatorAlertService';
export { isSyntheticConnection } from './modules/adPulse/syntheticData/syntheticData';

// Stored daily spend with the exchange rates of the reports. Reading them never asks the rate source.
export { buildFxRateLookupKey, FxRateService } from './modules/adPulse/money/fxRateService';
export type { FxRateLookup } from './modules/adPulse/money/fxRateService';

// Connecting an account for a workspace on behalf of a person outside it. The edition decides who may do that.
export { AdAccountsService } from './modules/adPulse/adAccounts/adAccountsService';
export { authorizePlatform, listAuthorizedAccounts } from './modules/adPulse/adAccounts/platformAuthorization';
export type { AuthorizedAccount, ConfirmChoice } from './modules/adPulse/adAccounts/platformAuthorization';
export { getAdsProvider } from './modules/adPulse/providers';
export { metaAudienceAuthScopes } from './modules/adPulse/socialAudience/authScopes';
export { MetaAudienceAuthService } from './modules/adPulse/socialAudience/metaAudienceAuthService';
export { isMetaAudienceConfigured, META_AUTH_PROVIDER } from './modules/adPulse/socialAudience/metaAudienceConfig';
export { SocialAudienceService } from './modules/adPulse/socialAudience/socialAudienceService';
export { storeOAuthState } from './utils/oauthState';

// Personal scheduled emails, with the due rules of the scheduled reports.
export { scheduledReportSlot } from './modules/adPulse/delivery/scheduledReportDelivery';
export { resolveReportDueAt } from './modules/adPulse/scheduling/schedulerService';

// Reports for clients. The figures and their formats stay those of the core.
export type { CampaignReportRow, GeneratedReport, ReportDataWarning, ReportSummary } from './modules/adPulse/types';

// A synthetic demo of an edition, built with the formulas, the attribution and the pages of the core. The data reports only
// while ADPULSE_SYNTHETIC_DEMO is on. In production it also takes an extension with `syntheticDemo`.
export { issueDemoSession } from './services/demoSessionService';
export type { UnsavedReport } from './modules/adPulse/reporting/reportGenerationService';
export { validateCustomReportTemplate } from './modules/adPulse/reportData/customReportTemplate';
export { comparisonModeSlugToDb, platformSlugToDb, reportPeriodSlugToDb } from './modules/adPulse/types';
export { SUPPORTED_ATTRIBUTION_MODELS } from './modules/adPulse/attribution/attributionModels';
export { recomputeAttribution } from './modules/adPulse/attribution/attributionRecomputation';
export { attributeConversion } from './modules/adPulse/attribution/attributionService';
export { calculatePurchaseAttributionModels } from './modules/adPulse/attribution/purchaseAttribution';
export { normalizePlatformAccountId } from './modules/adPulse/adMetrics/accountIds';
export { InsightsService } from './modules/adPulse/insights/service';
export { smartLinkPagesService } from './modules/adPulse/smartLinks/smartLinkPagesService';
export { isSyntheticReportingEnabled, SEEDED_CONNECTION_SOURCE } from './modules/adPulse/syntheticData/syntheticData';
export { buildSyntheticCampaignRow, isSyntheticCampaignActive } from './modules/adPulse/syntheticData/syntheticAdData';
export type { SyntheticChangeEffect } from './modules/adPulse/syntheticData/syntheticAdData';

// Costs against the payments of a workspace. Cash, exchange rates, coverage and attribution stay those of the core.
export { splitConvertedAmount } from './modules/adPulse/attribution/attributionCredits';
export { isMissingAdAccountError } from './modules/adPulse/funnel/coreFunnelLiveMetricDataSource';
export type { FxRateResolution } from './modules/adPulse/money/fxRateService';
export { convertPaymentAmount, MoneyDecimal, readMoney } from './modules/adPulse/money/paymentMoney';
export { readPaymentFee } from './modules/adPulse/payments/paymentDailyAggregationService';
export { paymentReportingService } from './modules/adPulse/payments/paymentReportingService';
export { paymentProviderDbToSlug, paymentProviderSlugs } from './modules/adPulse/payments/paymentTypes';
export type { PaymentCoverage, PaymentProviderSlug } from './modules/adPulse/payments/paymentTypes';
export { reportingTimestampFilter } from './modules/adPulse/reportContract/reportCalendar';
export { hasMissingAdMetrics } from './modules/adPulse/reportContract/reportProvenance';
export { loadAttributedRevenueCredits } from './modules/adPulse/reportData/attributedRevenue';

// Customers over time. Who a customer is, how much is covered and which touch gets the credit stay decisions of the core.
export { CANONICAL_ATTRIBUTION_MODEL_VERSION } from './modules/adPulse/attribution/attributionModels';
export type { AttributionModel } from './modules/adPulse/attribution/attributionModels';
export { joinCsvRow } from './lib/csv';
export { paymentPayerKey, paymentPayerPersonSelect } from './modules/adPulse/money/paymentMoney';
export { evaluatePaymentCoverage, readPaymentCoverageSources } from './modules/adPulse/payments/paymentCoverage';
export { readRecurrenceEvidence } from './modules/adPulse/payments/paymentDailyAggregationService';
