import * as Sentry from '@sentry/node';
import type { Request } from 'express';
import { captureHttpResponseFailure, captureObservabilityEvent, identifyUserInObservability, initializeObservability } from '../../lib/observability';

jest.mock('@sentry/node', () => ({ init: jest.fn(), captureMessage: jest.fn() }));

describe('observability privacy', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    process.env.SENTRY_DSN = 'https://public@example.test/1';
    process.env.POSTHOG_API_KEY = 'synthetic-project-ingestion-key';
    process.env.ADPULSE_TELEMETRY_ENABLED = 'true';
    initializeObservability();
  });

  afterEach(() => {
    delete process.env.SENTRY_DSN;
    delete process.env.POSTHOG_API_KEY;
    delete process.env.ADPULSE_TELEMETRY_ENABLED;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  const req = {
    method: 'POST',
    path: '/password-reset/confirm/synthetic-uid/synthetic-token',
    originalUrl: '/password-reset/confirm/synthetic-uid/synthetic-token?code=synthetic-code',
    route: { path: '/password-reset/confirm/:uid/:token' },
    headers: { authorization: 'Bearer synthetic-auth', cookie: 'synthetic-cookie' },
  } as unknown as Request;

  it('sends no product event from the community edition, even with a PostHog key', async () => {
    await captureObservabilityEvent({ distinctId: 'user-id', event: 'password_reset_completed', req });
    await identifyUserInObservability({ id: 'user-id' } as never);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not send logs, breadcrumbs or request data in a Sentry event', async () => {
    captureHttpResponseFailure({ req, statusCode: 401 });
    const message = 'HTTP 401 POST /password-reset/confirm/:uid/:token (response_finish)';
    expect(Sentry.captureMessage).toHaveBeenCalledWith(message, 'warning');
    const config = jest.mocked(Sentry.init).mock.calls[0][0]!;
    expect(config.defaultIntegrations).toBe(false);
    const event = await config.beforeSend!({
      type: undefined,
      message,
      request: { url: req.originalUrl, headers: req.headers as Record<string, string> },
      breadcrumbs: [{ message: 'synthetic-breadcrumb' }],
      extra: { raw: 'synthetic-exception-data' },
      spans: [{ description: 'synthetic-span' }] as never,
    }, {});
    expect(event).toMatchObject({ message });
    expect(JSON.stringify(event)).not.toContain('synthetic-');
  });
});
