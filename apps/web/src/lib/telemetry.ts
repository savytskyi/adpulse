import * as Sentry from '@sentry/react';
import type { PostHogConfig } from 'posthog-js';
import { webExtension } from '../webExtension';
import { browserRoute } from './browserRoutes';
import type { FrontendUser } from './types';

// Off unless the operator turns it on. A commercial edition decides in its own build.
const telemetryAllowed = import.meta.env.VITE_ADPULSE_TELEMETRY_ENABLED === 'true';
const sentryDsn = telemetryAllowed ? import.meta.env.VITE_SENTRY_DSN : undefined;

let sentryEnabled = false;
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** Also used for the PostHog project that a customer connects to their public pages. */
export const privatePostHogOptions = {
  autocapture: false,
  capture_pageview: false,
  capture_pageleave: false,
  capture_dead_clicks: false,
  capture_exceptions: false,
  disable_session_recording: true,
  disable_surveys: true,
  disable_external_dependency_loading: true,
  advanced_disable_flags: true,
  advanced_disable_decide: true,
  save_campaign_params: false,
  save_referrer: false,
  persistence: 'memory',
} satisfies Partial<PostHogConfig>;

export function clearLegacyAnalyticsStorage(key: string) {
  const storageKey = `ph_${key}_posthog`;
  if (!/^[a-z0-9_]+$/i.test(storageKey)) return;
  try {
    window.localStorage.removeItem(storageKey);
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Telemetry can still run when browser storage is disabled.
  }
  document.cookie = `${storageKey}=; Max-Age=0; Path=/; SameSite=Lax`;
  const labels = window.location.hostname.split('.');
  // The SDK can use a parent-domain cookie on subdomains.
  for (let index = 0; index < labels.length - 1; index += 1) {
    document.cookie = `${storageKey}=; Max-Age=0; Path=/; Domain=${labels.slice(index).join('.')}; SameSite=Lax`;
  }
}

export function initTelemetry() {
  webExtension().telemetry?.init();

  if (sentryDsn && !sentryEnabled) {
    Sentry.init({
      dsn: sentryDsn,
      environment: import.meta.env.MODE,
      defaultIntegrations: false,
      sendDefaultPii: false,
      tracesSampleRate: 0,
      beforeSend(event) {
        const status = event.tags?.http_status;
        const method = event.tags?.http_method;
        const route = browserRoute(window.location.pathname);
        return {
          type: event.type,
          event_id: event.event_id,
          timestamp: event.timestamp,
          environment: event.environment,
          platform: event.platform,
          level: 'error',
          message: 'Frontend error',
          tags: {
            route,
            ...(typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? { http_status: status } : {}),
            ...(typeof method === 'string' && methods.has(method) ? { http_method: method } : {}),
          },
          fingerprint: ['frontend_error', route],
        };
      },
      beforeSendTransaction: () => null,
    });
    sentryEnabled = true;
  }
}

export function identifyUserInTelemetry(user: FrontendUser | null) {
  if (user) webExtension().telemetry?.identify(user);
}

export function clearTelemetryUser() {
  webExtension().telemetry?.reset();
}

export function trackEvent(name: string, properties?: Record<string, unknown>) {
  webExtension().telemetry?.capture(name, properties);
}

export function trackPageView(path: string) {
  trackEvent('page_view', { path: browserRoute(path) });
}

export function captureFrontendException(error: unknown, _context?: Record<string, unknown>) {
  if (!sentryEnabled) return;

  const failure = error as { method?: string; status?: number } | null;
  Sentry.withScope((scope) => {
    if (failure?.method && methods.has(failure.method)) scope.setTag('http_method', failure.method);
    if (typeof failure?.status === 'number') scope.setTag('http_status', failure.status);
    Sentry.captureMessage('Frontend error', 'error');
  });
}
