import { isSelfHosted } from '../config/deployment';
import * as Sentry from '@sentry/node';
import type { Request } from 'express';
import { serverExtension, type ObservedUser, type ProductEvent } from '../serverExtension';
import { logger } from './logger';
import { requestMethod, requestRoute } from './requestDiagnostics';

let sentryEnabled = false;

interface HttpFailureInput {
  req?: Request;
  statusCode: number;
  source?: 'error_handler' | 'response_finish';
}

export function initializeObservability() {
  if (isSelfHosted() && process.env.ADPULSE_TELEMETRY_ENABLED !== 'true') return;

  const dsn = process.env.SENTRY_DSN;
  if (dsn) {
    Sentry.init({
      dsn,
      environment: process.env.NODE_ENV || 'development',
      defaultIntegrations: false,
      sendDefaultPii: false,
      tracesSampleRate: 0,
      beforeSend(event) {
        // This client sends only messages built by captureHttpResponseFailure.
        if (!event.message || event.exception) return null;
        return {
          type: event.type,
          event_id: event.event_id,
          timestamp: event.timestamp,
          environment: event.environment,
          platform: event.platform,
          level: event.level,
          message: event.message,
          fingerprint: [event.message],
        };
      },
      beforeSendTransaction: () => null,
    });
    sentryEnabled = true;
    logger.info('observability_sentry_initialized');
  }
}

export function captureHttpResponseFailure({ req, statusCode, source = 'response_finish' }: HttpFailureInput) {
  if (!sentryEnabled || statusCode < 400) return;

  Sentry.captureMessage(
    `HTTP ${statusCode} ${requestMethod(req)} ${requestRoute(req)} (${source})`,
    statusCode >= 500 ? 'error' : 'warning',
  );
}

export function captureServerException(_error: unknown, req?: Request, response?: { statusCode?: number }) {
  captureHttpResponseFailure({ req, statusCode: response?.statusCode ?? 500, source: 'error_handler' });
}

/** Product events go to the edition's own telemetry. The community edition has none. */
export async function identifyUserInObservability(user: ObservedUser) {
  await serverExtension().telemetry?.identify(user);
}

export async function captureObservabilityEvent(event: ProductEvent) {
  await serverExtension().telemetry?.capture(event);
}
