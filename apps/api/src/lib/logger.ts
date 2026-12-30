import { classifyOperationalError, operationalErrorCodes } from './operationalError';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogContext = Record<string, unknown>;

// Free-form context, SDK objects and exception messages are never serialized.
const numericFields = new Set([
  'status', 'statusCode', 'durationMs', 'count', 'attempt', 'attempts', 'rowCount', 'retryAfterMs',
  'accountCount', 'campaignCount', 'processedCount', 'errorCount', 'successCount', 'batchSize',
  'processedRuns', 'skippedRuns', 'rowsUpserted', 'rowsSkipped', 'backfilledRuns', 'lowerLevelAccounts', 'fallbackAccounts',
  'processedPurchases', 'backfilledPurchases', 'skippedPurchases', 'deletedCredits', 'createdCredits', 'remainingPurchases',
  'changeMarkerCount', 'reportRowCount', 'syncedAccountCount', 'syncedDays', 'failedAccountCount', 'pageCount', 'lagDays',
  'workspaceCount', 'completeCount', 'incompleteCount', 'failedCount', 'skippedCount', 'changedCount', 'conversionCount',
  'adAccountCount', 'audienceConnectionCount', 'paymentWorkspaceCount', 'overdueCount', 'ambiguousDeliveryCount', 'skippedValueCount',
  'checkpointAgeMs', 'nextRetryInMs', 'requestCount', 'deduplicatedCount', 'queuedCount', 'throttledCount', 'peakConcurrency',
]);
const booleanFields = new Set(['success', 'dryRun', 'retryable', 'configured', 'complete']);
const paymentCountFields = new Set(['paymentCount', 'refundCount', 'storedPaymentCount', 'storedRefundCount']);
const coverageStates = ['COMPLETE', 'EMPTY', 'PARTIAL', 'FAILED', 'UNSUPPORTED'];
const providers = [
  'meta', 'google', 'linkedin', 'tiktok', 'reddit', 'youtube', 'threads', 'x', 'instagram', 'facebook_page', 'facebook', 'slack',
  'discord', 'telegram', 'whatsapp', 'stripe', 'shopify', 'paddle', 'wayforpay', 'apple', 'apple_iap', 'google_play', 'appsflyer',
  'frankfurter', 'ahrefs', 'other',
];
// A text field is written only when its value is one of these words. Any other value is dropped, never shortened or masked.
const enumFields = new Map<string, Set<string>>([
  ['provider', new Set(providers)],
  ['platform', new Set(providers)],
  ['stage', new Set([
    'ads', 'audience', 'payments', 'campaign', 'performance', 'conversion', 'attribution', 'payment_sync', 'report_live_read',
    'report_metric_fallback', 'report_delivery', 'session_refresh', 'core_funnel',
  ])],
  ['outcome', new Set(['complete', 'incomplete', 'failed', 'skipped', 'cancelled', 'superseded', 'unavailable', 'ambiguous'])],
  ['retryStatus', new Set(['none', 'scheduled', 'exhausted', 'recovered'])],
  ['errorCode', new Set<string>(operationalErrorCodes)],
  ['campaign', new Set(coverageStates)],
  ['performance', new Set(coverageStates)],
  ['conversion', new Set(coverageStates)],
]);
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'OTHER']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const sunsetVersionFormats: ReadonlyMap<string, RegExp> = new Map([
  ['google_ads', /^v[1-9]\d{0,2}$/],
  ['meta_ads', /^v[1-9]\d{0,2}\.\d$/],
  ['linkedin', /^20\d{2}(?:0[1-9]|1[0-2])$/],
  ['shopify', /^20\d{2}-(?:0[1-9]|1[0-2])$/],
]);

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function write(level: LogLevel, event: string, context: LogContext = {}) {
  const fields: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(context)) {
    if (numericFields.has(key) && typeof value === 'number' && Number.isFinite(value)) fields[key] = value;
    if (paymentCountFields.has(key) && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) fields[key] = value;
    if (booleanFields.has(key) && typeof value === 'boolean') fields[key] = value;
    if (typeof value === 'string' && enumFields.get(key)?.has(value)) fields[key] = value;
  }

  if (event === 'provider_api_version_expiring' && typeof context.provider === 'string') {
    const format = sunsetVersionFormats.get(context.provider);
    if (format && typeof context.version === 'string' && format.test(context.version)) {
      fields.provider = context.provider;
      fields.version = context.version;
      if (typeof context.recommended === 'string' && format.test(context.recommended)) fields.recommended = context.recommended;
      if (context.sunset === null || isCalendarDate(context.sunset)) fields.sunset = context.sunset;
      if (typeof context.daysLeft === 'number' && Number.isSafeInteger(context.daysLeft)) fields.daysLeft = context.daysLeft;
    }
  }

  if (event === 'silent_daily_snapshot_incomplete') {
    if (isCalendarDate(context.snapshotDate)) fields.snapshotDate = context.snapshotDate;
    if (context.completeness === 'partial' || context.completeness === 'unavailable') fields.completeness = context.completeness;
    if (typeof context.unavailableAccountCount === 'number' && Number.isSafeInteger(context.unavailableAccountCount)
      && context.unavailableAccountCount >= 0) fields.unavailableAccountCount = context.unavailableAccountCount;
  }

  if (typeof context.requestId === 'string' && uuid.test(context.requestId)) fields.requestId = context.requestId;
  if (typeof context.method === 'string' && methods.has(context.method)) fields.method = context.method;
  // Callers supply only a registered route template through requestRoute().
  if (typeof context.route === 'string') fields.route = context.route;
  if (context.error !== undefined) {
    fields.error = context.error instanceof Error ? 'exception' : 'failure';
    if (context.error instanceof Error) fields.errorCode ??= classifyOperationalError(context.error);
  }

  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, event, ...fields });
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug(event: string, context?: LogContext) {
    if (process.env.NODE_ENV === 'development') write('debug', event, context);
  },
  info(event: string, context?: LogContext) {
    write('info', event, context);
  },
  warn(event: string, context?: LogContext) {
    write('warn', event, context);
  },
  error(event: string, context?: LogContext) {
    write('error', event, context);
  },
};
