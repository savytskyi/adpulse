import { canonicalReportingTimezone, isReportCalendarDate } from '../modules/adPulse/reportContract/reportCalendar';
import { readOptionalReportRange } from '../modules/adPulse/reportContract/reportDateRange';
import {Request, Response, NextFunction} from 'express';
import {BadRequestError} from './errorHandler';
import Joi from "joi";
import {
  funnelTypeValues,
  primaryKpiValues,
} from '../modules/adPulse/adMetrics/accountInterpretation';
import { changeMarkerCategoryValues, changeMarkerNoteMaxLength, changeMarkerTypeSlugValues } from '../modules/adPulse/insights/changeMarkers/changeMarkerTypes';
import { supportedAdPlatforms } from '../modules/adPulse/adMetrics/platformCatalog';
import {
  smartLinkPageBlockTypeValues,
  smartLinkPageCtaTypeValues,
  smartLinkEventNameValues,
  smartLinkPageStatusValues,
  smartLinkPageTrafficModeValues,
  smartLinkPageVariantStatusValues,
  smartLinkSpacerSizeValues,
  trackingProviderValues,
} from '../modules/adPulse/smartLinks/smartLinkPagesTypes';
import { audienceProviderSlugs, spendProviderSlugs } from '../modules/adPulse/socialAudienceTypes';
import { organicSocialProviderSlugs } from '../modules/adPulse/organicSocial/organicSocialTypes';
import { paymentProviderSlugs } from '../modules/adPulse/payments/paymentTypes';
import { isSupportedCurrency } from '../modules/adPulse/money/reportCurrency';
import { SUPPORTED_ATTRIBUTION_MODELS } from '../modules/adPulse/attribution/attributionModels';

type ValidationTarget = 'body' | 'params' | 'query';

// People read these in the forms, so they say what to do instead of what the library checked.
const plainMessages = {
  'any.required': '{{#label}} is required',
  'string.empty': '{{#label}} is required',
  'object.unknown': '{{#label}} is not an accepted field',
  'any.only': '{{#label}} must be one of the accepted values: {{#valids}}',
  'string.email': '{{#label}} must be a valid email address',
  'string.pattern.base': '{{#label}} has an invalid format',
  'string.uri': '{{#label}} must be a valid link',
  'alternatives.match': '{{#label}} is not valid',
};

/** A form field gets the name that a person reads: deliveryTime becomes "Delivery time". Query parameters keep the exact name. */
function describeValidationError({ context, message, type }: Joi.ValidationErrorItem, isForm: boolean) {
  const name = context?.label || 'value';
  const label = isForm ? humanizeFieldName(name) : name;
  if (type === 'date.max' && String(context?.limit) === 'now') return `${label} cannot be in the future`;
  return message.startsWith(name) ? `${label}${message.slice(name.length)}` : message;
}

function humanizeFieldName(name: string) {
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) return name;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const validate = (schema: Joi.ObjectSchema, target: ValidationTarget = 'body') => {
  return (req: Request, _: Response, next: NextFunction) => {
    const {error, value} = schema.validate(req[target], { abortEarly: false, errors: { wrap: { label: false } }, messages: plainMessages });

    if (error) {
      throw new BadRequestError([...new Set(error.details.map((detail) => describeValidationError(detail, target === 'body')))].join('. '));
    }

    if (target === 'query') {
      Object.defineProperty(req, 'query', {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      (req as Request)[target] = value;
    }

    next();
  };
};

const currencySchema = Joi.string().trim().uppercase().max(10).custom((value: string, helpers) => (
  isSupportedCurrency(value) ? value : helpers.error('currency.unsupported')
)).messages({ 'currency.unsupported': '{{#label}} must be a supported ISO 4217 currency code, for example EUR' });

const dateQuerySchema = Joi.string().custom((value: string, helpers) => {
  if (!isReportCalendarDate(value)) {
    return helpers.error('date.valid');
  }

  return value;
}).messages({
  'date.valid': '{{#label}} must be a valid YYYY-MM-DD date',
});

// isoDate accepts 31 February, and Date would read it as 3 March.
const timestampSchema = Joi.string().max(64).isoDate().strict().custom((value: string, helpers) => (
  /^\d{4}-\d{2}-\d{2}/.test(value) && !isReportCalendarDate(value.slice(0, 10)) ? helpers.error('date.valid') : value
)).messages({ 'date.valid': '{{#label}} must be a date that exists' });

// Money columns hold 12 digits before the decimal point.
const moneyAmountSchema = Joi.number().min(0).less(1_000_000_000_000);

// Common validation schemas
export const attributionSchema = Joi.object({
  source: Joi.string().max(100).allow(null, ''),
  medium: Joi.string().max(100).allow(null, ''),
  campaign: Joi.string().max(150).allow(null, ''),
  content: Joi.string().max(150).allow(null, ''),
  term: Joi.string().max(150).allow(null, ''),
  referrer: Joi.string().max(500).allow(null, ''),
  landingPath: Joi.string().max(1000).allow(null, ''),
  landingUrl: Joi.string().max(2000).allow(null, ''),
  gclid: Joi.string().max(255).allow(null, ''),
  fbclid: Joi.string().max(255).allow(null, ''),
  ttclid: Joi.string().max(255).allow(null, ''),
  msclkid: Joi.string().max(255).allow(null, ''),
  adId: Joi.string().max(255).allow(null, ''),
  adSetId: Joi.string().max(255).allow(null, ''),
  externalCampaignId: Joi.string().max(255).allow(null, ''),
  rawParams: Joi.object().pattern(Joi.string(), Joi.string().allow('')).allow(null).optional(),
  firstSeenAt: timestampSchema.allow(null, ''),
}).allow(null).optional();

export const attributionContextSchema = Joi.object({
  firstTouch: attributionSchema,
  latestTouch: attributionSchema,
  touches: Joi.array().items(attributionSchema).max(20).allow(null).optional(),
}).allow(null).optional();

const externalTrackingContextSchema = Joi.object({
  anonymousId: Joi.string().max(255).allow('', null),
  sessionId: Joi.string().max(255).allow('', null),
  landingPath: Joi.string().max(1000).allow('', null),
  landingUrl: Joi.string().max(2000).allow('', null),
  landingReferrer: Joi.string().max(1000).allow('', null),
  utmSource: Joi.string().max(150).allow('', null),
  utmMedium: Joi.string().max(150).allow('', null),
  utmCampaign: Joi.string().max(255).allow('', null),
  utmContent: Joi.string().max(255).allow('', null),
  utmTerm: Joi.string().max(255).allow('', null),
  gclid: Joi.string().max(255).allow('', null),
  fbclid: Joi.string().max(255).allow('', null),
  ttclid: Joi.string().max(255).allow('', null),
  msclkid: Joi.string().max(255).allow('', null),
  adId: Joi.string().max(255).allow('', null),
  adSetId: Joi.string().max(255).allow('', null),
  externalCampaignId: Joi.string().max(255).allow('', null),
  latestLandingPath: Joi.string().max(1000).allow('', null),
  latestLandingReferrer: Joi.string().max(1000).allow('', null),
  latestUtmSource: Joi.string().max(150).allow('', null),
  latestUtmMedium: Joi.string().max(150).allow('', null),
  latestUtmCampaign: Joi.string().max(255).allow('', null),
  latestUtmContent: Joi.string().max(255).allow('', null),
  latestUtmTerm: Joi.string().max(255).allow('', null),
  latestGclid: Joi.string().max(255).allow('', null),
  latestFbclid: Joi.string().max(255).allow('', null),
  latestTtclid: Joi.string().max(255).allow('', null),
  latestMsclkid: Joi.string().max(255).allow('', null),
  latestAdId: Joi.string().max(255).allow('', null),
  latestAdSetId: Joi.string().max(255).allow('', null),
  latestExternalCampaignId: Joi.string().max(255).allow('', null),
  experimentAssignments: Joi.object().pattern(Joi.string(), Joi.string().allow('')).allow(null).optional(),
}).allow(null).optional();

const smartLinkPageBlockSchema = Joi.object({
  id: Joi.string().trim().max(80).optional(),
  type: Joi.string().valid(...smartLinkPageBlockTypeValues).required(),
  eyebrow: Joi.string().trim().max(120).allow('', null).optional(),
  title: Joi.string().trim().max(240).allow('', null).optional(),
  subtitle: Joi.string().trim().max(600).allow('', null).optional(),
  primaryCtaId: Joi.string().trim().max(80).allow('', null).optional(),
  secondaryCtaId: Joi.string().trim().max(80).allow('', null).optional(),
  content: Joi.string().max(4000).allow('', null).optional(),
  url: Joi.string().max(2000).allow('', null).optional(),
  alt: Joi.string().trim().max(240).allow('', null).optional(),
  ctaIds: Joi.array().items(Joi.string().trim().max(80)).optional(),
  items: Joi.array().items(Joi.object({
    text: Joi.string().trim().max(280).required(),
    author: Joi.string().trim().max(120).allow('', null).optional(),
  }).required()).optional(),
  size: Joi.string().valid(...smartLinkSpacerSizeValues).optional(),
});

const smartLinkPageCtaSchema = Joi.object({
  id: Joi.string().trim().max(80).optional(),
  label: Joi.string().trim().max(120).allow('', null).optional(),
  type: Joi.string().valid(...smartLinkPageCtaTypeValues).optional(),
  destinationUrl: Joi.string().trim().max(2000).allow('', null).optional(),
  trackingEnabled: Joi.boolean().optional(),
  appendUtmParams: Joi.boolean().optional(),
  openInNewTab: Joi.boolean().optional(),
});

const smartLinkPageVariantSchema = Joi.object({
  id: Joi.string().trim().max(80).optional(),
  name: Joi.string().trim().max(140).allow('', null).optional(),
  status: Joi.string().valid(...smartLinkPageVariantStatusValues).optional(),
  trafficWeight: Joi.number().integer().min(1).max(10000).optional(),
  content: Joi.array().items(smartLinkPageBlockSchema).optional(),
  ctas: Joi.array().items(smartLinkPageCtaSchema).optional(),
});

const trackingProviderConfigSchema = Joi.object({
  provider: Joi.string().valid(...trackingProviderValues).optional(),
  name: Joi.string().trim().max(140).allow('', null).optional(),
  enabled: Joi.boolean().optional(),
  config: Joi.object().unknown(true).allow(null).optional(),
});

function validateReportingRange<T extends object>(
  value: T,
  helpers: Joi.CustomHelpers,
  startDate = (value as { startDate?: string }).startDate,
  endDate = (value as { endDate?: string }).endDate,
) {
  try {
    readOptionalReportRange(startDate, endDate, 'for reporting');
    return value;
  } catch (error) {
    if (error instanceof Error) return helpers.message({ custom: error.message });
    throw error;
  }
}
const idQuerySchema = Joi.string().trim().min(1).max(255);
const idListQuerySchema = Joi.array().items(idQuerySchema).single();
/** Exact "platform:accountId" pairs. */
const accountScopeKeysSchema = Joi.array().items(
  idQuerySchema.pattern(new RegExp(`^(${supportedAdPlatforms.join('|')}):\\S+$`)),
).single().min(1).max(500);
const organicSocialSourceKeyQuerySchema = Joi.string()
  .trim()
  .min(3)
  .max(600)
  .pattern(new RegExp(`^(${organicSocialProviderSlugs.join('|')}):.+$`))
  .custom((value: string, helpers) => {
    const separatorIndex = value.indexOf(':');
    try {
      decodeURIComponent(value.slice(separatorIndex + 1));
      return value;
    } catch {
      return helpers.error('sourceKey.valid');
    }
  })
  .messages({
    'sourceKey.valid': '{{#label}} must be a valid organic social source key',
  });
const positiveIntegerQuerySchema = Joi.number().integer().min(1).messages({
  'number.base': 'Limit must be a positive integer',
  'number.integer': 'Limit must be a positive integer',
  'number.min': 'Limit must be a positive integer',
});

const providerListQuerySchema = (values: readonly string[]) => Joi.array().items(Joi.string().valid(...values)).single().default([]);
export const PASSWORD_MIN_LENGTH = 8;

export const authSchemas = {
  register: Joi.object({
    email: Joi.string().trim().lowercase().email().required(),
    name: Joi.string().required().min(1).max(150),
    password: Joi.string().min(PASSWORD_MIN_LENGTH).required(),
    attribution: attributionSchema,
    attributionContext: attributionContextSchema,
  }),

  login: Joi.object({
    email: Joi.alternatives().try(
      Joi.string().trim().email(),
      Joi.string().pattern(/^\+?[0-9]{7,}$/),
    ).required().messages({ 'alternatives.match': 'Enter a valid email address' }),
    password: Joi.string().required(),
    attribution: attributionSchema,
    attributionContext: attributionContextSchema,
  }),

  socialAuth: Joi.object({
    authToken: Joi.string().required(),
    name: Joi.string().optional(),
    attribution: attributionSchema,
    attributionContext: attributionContextSchema,
  }),

  passwordResetRequest: Joi.object({
    email: Joi.string().email().required(),
  }),

  passwordResetConfirm: Joi.object({
    password: Joi.string().min(PASSWORD_MIN_LENGTH).required(),
  }),

  passwordResetConfirmParams: Joi.object({
    uidb64: Joi.string().trim().min(1).max(255).required(),
    token: Joi.string().trim().min(1).max(1024).required(),
  }),
};

export const userSchemas = {
  updateProfile: Joi.object({
    name: Joi.string().min(1).max(150),
    profilePhotoUrl: Joi.string().uri(),
  }),
};

export const workspaceSchemas = {
  createWorkspace: Joi.object({
    creationKey: Joi.string().guid({ version: ['uuidv4'] }).optional(),
    name: Joi.string().trim().min(1).max(120).required(),
  }),

  inviteMember: Joi.object({
    email: Joi.string().email().required(),
  }),

  updateWorkspaceSettings: Joi.object({
    name: Joi.string().trim().min(1).max(120).optional(),
    domainRatingTarget: Joi.string().trim().max(255).allow('', null).optional(),
  }).min(1),

  deleteWorkspace: Joi.object({
    name: Joi.string().trim().required(),
    password: Joi.string().optional(),
  }),

  providerParams: Joi.object({
    provider: Joi.string().trim().max(40).required(),
  }),

  invitationTokenParams: Joi.object({
    token: Joi.string().trim().min(16).max(256).required(),
  }),

  invitationIdParams: Joi.object({
    invitationId: Joi.string().uuid().required(),
  }),

  memberIdParams: Joi.object({
    memberId: Joi.string().uuid().required(),
  }),
};

export const adPulseSchemas = {
  startAudienceSource: Joi.object({}),

  completeAudienceSource: Joi.object({
    code: Joi.string().required(),
    state: Joi.string().required(),
  }),

  startOrganicSocialAuth: Joi.object({}),

  completeOrganicSocialAuth: Joi.object({
    code: Joi.string().required(),
    state: Joi.string().required(),
  }),

  syncOrganicSocialProvider: Joi.object({
    days: Joi.number().integer().valid(30, 90).default(30),
  }),

  syncAudienceSource: Joi.object({
    days: Joi.number().integer().valid(30, 90).default(30),
  }),

  selectAudienceSources: Joi.object({
    connectionIds: Joi.array().items(Joi.string().uuid()).required(),
  }),

  startIntegration: Joi.object({
    redirectUri: Joi.string().uri().required(),
  }),

  completeIntegration: Joi.object({
    code: Joi.string().required(),
    state: Joi.string().required(),
    redirectUri: Joi.string().uri().required(),
  }),

  ingestEvents: Joi.object({
    events: Joi.array().items(Joi.object({
      tenantId: Joi.string().trim().max(120).allow('', null).optional(),
      userId: Joi.string().uuid().allow('', null).optional(),
      email: Joi.string().email().allow('', null).optional(),
      analyticsAnonymousId: Joi.string().trim().max(255).allow('', null).optional(),
      analyticsSessionId: Joi.string().trim().max(255).allow('', null).optional(),
      telegramUserId: Joi.string().trim().max(255).allow('', null).optional(),
      type: Joi.string().trim().min(1).max(100).required(),
      domain: Joi.string().trim().min(1).max(100).required(),
      sourceApp: Joi.string().trim().min(1).max(50).default('unknown'),
      sourcePlatform: Joi.string().trim().max(50).allow('', null).default('unknown'),
      externalSourceId: Joi.string().trim().max(255).allow('', null).optional(),
      occurredAt: timestampSchema.required(),
      dedupeKey: Joi.string().trim().max(255).allow('', null).optional(),
      metadata: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
      rawPayload: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    }).required()).min(1).max(100).required(),
  }),

  ingestFirstPartyPurchase: Joi.object({
    tenantId: Joi.string().trim().max(120).allow('', null).optional(),
    userId: Joi.string().uuid().allow('', null).optional(),
    email: Joi.string().email().allow('', null).optional(),
    provider: Joi.string().trim().max(50).required(),
    purchaseKind: Joi.string().trim().valid('subscription', 'one_time').required(),
    externalId: Joi.string().trim().max(255).required(),
    amount: moneyAmountSchema.required(),
    currency: currencySchema.required(),
    occurredAt: timestampSchema.required(),
    sourceApp: Joi.string().trim().max(50).default('unknown'),
    sourcePlatform: Joi.string().trim().max(50).default('unknown'),
    planId: Joi.string().trim().max(255).allow('', null).optional(),
    productId: Joi.string().trim().max(255).allow('', null).optional(),
    metadata: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    rawPayload: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    trackingContext: externalTrackingContextSchema,
  }).or('email', 'trackingContext'),

  selectAccounts: Joi.object({
    accountIds: Joi.array().items(Joi.string().uuid()).required(),
  }),

  insightsQuery: Joi.object({
    accountScopeKeys: idListQuerySchema.optional(),
    startDate: dateQuerySchema.optional(),
    endDate: dateQuerySchema.optional(),
    accountId: idQuerySchema.optional(),
    accountIds: idListQuerySchema.optional(),
    platform: Joi.string().valid(...supportedAdPlatforms).optional(),
    limit: positiveIntegerQuerySchema.optional(),
    debug: Joi.boolean().optional(),
    forceFresh: Joi.boolean().optional(),
  }).custom(validateReportingRange),

  coreFunnelQuery: Joi.object({
    startDate: dateQuerySchema.optional(),
    endDate: dateQuerySchema.optional(),
    groupBy: Joi.string().valid('day', 'week', 'month').optional(),
    comparisonMode: Joi.string().valid('none', 'previousPeriod', 'previousDay').optional(),
    accountId: idQuerySchema.optional(),
    accountIds: idListQuerySchema.optional(),
    accountScopeKeys: accountScopeKeysSchema.optional(),
    platform: Joi.string().valid(...supportedAdPlatforms).optional(),
    platforms: providerListQuerySchema(supportedAdPlatforms),
    audienceProviders: providerListQuerySchema(audienceProviderSlugs),
    audienceSourceIds: idListQuerySchema.optional(),
    paymentProviders: providerListQuerySchema(paymentProviderSlugs),
  }).custom(validateReportingRange),

  audienceGrowthVsSpendQuery: Joi.object({
    dateFrom: dateQuerySchema.required(),
    dateTo: dateQuerySchema.optional(),
    spendProviders: providerListQuerySchema(spendProviderSlugs),
    adAccountIds: idListQuerySchema.optional(),
    campaignIds: idListQuerySchema.optional(),
    audienceProviders: providerListQuerySchema(audienceProviderSlugs),
    audienceSourceIds: idListQuerySchema.optional(),
    audienceScopeMode: Joi.string().valid('auto', 'all', 'custom').default('auto'),
    paymentProviders: providerListQuerySchema(paymentProviderSlugs),
    audienceMetric: Joi.string().valid('growth', 'total').default('growth'),
    groupBy: Joi.string().valid('day').default('day'),
    aggregateSpend: Joi.boolean().default(true),
    aggregateAudience: Joi.boolean().default(true),
  }).custom((value, helpers) => {
    const typedValue = value as { dateFrom?: string; dateTo?: string };
    const dateTo = typedValue.dateTo || typedValue.dateFrom;

    return validateReportingRange({ ...typedValue, dateTo }, helpers, typedValue.dateFrom, dateTo);
  }).messages({
    'any.invalid': 'dateTo must be on or after dateFrom',
  }),

  organicSocialReportQuery: Joi.object({
    dateFrom: dateQuerySchema.required(),
    dateTo: dateQuerySchema.optional(),
    providers: providerListQuerySchema(organicSocialProviderSlugs),
    sourceIds: idListQuerySchema.optional(),
    sourceKeys: Joi.array().items(organicSocialSourceKeyQuerySchema).single().optional(),
  }).custom((value, helpers) => {
    const typedValue = value as { dateFrom?: string; dateTo?: string };
    const dateTo = typedValue.dateTo || typedValue.dateFrom;

    return validateReportingRange({ ...typedValue, dateTo }, helpers, typedValue.dateFrom, dateTo);
  }).messages({
    'any.invalid': 'dateTo must be on or after dateFrom',
  }),

  domainRatingReportQuery: Joi.object({
    startDate: dateQuerySchema.required(),
    endDate: dateQuerySchema.required(),
  }).custom(validateReportingRange),

  connectAttributionProvider: Joi.object({
    accountName: Joi.string().trim().min(2).max(120).allow('', null).optional(),
    externalAccountId: Joi.string().trim().max(255).allow('', null).optional(),
    apiToken: Joi.string().trim().min(10).max(1024).required(),
    webhookSecret: Joi.string().trim().min(6).max(512).allow('', null).optional(),
    metadata: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    apps: Joi.array().items(Joi.object({
      externalAppId: Joi.string().trim().min(1).max(255).required(),
      name: Joi.string().trim().min(1).max(120).required(),
      appPlatform: Joi.string().valid('ios', 'android', 'other').required(),
      bundleId: Joi.string().trim().max(255).allow('', null).optional(),
      appStoreId: Joi.string().trim().max(255).allow('', null).optional(),
      timezone: Joi.string().trim().max(100).allow('', null).optional(),
      currency: currencySchema.allow('', null).optional(),
      isSelected: Joi.boolean().optional(),
      metadata: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    }).required()).min(1).required(),
  }),

  syncAttributionProvider: Joi.object({
    startDate: dateQuerySchema.optional(),
    endDate: dateQuerySchema.optional(),
    pullEvents: Joi.boolean().optional(),
    pullCohorts: Joi.boolean().optional(),
    pullLinks: Joi.boolean().optional(),
  }).custom((value, helpers) => {
    const typedValue = value as { startDate?: string; endDate?: string };

    if (typedValue.endDate && !typedValue.startDate) {
      return helpers.error('any.invalid');
    }

    if (typedValue.startDate && typedValue.endDate && typedValue.endDate < typedValue.startDate) {
      return helpers.error('any.invalid');
    }

    return value;
  }),

  connectStripePayments: Joi.object({
    apiKey: Joi.string().trim().min(20).max(255).required(),
  }),

  connectAppleIapPayments: Joi.object({
    appName: Joi.string().trim().min(2).max(120).required(),
    bundleId: Joi.string().trim().min(3).max(255).required(),
    appAppleId: Joi.string().trim().max(255).allow('', null).optional(),
    issuerId: Joi.string().trim().min(6).max(191).required(),
    keyId: Joi.string().trim().min(6).max(191).required(),
    privateKey: Joi.string().trim().min(40).max(8192).required(),
    webhookSecret: Joi.string().trim().min(6).max(512).required(),
    environment: Joi.string().valid('sandbox', 'production').required(),
  }),

  connectGooglePlayPayments: Joi.object({
    appName: Joi.string().trim().min(2).max(120).required(),
    packageName: Joi.string().trim().min(3).max(255).required(),
    serviceAccountJson: Joi.string().trim().min(40).max(20000).required(),
    webhookSecret: Joi.string().trim().min(6).max(512).required(),
    productCatalogJson: Joi.string().trim().max(20000).allow('', null).optional(),
  }),

  connectWayForPayPayments: Joi.object({
    merchantAccount: Joi.string().trim().min(3).max(191).required(),
    secretKey: Joi.string().trim().min(6).max(255).required(),
  }),

  connectPaddlePayments: Joi.object({
    apiKey: Joi.string().trim().min(12).max(512).required(),
    webhookSecret: Joi.string().trim().min(8).max(512).required(),
    environment: Joi.string().valid('production', 'sandbox').required(),
  }),

  manualConnectWhatsAppMessaging: Joi.object({
    wabaId: Joi.string().trim().max(255).allow('', null).optional(),
    phoneNumberId: Joi.string().trim().min(3).max(255).required(),
    displayName: Joi.string().trim().max(255).allow('', null).optional(),
    accessToken: Joi.string().trim().max(4096).allow('', null).optional(),
    webhookVerifyToken: Joi.string().trim().min(6).max(512).allow('', null).optional(),
    permissions: Joi.array().items(Joi.string().trim().max(120)).allow(null).optional(),
    metadata: Joi.object().unknown(true).allow(null).optional(),
  }),

  manualConnectMetaMessaging: Joi.object({
    provider: Joi.string().valid('instagram_messaging', 'facebook_messenger').required(),
    providerAccountId: Joi.string().trim().min(3).max(255).required(),
    displayName: Joi.string().trim().max(255).allow('', null).optional(),
    accessToken: Joi.string().trim().max(4096).allow('', null).optional(),
    webhookVerifyToken: Joi.string().trim().min(6).max(512).allow('', null).optional(),
    permissions: Joi.array().items(Joi.string().trim().max(120)).allow(null).optional(),
    metadata: Joi.object().unknown(true).allow(null).optional(),
  }),

  metaMessagingProviderQuery: Joi.object({
    provider: Joi.string().valid('instagram_messaging', 'facebook_messenger').required(),
  }),

  startMetaMessagingAuth: Joi.object({
    provider: Joi.string().valid('instagram_messaging', 'facebook_messenger').required(),
  }),

  startWhatsAppMessagingAuth: Joi.object({}).unknown(false),

  completeMetaMessagingAuth: Joi.object({
    provider: Joi.string().valid('instagram_messaging', 'facebook_messenger').required(),
    code: Joi.string().required(),
    state: Joi.string().required(),
  }),

  completeWhatsAppMessagingAuth: Joi.object({
    code: Joi.string().required(),
    state: Joi.string().required(),
  }),

  selectMetaMessagingAccounts: Joi.object({
    provider: Joi.string().valid('instagram_messaging', 'facebook_messenger').required(),
    accountIds: Joi.array().items(Joi.string().trim().min(1).max(512)).required(),
  }),

  selectWhatsAppMessagingAccounts: Joi.object({
    accountIds: Joi.array().items(Joi.string().trim().min(1).max(512)).required(),
  }),

  startShopifyPayments: Joi.object({
    shop: Joi.string().trim().min(2).max(255).required(),
    redirectUri: Joi.string().uri().required(),
  }),

  completeShopifyPayments: Joi.object({
    code: Joi.string().trim().min(1).max(1024).required(),
    state: Joi.string().trim().min(8).max(255).required(),
    shop: Joi.string().trim().min(3).max(255).required(),
    hmac: Joi.string().trim().min(16).max(255).required(),
    platform: Joi.string().valid('shopify').optional(),
    host: Joi.string().trim().max(500).allow('', null).optional(),
    timestamp: Joi.alternatives().try(Joi.string().trim().max(40), Joi.number()).optional(),
  }).unknown(false),

  updateTelegram: Joi.object({
    isEnabled: Joi.boolean().required(),
  }),

  updateTelegramTrackingSettings: Joi.object({
    botUsername: Joi.string().trim().min(5).max(100).required(),
  }),

  updateTelegramCustomerBotSenderSettings: Joi.object({
    botToken: Joi.string().trim().min(20).max(512).allow('', null).optional(),
    chatUsername: Joi.string().trim().min(5).max(100).required(),
  }),

  connectTelegramChannel: Joi.object({
    channelUsername: Joi.string().trim().min(5).max(100).required(),
  }),

  createSlackTrackedLink: Joi.object({
    connectionId: Joi.string().uuid().required(),
    destinationUrl: Joi.string().uri({ scheme: ['http', 'https'] }).max(2000).required(),
    source: Joi.string().trim().max(150).allow('', null).optional(),
    medium: Joi.string().trim().max(150).allow('', null).optional(),
    campaign: Joi.string().trim().max(255).allow('', null).optional(),
    content: Joi.string().trim().max(255).allow('', null).optional(),
    term: Joi.string().trim().max(255).allow('', null).optional(),
    slackUserId: Joi.string().trim().max(255).allow('', null).optional(),
    email: Joi.string().email().allow('', null).optional(),
    anonymousId: Joi.string().trim().max(255).allow('', null).optional(),
    sessionId: Joi.string().trim().max(255).allow('', null).optional(),
  }),

  createDiscordTrackedLink: Joi.object({
    connectionId: Joi.string().uuid().required(),
    destinationUrl: Joi.string().uri({ scheme: ['http', 'https'] }).max(2000).required(),
    source: Joi.string().trim().max(150).allow('', null).optional(),
    medium: Joi.string().trim().max(150).allow('', null).optional(),
    campaign: Joi.string().trim().max(255).allow('', null).optional(),
    content: Joi.string().trim().max(255).allow('', null).optional(),
    term: Joi.string().trim().max(255).allow('', null).optional(),
    discordUserId: Joi.string().trim().max(255).allow('', null).optional(),
    email: Joi.string().email().allow('', null).optional(),
    anonymousId: Joi.string().trim().max(255).allow('', null).optional(),
    sessionId: Joi.string().trim().max(255).allow('', null).optional(),
  }),

  createTelegramTrackedLink: Joi.object({
    telegramChatConnectionId: Joi.string().uuid().required(),
    destinationType: Joi.string().valid('channel', 'bot', 'external').required(),
    destinationUrl: Joi.when('destinationType', {
      is: 'external',
      then: Joi.string().uri({ scheme: ['http', 'https'] }).max(2000).required(),
      otherwise: Joi.string().uri({ scheme: ['http', 'https'] }).max(2000).allow('', null).optional(),
    }),
    source: Joi.string().trim().max(120).allow('', null).optional(),
    medium: Joi.string().trim().max(120).allow('', null).optional(),
    campaign: Joi.string().trim().max(160).allow('', null).optional(),
    content: Joi.string().trim().max(160).allow('', null).optional(),
    term: Joi.string().trim().max(160).allow('', null).optional(),
    adPlatform: Joi.string().trim().max(60).allow('', null).optional(),
    adAccountId: Joi.string().trim().max(160).allow('', null).optional(),
    campaignId: Joi.string().trim().max(160).allow('', null).optional(),
    adSetId: Joi.string().trim().max(160).allow('', null).optional(),
    adId: Joi.string().trim().max(160).allow('', null).optional(),
  }),

  updateTelegramTrackedLink: Joi.object({
    destinationUrl: Joi.string().uri({ scheme: ['http', 'https'] }).max(2000).allow('', null).optional(),
    source: Joi.string().trim().max(120).allow('', null).optional(),
    medium: Joi.string().trim().max(120).allow('', null).optional(),
    campaign: Joi.string().trim().max(160).allow('', null).optional(),
    content: Joi.string().trim().max(160).allow('', null).optional(),
    term: Joi.string().trim().max(160).allow('', null).optional(),
    adPlatform: Joi.string().trim().max(60).allow('', null).optional(),
    adAccountId: Joi.string().trim().max(160).allow('', null).optional(),
    campaignId: Joi.string().trim().max(160).allow('', null).optional(),
    adSetId: Joi.string().trim().max(160).allow('', null).optional(),
    adId: Joi.string().trim().max(160).allow('', null).optional(),
    isActive: Joi.boolean().optional(),
  }).min(1),

  createSmartLinkPage: Joi.object({
    templateId: Joi.string().trim().required(),
    name: Joi.string().trim().max(140).allow('', null).optional(),
  }),

  createTrackingProfile: Joi.object({
    name: Joi.string().trim().max(140).required(),
    description: Joi.string().trim().max(500).allow('', null).optional(),
    isDefault: Joi.boolean().optional(),
  }),

  updateTrackingProfile: Joi.object({
    name: Joi.string().trim().max(140).allow('', null).optional(),
    description: Joi.string().trim().max(500).allow('', null).optional(),
    isDefault: Joi.boolean().optional(),
  }).min(1),

  createTrackingProviderConfig: trackingProviderConfigSchema.keys({
    provider: Joi.string().valid(...trackingProviderValues).required(),
    config: Joi.object().unknown(true).required(),
  }),

  updateTrackingProviderConfig: trackingProviderConfigSchema.min(1),

  duplicateSmartLinkPage: Joi.object({ revision: Joi.number().integer().min(0).optional() }),
  archiveSmartLinkPage: Joi.object({ revision: Joi.number().integer().min(0).required() }),
  saveSmartLinkPage: Joi.object({
    revision: Joi.number().integer().min(0).required(),
    name: Joi.string().trim().max(140).allow('', null).optional(),
    slug: Joi.string().trim().max(80).allow('', null).optional(),
    status: Joi.string().valid(...smartLinkPageStatusValues).optional(),
    trackingProfileId: Joi.string().trim().max(120).allow('', null).optional(),
    trafficMode: Joi.string().valid(...smartLinkPageTrafficModeValues).optional(),
    preserveQueryParams: Joi.boolean().optional(),
    appendAdpulseClickId: Joi.boolean().optional(),
    variants: Joi.array().items(smartLinkPageVariantSchema).optional(),
  }).min(1),

  renderPublicSmartLinkPage: Joi.object({
    visitorId: Joi.string().trim().max(120).required(),
    sessionId: Joi.string().trim().max(120).allow('', null).optional(),
    selectedVariantId: Joi.string().trim().max(80).allow('', null).optional(),
    currentUrl: Joi.string().max(2000).required(),
    referrer: Joi.string().max(1000).allow('', null).optional(),
  }),

  recordPublicSmartLinkPageEvent: Joi.object({
    visitorId: Joi.string().trim().max(120).required(),
    sessionId: Joi.string().trim().max(120).allow('', null).optional(),
    visitId: Joi.string().trim().max(120).allow('', null).optional(),
    visitProof: Joi.string().trim().max(300).allow('', null).optional(),
    variantId: Joi.string().trim().max(120).allow('', null).optional(),
    clickId: Joi.string().trim().max(120).allow('', null).optional(),
    eventName: Joi.string().valid(...smartLinkEventNameValues).required(),
    currentUrl: Joi.string().max(2000).allow('', null).optional(),
    referrer: Joi.string().max(1000).allow('', null).optional(),
    providerDispatchStatus: Joi.object().unknown(true).allow(null).optional(),
    metadata: Joi.object().unknown(true).allow(null).optional(),
  }),

  consumePublicTrackingToken: Joi.object({
    token: Joi.string().trim().max(120).required(),
    eventType: Joi.string().trim().max(120).required(),
    sourcePlatform: Joi.string().trim().max(120).required(),
    occurredAt: timestampSchema.allow('', null).optional(),
    eventId: Joi.string().trim().max(191).allow('', null).optional(),
    externalUserId: Joi.string().trim().max(191).allow('', null).optional(),
    externalSourceId: Joi.string().trim().max(191).allow('', null).optional(),
  }),

  updateReportConfig: Joi.object({
    timezone: Joi.string().max(100).custom((value, helpers) =>
      canonicalReportingTimezone(value) || helpers.message({ custom: 'timezone must be a named IANA timezone' }),
    ).required(),
    deliveryTime: Joi.string().pattern(/^([01]\d|2[0-3]):([0-5]\d)$/).required(),
    deliveryCadence: Joi.string().valid('daily', 'weekly').required(),
    deliveryWeekday: Joi.number().integer().min(0).max(6).required(),
    reportPeriod: Joi.string().valid('yesterday', 'last3Days', 'last7Days').required(),
    comparisonMode: Joi.string().valid('none', 'previousPeriod', 'previousDay').required(),
    funnelType: Joi.string().valid(...funnelTypeValues).optional(),
    primaryKpi: Joi.string().valid(...primaryKpiValues).optional(),
    primaryKpiMode: Joi.string().valid('auto', 'manual').optional(),
    includedPlatforms: Joi.array().items(Joi.string().valid(...supportedAdPlatforms)).required(),
    includedAccountIds: Joi.array().items(Joi.string().uuid()).required(),
    deliveryChannels: Joi.array().items(Joi.string().valid('email', 'telegram', 'slack')).required(),
    reportContentMode: Joi.string().valid('standard', 'custom').optional(),
    customReportTemplate: Joi.string().max(16000).allow('', null).optional(),
    isEnabled: Joi.boolean().required(),
    dailyBriefEnabled: Joi.boolean().optional(),
    urgentAlertsEnabled: Joi.boolean().optional(),
    quietHoursStart: Joi.string().pattern(/^([01]\d|2[0-3]):([0-5]\d)$/).allow(null).optional(),
    quietHoursEnd: Joi.string().pattern(/^([01]\d|2[0-3]):([0-5]\d)$/).allow(null).optional(),
    minimumSeverity: Joi.string().valid('critical', 'high', 'medium', 'low').optional(),
    weakSignalAlertsEnabled: Joi.boolean().optional(),
  }),

  generateReport: Joi.object({
    startDate: dateQuerySchema.optional(),
    endDate: dateQuerySchema.optional(),
    includeComparison: Joi.boolean().optional(),
    comparisonMode: Joi.string().valid('none', 'previousPeriod', 'previousDay').optional(),
    platform: Joi.string().valid(...supportedAdPlatforms).optional(),
    platforms: Joi.array().items(Joi.string().valid(...supportedAdPlatforms)).min(1).optional(),
    accountId: idQuerySchema.optional(),
    accountIds: Joi.array().items(idQuerySchema).min(1).optional(),
    accountScopeKeys: accountScopeKeysSchema.optional(),
    status: Joi.string().valid('all', 'enabled', 'paused', 'removed').optional(),
    attributionModel: Joi.string().valid(...SUPPORTED_ATTRIBUTION_MODELS).optional(),
  }).custom(validateReportingRange),

  reportBreakdown: Joi.object({
    startDate: dateQuerySchema.optional(),
    endDate: dateQuerySchema.optional(),
    platform: Joi.string().valid('meta', 'google', 'tiktok', 'linkedin', 'reddit').optional(),
    accountId: Joi.string().trim().min(1).optional(),
    status: Joi.string().valid('all', 'enabled', 'paused', 'removed').optional(),
    attributionModel: Joi.string().valid(...SUPPORTED_ATTRIBUTION_MODELS).optional(),
    campaignId: Joi.string().trim().min(1).optional(),
    entityLevel: Joi.string().valid('campaign', 'adset', 'ad').optional(),
  }).custom(validateReportingRange),

  createChangeMarker: Joi.object({
    accountId: Joi.string().trim().min(1).allow(null).optional(),
    platform: Joi.string().valid('meta', 'google', 'tiktok', 'linkedin', 'reddit').allow(null).optional(),
    campaignId: Joi.string().trim().min(1).allow('', null).optional(),
    subcampaignId: Joi.string().trim().min(1).allow('', null).optional(),
    date: dateQuerySchema.required(),
    type: Joi.string().valid(...changeMarkerTypeSlugValues).required(),
    category: Joi.string().valid(...changeMarkerCategoryValues).allow('', null).optional(),
    note: Joi.string().max(changeMarkerNoteMaxLength).allow('', null).optional(),
  }),

  updateChangeMarker: Joi.object({
    accountId: Joi.string().trim().min(1).allow(null).optional(),
    platform: Joi.string().valid('meta', 'google', 'tiktok', 'linkedin', 'reddit').allow(null).optional(),
    campaignId: Joi.string().trim().min(1).allow('', null).optional(),
    subcampaignId: Joi.string().trim().min(1).allow('', null).optional(),
    date: dateQuerySchema.optional(),
    type: Joi.string().valid(...changeMarkerTypeSlugValues).optional(),
    category: Joi.string().valid(...changeMarkerCategoryValues).allow('', null).optional(),
    note: Joi.string().max(changeMarkerNoteMaxLength).allow('', null).optional(),
  }).min(1),
};


export const audienceSchemas = {
  publicEvent: Joi.object({
    projectId: Joi.string().trim().max(80).allow('', null).optional(),
    event: Joi.string().valid('signup', 'lead', 'purchase', 'refund', 'join', 'leave', 'click', 'custom').required(),
    customEventType: Joi.string().trim().max(100).allow('', null).optional(),
    externalId: Joi.string().trim().max(255).allow('', null).optional(),
    externalEventId: Joi.string().trim().max(255).allow('', null).optional(),
    provider: Joi.string().trim().max(80).allow('', null).optional(),
    providerAccountId: Joi.string().trim().max(255).allow('', null).optional(),
    providerUserId: Joi.string().trim().max(255).allow('', null).optional(),
    username: Joi.string().trim().max(255).allow('', null).optional(),
    email: Joi.string().email().allow('', null).optional(),
    phone: Joi.string().trim().max(80).allow('', null).optional(),
    name: Joi.string().trim().max(255).allow('', null).optional(),
    firstName: Joi.string().trim().max(120).allow('', null).optional(),
    lastName: Joi.string().trim().max(120).allow('', null).optional(),
    avatarUrl: Joi.string().uri().max(2000).allow('', null).optional(),
    sourceId: Joi.string().trim().max(255).allow('', null).optional(),
    sourceName: Joi.string().trim().max(255).allow('', null).optional(),
    sourceType: Joi.string().trim().max(80).allow('', null).optional(),
    joinedAt: timestampSchema.allow('', null).optional(),
    leftAt: timestampSchema.allow('', null).optional(),
    utmSource: Joi.string().trim().max(150).allow('', null).optional(),
    utmMedium: Joi.string().trim().max(150).allow('', null).optional(),
    utmCampaign: Joi.string().trim().max(255).allow('', null).optional(),
    utmContent: Joi.string().trim().max(255).allow('', null).optional(),
    utmTerm: Joi.string().trim().max(255).allow('', null).optional(),
    clickId: Joi.string().trim().max(255).allow('', null).optional(),
    sessionId: Joi.string().trim().max(255).allow('', null).optional(),
    amount: moneyAmountSchema.allow(null).optional(),
    currency: currencySchema.allow('', null).optional(),
    properties: Joi.object().pattern(Joi.string(), Joi.any()).allow(null).optional(),
    occurredAt: timestampSchema.allow('', null).optional(),
  }).custom((value, helpers) => {
    if (value.event === 'purchase' && (typeof value.amount !== 'number' || !value.currency)) {
      return helpers.error('purchase.incomplete');
    }

    return value;
  }).messages({ 'purchase.incomplete': 'Purchase events need an amount and a currency' }),

  mergePeople: Joi.object({
    duplicatePersonId: Joi.string().uuid().required(),
  }),

  addIdentity: Joi.object({
    provider: Joi.string().trim().min(1).max(80).required(),
    providerAccountId: Joi.string().trim().max(255).allow('', null).optional(),
    providerUserId: Joi.string().trim().max(255).allow('', null).optional(),
    externalId: Joi.string().trim().max(255).allow('', null).optional(),
    username: Joi.string().trim().max(255).allow('', null).optional(),
    email: Joi.string().email().allow('', null).optional(),
    phone: Joi.string().trim().max(80).allow('', null).optional(),
    displayName: Joi.string().trim().max(255).allow('', null).optional(),
  }).or('providerUserId', 'externalId', 'username', 'email', 'phone', 'displayName'),
};


export const settingsSchemas = {
  updateProfile: Joi.object({
    name: Joi.string().min(1).max(100).optional(),
    bio: Joi.string().max(500).allow('').optional(),
    birthdate: Joi.date().max('now').allow(null).optional(),
    preferredCurrency: currencySchema.optional(),
  }),

  requestEmailUpdate: Joi.object({
    newEmail: Joi.string().trim().lowercase().email().required(),
  }),

  verifyEmailUpdate: Joi.object({
    token: Joi.string().uuid().required(),
  }),

  disableReportEmailDelivery: Joi.object({
    token: Joi.string().min(1).required(),
  }),

  connectSocial: Joi.object({
    provider: Joi.string().valid('google', 'apple', 'facebook').required(),
    authToken: Joi.string().required(),
  }),

  deleteAccount: Joi.object({
    password: Joi.string().optional(), // Required only if user has password
  }),
};
