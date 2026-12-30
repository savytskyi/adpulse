import { warnAboutExpiringProviderVersions } from '../../config/providerVersions';
import { logger } from '../../lib/logger';

describe('structured logs', () => {
  afterEach(() => jest.restoreAllMocks());

  it('emits only safe payment sync counts and approved diagnostic fields', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    logger.info('stripe_payment_sync_completed', {
      pageCount: 2, storedPaymentCount: 0, storedRefundCount: 3,
      workspaceId: 'private-workspace', paymentIntegrationId: 'private-integration',
    });
    logger.info('stripe_payment_sync_completed', {
      storedPaymentCount: 'private-value', storedRefundCount: -1,
    });
    const [valid, invalid] = log.mock.calls.map(([line]) => JSON.parse(line as string));
    expect(valid).toEqual({
      timestamp: expect.any(String), level: 'info', event: 'stripe_payment_sync_completed',
      pageCount: 2, storedPaymentCount: 0, storedRefundCount: 3,
    });
    expect(invalid).toEqual({
      timestamp: expect.any(String), level: 'info', event: 'stripe_payment_sync_completed',
    });
  });

  it('keeps approved diagnostics and discards caller-provided secrets regardless of field name', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    logger.error('provider_request_failed', {
      statusCode: 502,
      error: Object.assign(new Error('synthetic-secret'), {
        config: { headers: { Authorization: 'Bearer synthetic-auth', Cookie: 'synthetic-cookie' } },
      }),
      url: 'https://example.test/synthetic-token?webhookToken=synthetic-webhook',
      message: 'synthetic-response',
      userId: 'synthetic-user',
      payload: { unrelated: 'synthetic-password' },
    });
    const output = consoleError.mock.calls[0][0] as string;
    expect(JSON.parse(output)).toMatchObject({ event: 'provider_request_failed', statusCode: 502, error: 'exception' });
    expect(output).not.toContain('synthetic-');
  });

  it('writes operational fields only when each value is a known word', () => {
    const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    logger.warn('history_stage_finished', {
      provider: 'meta', stage: 'ads', outcome: 'incomplete', errorCode: 'rate_limited', retryStatus: 'scheduled',
      campaign: 'COMPLETE', performance: 'PARTIAL', checkpointAgeMs: 90_000, incompleteCount: 2, complete: false,
    });
    logger.warn('history_stage_finished', {
      provider: 'synthetic-secret', stage: 'ads synthetic-token', outcome: { token: 'synthetic' }, errorCode: 'Bearer synthetic',
      retryStatus: ['scheduled'], campaign: 'synthetic-campaign-name', checkpointAgeMs: 'synthetic', accountId: 'synthetic-account',
    });
    const [known, unknown] = consoleWarn.mock.calls.map(([line]) => JSON.parse(line as string));
    expect(known).toMatchObject({
      provider: 'meta', stage: 'ads', outcome: 'incomplete', errorCode: 'rate_limited', retryStatus: 'scheduled',
      campaign: 'COMPLETE', performance: 'PARTIAL', checkpointAgeMs: 90_000, incompleteCount: 2, complete: false,
    });
    expect(Object.keys(unknown).sort()).toEqual(['event', 'level', 'timestamp']);
  });

  it('emits operator-readable sunset warnings and drops unsafe version or date values', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T00:00:00.000Z'));
    const configuredVersion = process.env.AD_PULSE_GOOGLE_ADS_API_VERSION;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    process.env.AD_PULSE_GOOGLE_ADS_API_VERSION = 'v23';
    try {
      warnAboutExpiringProviderVersions();
      expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({
        event: 'provider_api_version_expiring', provider: 'google_ads', version: 'v23', sunset: '2027-02-01', daysLeft: 40, recommended: 'v26',
      });
      expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(expect.objectContaining({
        provider: 'meta_ads', version: 'v25.0', sunset: '2027-02-23', daysLeft: 62,
      }));
      logger.warn('provider_api_version_expiring', {
        provider: 'google_ads', version: 'https://example.test/secret', sunset: '2026-02-31', recommended: 'secret',
      });
      expect(JSON.parse(warn.mock.lastCall![0])).toEqual({
        timestamp: expect.any(String), level: 'warn', event: 'provider_api_version_expiring',
      });
    } finally {
      if (configuredVersion === undefined) delete process.env.AD_PULSE_GOOGLE_ADS_API_VERSION;
      else process.env.AD_PULSE_GOOGLE_ADS_API_VERSION = configuredVersion;
      jest.useRealTimers();
    }
  });

  it.each([
    [{ response: { status: 429 } }, 'rate_limited'],
    [{ response: { status: 400, data: { error: { type: 'OAuthException', code: 17, message: 'synthetic' } } } }, 'rate_limited'],
    [{ response: { status: 401, data: 'synthetic' } }, 'authorization'],
    [{ response: { status: 503 } }, 'provider_unavailable'],
    [{ response: { status: 422 } }, 'provider_rejected'],
    [{ name: 'TimeoutError' }, 'timeout'],
    [{ name: 'SchedulerLockLostError' }, 'lease_lost'],
    [{ code: 'P2034' }, 'database_conflict'],
    [{ code: 'synthetic', name: 'constructor' }, 'unexpected'],
  ])('reduces an error to a fixed code (%#)', (fields, errorCode) => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    logger.error('job_failed', { error: Object.assign(new Error('synthetic-message'), fields) });
    const output = consoleError.mock.calls[0][0] as string;
    expect(JSON.parse(output)).toMatchObject({ error: 'exception', errorCode });
    expect(output).not.toContain('synthetic');
  });
});
