import {
  assertTelegramForwardingAuthorized,
  assertTelegramForwardingAuthorizedAsync,
  createTelegramForwardingSignature,
  TELEGRAM_FORWARDING_MAX_AGE_MS,
  TELEGRAM_FORWARDING_NONCE_HEADER,
  TELEGRAM_FORWARDING_SIGNATURE_HEADER,
  TELEGRAM_FORWARDING_TIMESTAMP_HEADER,
} from '../../../modules/adPulse/telegram/telegramForwardingAuth';

type RequestHeaders = Record<string, string>;

function buildRequest(headers: RequestHeaders, rawBody?: string) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );

  return {
    rawBody,
    get: jest.fn((name: string) => normalizedHeaders[name.toLowerCase()]),
  } as any;
}

function buildSignedRequest(options: {
  rawBody?: string;
  timestamp?: string;
  nonce?: string;
  secret?: string;
  signature?: string;
} = {}) {
  const rawBody = options.rawBody ?? '{"eventId":"evt-1","eventType":"bot_start"}';
  const timestamp = options.timestamp ?? '1700000000000';
  const nonce = options.nonce ?? 'nonce-1';
  const secret = options.secret ?? 'secret-1';
  const signature = options.signature ?? createTelegramForwardingSignature(secret, timestamp, nonce, rawBody);

  return buildRequest({
    [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: timestamp,
    [TELEGRAM_FORWARDING_NONCE_HEADER]: nonce,
    [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: signature,
  }, rawBody);
}

describe('telegramForwardingAuth', () => {
  const fixedNow = 1700000000000;

  it('accepts a correctly signed forwarding request', () => {
    const nonceStore = new Map<string, number>();
    const request = buildSignedRequest();

    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore })).not.toThrow();
  });

  it('rejects requests when the forwarding secret is missing', () => {
    expect(() => assertTelegramForwardingAuthorized(buildSignedRequest(), '', { now: fixedNow, nonceStore: new Map() }))
      .toThrow('Telegram forwarding secret is not configured');
  });

  it('rejects requests with stale timestamps', () => {
    const request = buildSignedRequest({
      timestamp: String(fixedNow - TELEGRAM_FORWARDING_MAX_AGE_MS - 1),
      nonce: 'nonce-stale',
    });

    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore: new Map() }))
      .toThrow('Stale Telegram forwarding timestamp');
  });

  it.each([
    {
      name: 'raw body is unavailable',
      request: buildRequest({
        [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: String(fixedNow),
        [TELEGRAM_FORWARDING_NONCE_HEADER]: 'nonce-missing-body',
        [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: 'signature',
      }),
      expectedMessage: 'Telegram forwarding raw body is unavailable',
    },
    {
      name: 'timestamp is missing',
      request: buildRequest({
        [TELEGRAM_FORWARDING_NONCE_HEADER]: 'nonce-missing-timestamp',
        [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: 'signature',
      }, '{}'),
      expectedMessage: 'Missing Telegram forwarding timestamp',
    },
    {
      name: 'timestamp is invalid',
      request: buildSignedRequest({ timestamp: 'not-a-timestamp', nonce: 'nonce-invalid-timestamp' }),
      expectedMessage: 'Invalid Telegram forwarding timestamp',
    },
    {
      name: 'nonce is missing',
      request: buildRequest({
        [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: String(fixedNow),
        [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: 'signature',
      }, '{}'),
      expectedMessage: 'Missing Telegram forwarding nonce',
    },
    {
      name: 'signature is missing',
      request: buildRequest({
        [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: String(fixedNow),
        [TELEGRAM_FORWARDING_NONCE_HEADER]: 'nonce-missing-signature',
      }, '{}'),
      expectedMessage: 'Missing Telegram forwarding signature',
    },
    {
      name: 'signature does not match',
      request: buildSignedRequest({ nonce: 'nonce-invalid-signature', signature: 'deadbeef' }),
      expectedMessage: 'Invalid Telegram forwarding signature',
    },
  ])('rejects forwarding requests when $name', ({ request, expectedMessage }) => {
    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore: new Map() }))
      .toThrow(expectedMessage);
  });

  it('prunes expired local nonces before recording a fresh request', () => {
    const nonceStore = new Map<string, number>([
      ['expired-nonce', fixedNow - 1],
    ]);
    const request = buildSignedRequest({ nonce: 'nonce-after-prune' });

    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore })).not.toThrow();

    expect(nonceStore.has('expired-nonce')).toBe(false);
    expect(nonceStore.has('nonce-after-prune')).toBe(true);
  });

  it('rejects replayed requests that reuse the same nonce', () => {
    const nonceStore = new Map<string, number>();
    const request = buildSignedRequest({ nonce: 'nonce-replayed' });

    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore })).not.toThrow();
    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore }))
      .toThrow('Replay detected for Telegram forwarding request');
  });

  it('accepts sha256-prefixed signatures', () => {
    const rawBody = '{"eventId":"evt-1","eventType":"bot_start"}';
    const timestamp = String(fixedNow);
    const nonce = 'nonce-prefixed-signature';
    const signature = createTelegramForwardingSignature('secret-1', timestamp, nonce, rawBody);
    const request = buildRequest({
      [TELEGRAM_FORWARDING_TIMESTAMP_HEADER]: timestamp,
      [TELEGRAM_FORWARDING_NONCE_HEADER]: nonce,
      [TELEGRAM_FORWARDING_SIGNATURE_HEADER]: `sha256=${signature}`,
    }, rawBody);

    expect(() => assertTelegramForwardingAuthorized(request, 'secret-1', { now: fixedNow, nonceStore: new Map() })).not.toThrow();
  });

  it('supports async authorization with an injected nonce store', async () => {
    const nonceStore = new Map<string, number>();
    const request = buildSignedRequest({ nonce: 'nonce-async-injected-store' });

    await expect(assertTelegramForwardingAuthorizedAsync(request, 'secret-1', { now: fixedNow, nonceStore })).resolves.toBeUndefined();

    expect(nonceStore.has('nonce-async-injected-store')).toBe(true);
  });

  it('rejects async forwarding requests when the shared replay store reports a reused nonce', async () => {
    const nonce = `nonce-async-shared-${Date.now()}`;
    const request = buildSignedRequest({ nonce });

    await expect(assertTelegramForwardingAuthorizedAsync(request, 'secret-1', { now: fixedNow })).resolves.toBeUndefined();
    await expect(assertTelegramForwardingAuthorizedAsync(request, 'secret-1', { now: fixedNow }))
      .rejects.toThrow('Replay detected for Telegram forwarding request');
  });
});
