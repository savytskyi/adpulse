// The only module that a commercial edition imports. It lists what such an edition needs today, and nothing for later.
// Changing or removing an export breaks that edition, so treat it like a public API.

export { startServer } from './server';
export { deployWithMigrations } from './scripts/deployWithMigrations';
export type {
  AccessCheckOptions, AccessPurpose, ConfigurationProblems, EntitlementPolicy, ExtensionWorker, ProductTelemetry, ProviderSync, ServerExtension,
  SignupTracking, WorkspaceRef,
} from './serverExtension';
export { installServerExtension } from './serverExtension';

// One copy of each runtime package for both editions.
export { default as express } from 'express';
export type { Request, Response } from 'express';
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
export { requireActiveSubscription } from './modules/adPulse/workspace/subscriptionAccess';
export { getWorkspaceTenantScope } from './modules/adPulse/workspace/workspaceScope';
export type { AdPulseTenantScope } from './modules/adPulse/workspace/workspaceTenant';
export { asyncHandler, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from './middleware/errorHandler';
export { attributionContextSchema, attributionSchema, validate } from './middleware/validation';
export { requestMethod, requestRoute } from './lib/requestDiagnostics';

// Configuration and logs.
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
export { normalizeCurrency } from './modules/adPulse/money/reportCurrency';
export { fetchMetaProfile } from './modules/adPulse/conversations/metaProfile';
export { adDailySyncService } from './modules/adPulse/adAccounts/adDailySyncService';
export { ReportingService } from './modules/adPulse/reporting/reportingService';
export { EmailService } from './services/emailService';
export { workspaceService } from './services/workspaceService';
