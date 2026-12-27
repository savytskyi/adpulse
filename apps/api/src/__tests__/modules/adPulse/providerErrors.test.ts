import {
  buildProviderErrorLogContext,
  classifyRecoverableHourlyProviderError,
  getErrorStatusCode,
  getProviderErrorMessages,
  getProviderErrorStatus,
  hasProviderErrorMessage,
} from '../../../modules/adPulse/providers/providerErrors';

describe('providerErrors', () => {
  it('extracts provider status, application status, and nested provider messages', () => {
    const error = Object.assign(new Error('Top-level provider failure'), {
      statusCode: 503,
      response: {
        status: 429,
        data: {
          error: { message: '  Rate limit reached  ' },
          errors: [
            { description: 'Hourly report is not available for this account' },
            '  retry later  ',
            { details: [{ message: 'retry later' }, { description: 'Nested detail' }] },
          ],
        },
      },
    });

    expect(getProviderErrorStatus(error)).toBe(429);
    expect(getErrorStatusCode(error)).toBe(503);
    expect(getProviderErrorMessages(error)).toEqual([
      'Rate limit reached',
      'Hourly report is not available for this account',
      'retry later',
      'Nested detail',
      'Top-level provider failure',
    ]);
  });

  it('limits provider messages in log context without dropping the original error', () => {
    const error = {
      response: {
        status: 400,
        data: { errors: ['one', 'two', 'three', 'four', 'five', 'six'] },
      },
    };

    expect(buildProviderErrorLogContext(error)).toEqual({
      statusCode: null,
      providerStatusCode: 400,
      providerMessages: ['one', 'two', 'three', 'four', 'five'],
      error,
    });
  });

  it('classifies unsupported hourly data before transient status codes', () => {
    const error = {
      response: {
        status: 429,
        data: { message: 'The hourly breakdown is not supported for this account type' },
      },
    };

    expect(classifyRecoverableHourlyProviderError(error)).toBe('unsupported');
  });

  it('classifies transient hourly provider failures from known signals', () => {
    const configurationError = new Error('Missing provider credentials');
    configurationError.name = 'ProviderConfigurationError';

    expect(classifyRecoverableHourlyProviderError({ response: { status: 408 } })).toBe('temporary_failure');
    expect(classifyRecoverableHourlyProviderError({ response: { status: 500 } })).toBe('temporary_failure');
    expect(classifyRecoverableHourlyProviderError(configurationError)).toBe('temporary_failure');
    expect(classifyRecoverableHourlyProviderError({
      response: { data: { details: [{ message: 'Service unavailable, try again later' }] } },
    })).toBe('temporary_failure');
  });

  it('ignores malformed and non-recoverable provider errors', () => {
    const malformedStatus = { response: { status: '429', data: { errors: [null, 42, false] } } };
    const validationError = new Error('Invalid campaign id');

    expect(getProviderErrorStatus(null)).toBeNull();
    expect(getProviderErrorStatus(malformedStatus)).toBeNull();
    expect(getErrorStatusCode({ statusCode: '503' })).toBeNull();
    expect(getProviderErrorMessages(malformedStatus)).toEqual([]);
    expect(hasProviderErrorMessage(validationError, (message) => message.includes('campaign'))).toBe(true);
    expect(classifyRecoverableHourlyProviderError(validationError)).toBeNull();
  });
});
