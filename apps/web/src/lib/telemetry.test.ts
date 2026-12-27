import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sentryInit: vi.fn(),
  captureMessage: vi.fn(),
  setTag: vi.fn(),
}));

vi.mock('@sentry/react', () => ({
  init: mocks.sentryInit,
  captureMessage: mocks.captureMessage,
  withScope: (callback: (scope: { setTag: typeof mocks.setTag }) => void) => callback({ setTag: mocks.setTag }),
}));

async function init() {
  vi.resetModules();
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1');
  vi.stubEnv('VITE_ADPULSE_TELEMETRY_ENABLED', 'true');
  const telemetry = await import('./telemetry');
  telemetry.initTelemetry();
  return telemetry;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('telemetry privacy', () => {
  it('hands product events with route names to the edition, and to nobody in the community edition', async () => {
    vi.resetModules();
    const telemetry = await import('./telemetry');
    const { communityExtension, installWebExtension } = await import('../webExtension');
    expect(() => telemetry.trackPageView('/app/settings')).not.toThrow();

    const sink = { init: vi.fn(), identify: vi.fn(), reset: vi.fn(), capture: vi.fn() };
    installWebExtension({ ...communityExtension, telemetry: sink });
    telemetry.initTelemetry();
    telemetry.trackPageView('/auth/reset-password/synthetic-user/synthetic-reset?webhookToken=synthetic-webhook#synthetic-fragment');
    expect(sink.init).toHaveBeenCalledTimes(1);
    expect(sink.capture).toHaveBeenCalledWith('page_view', { path: '/reset-password/:uidb64/:token' });
  });

  it('stays silent until the operator turns telemetry on', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.test/1');
    const { captureFrontendException, initTelemetry } = await import('./telemetry');
    initTelemetry();
    captureFrontendException(new Error('synthetic'));
    expect(mocks.sentryInit).not.toHaveBeenCalled();
    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });

  it('drops SDK-enriched requests, exceptions, breadcrumbs, spans and user context', async () => {
    const { captureFrontendException } = await init();
    window.history.replaceState({}, '', '/app/integrations?code=synthetic-callback');
    captureFrontendException(Object.assign(new Error('synthetic-provider-token'), {
      method: 'POST',
      status: 401,
      path: '/auth/callback?state=synthetic-state',
    }), { password: 'synthetic-password' });
    expect(mocks.captureMessage).toHaveBeenCalledWith('Frontend error', 'error');
    expect(mocks.setTag).toHaveBeenCalledWith('http_status', 401);
    const config = mocks.sentryInit.mock.calls[0][0];
    const output = config.beforeSend({
      message: 'synthetic-error',
      request: { url: window.location.href, headers: { Authorization: 'Bearer synthetic-auth', Cookie: 'synthetic-cookie' } },
      breadcrumbs: [{ message: 'synthetic-breadcrumb' }],
      exception: { values: [{ value: 'synthetic-exception' }] },
      contexts: { api_request: { error: 'synthetic-context' } },
      tags: { http_status: 401, http_method: 'POST', other: 'synthetic-tag' },
    });
    expect(output.tags).toEqual({ route: '/app/integrations', http_status: 401, http_method: 'POST' });
    expect(JSON.stringify(output)).not.toContain('synthetic-');
    expect(config.beforeSendTransaction({ spans: [{ description: 'synthetic-span' }] })).toBeNull();
  });
});
