import {
  buildSlackTrackedRedirectUrl,
  buildSlackEventsUrl,
  createSlackRequestSignature,
  getSlackClientId,
  getSlackClientSecret,
  getSlackFrontendIntegrationsUrl,
  getSlackLinkSigningSecret,
  getSlackPublicBaseUrl,
  getSlackRedirectUri,
  getSlackSigningSecret,
  isSlackConfigured,
  normalizeHttpUrl,
  normalizeOptionalText,
  signSlackTrackedLink,
  verifySlackRequestSignature,
  verifySlackTrackedLink,
} from '../../../modules/adPulse/socialAudience/slackUtils';

describe('Slack audience utilities', () => {
  const envKeys = [
    'AD_PULSE_INTERNAL_INGESTION_SECRET',
    'AD_PULSE_SLACK_CLIENT_ID',
    'AD_PULSE_SLACK_CLIENT_SECRET',
    'AD_PULSE_SLACK_LINK_SIGNING_SECRET',
    'AD_PULSE_SLACK_REDIRECT_URI',
    'AD_PULSE_SLACK_SIGNING_SECRET',
    'BACKEND_URL',
    'FRONTEND_URL',
  ] as const;
  const originalEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    envKeys.forEach((key) => originalEnv.set(key, process.env[key]));
  });

  beforeEach(() => {
    envKeys.forEach((key) => delete process.env[key]);
    process.env.BACKEND_URL = 'https://api.example.test';
    process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET = 'link-secret';
  });

  afterAll(() => {
    envKeys.forEach((key) => {
      const value = originalEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  });

  it('accepts valid Slack request signatures and rejects stale or tampered requests', () => {
    const now = Date.now();
    const timestamp = String(Math.floor(now / 1000));
    const rawBody = JSON.stringify({ type: 'event_callback', event_id: 'evt-1' });
    const signature = createSlackRequestSignature('signing-secret', timestamp, rawBody);

    expect(() => verifySlackRequestSignature({
      signingSecret: 'signing-secret',
      timestamp,
      signature,
      rawBody,
      now,
    })).not.toThrow();

    expect(() => verifySlackRequestSignature({
      signingSecret: 'signing-secret',
      timestamp,
      signature: `${signature.slice(0, -1)}${signature.endsWith('0') ? '1' : '0'}`,
      rawBody,
      now,
    })).toThrow('Invalid Slack request signature');

    expect(() => verifySlackRequestSignature({
      signingSecret: 'signing-secret',
      timestamp: String(Math.floor((now - 10 * 60 * 1000) / 1000)),
      signature,
      rawBody,
      now,
    })).toThrow('Slack request timestamp is invalid');
  });

  it('creates signed Slack tracked links and rejects tampered destinations', () => {
    const fields = {
      connectionId: 'connection-1',
      destinationUrl: 'https://example.com/checkout',
      source: 'slack',
      medium: 'community',
      campaign: 'launch',
    };
    const signature = signSlackTrackedLink(fields);
    const redirectUrl = buildSlackTrackedRedirectUrl(fields);
    const parsedUrl = new URL(redirectUrl);

    expect(parsedUrl.origin).toBe('https://api.example.test');
    expect(parsedUrl.pathname).toBe('/r/slack/connection-1');
    expect(parsedUrl.searchParams.get('sig')).toBe(signature);
    expect(() => verifySlackTrackedLink(fields, signature)).not.toThrow();
    expect(() => verifySlackTrackedLink({
      ...fields,
      destinationUrl: 'https://evil.example/phish',
    }, signature)).toThrow('Invalid Slack tracked link signature');
  });

  it('uses the safest available tracked link signing secret fallback', () => {
    process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET = ' explicit-link-secret ';
    process.env.AD_PULSE_INTERNAL_INGESTION_SECRET = ' internal-secret ';
    process.env.AD_PULSE_SLACK_SIGNING_SECRET = ' signing-secret ';

    expect(getSlackLinkSigningSecret()).toBe('explicit-link-secret');

    delete process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET;
    expect(getSlackLinkSigningSecret()).toBe('internal-secret');

    delete process.env.AD_PULSE_INTERNAL_INGESTION_SECRET;
    expect(getSlackLinkSigningSecret()).toBe('signing-secret');
  });

  it('builds Slack setup URLs from configured app and backend settings', () => {
    process.env.AD_PULSE_SLACK_CLIENT_ID = ' slack-client-id ';
    process.env.AD_PULSE_SLACK_CLIENT_SECRET = ' slack-client-secret ';
    process.env.AD_PULSE_SLACK_SIGNING_SECRET = ' slack-signing-secret ';
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.BACKEND_URL = 'https://api.example.test///';

    expect(getSlackClientId()).toBe('slack-client-id');
    expect(getSlackClientSecret()).toBe('slack-client-secret');
    expect(getSlackSigningSecret()).toBe('slack-signing-secret');
    expect(isSlackConfigured()).toBe(true);
    expect(getSlackPublicBaseUrl()).toBe('https://api.example.test');
    expect(getSlackFrontendIntegrationsUrl()).toBe('https://app.example.test/app/integrations');
    expect(getSlackRedirectUri()).toBe('https://api.example.test/api/ad-pulse/integrations/slack/callback');
    expect(buildSlackEventsUrl()).toBe('https://api.example.test/api/ad-pulse/integrations/slack/events');

    process.env.AD_PULSE_SLACK_REDIRECT_URI = 'https://custom.example.test/slack/callback';
    expect(getSlackRedirectUri()).toBe('https://custom.example.test/slack/callback');

    delete process.env.AD_PULSE_SLACK_SIGNING_SECRET;
    expect(isSlackConfigured()).toBe(false);
  });

  it('rejects unsigned Slack requests and links before trusting their payloads', () => {
    const fields = {
      connectionId: 'connection-1',
      destinationUrl: 'https://example.com/checkout',
    };

    expect(() => verifySlackRequestSignature({
      signingSecret: '',
      timestamp: '1760000000',
      signature: 'v0=signature',
      rawBody: '{}',
    })).toThrow('Slack signing secret is not configured');

    expect(() => verifySlackRequestSignature({
      signingSecret: 'signing-secret',
      timestamp: null,
      signature: 'v0=signature',
      rawBody: '{}',
    })).toThrow('Slack request signature is required');

    delete process.env.AD_PULSE_SLACK_LINK_SIGNING_SECRET;
    delete process.env.AD_PULSE_INTERNAL_INGESTION_SECRET;
    delete process.env.AD_PULSE_SLACK_SIGNING_SECRET;

    expect(() => signSlackTrackedLink(fields)).toThrow('Slack tracked link signing secret is not configured');
    expect(() => verifySlackTrackedLink(fields, null, 'link-secret')).toThrow('Slack tracked link signature is required');
  });

  it('normalizes only http and https Slack destination URLs', () => {
    expect(normalizeOptionalText(42)).toBeNull();
    expect(normalizeOptionalText('  launch-campaign  ', 6)).toBe('launch');
    expect(normalizeHttpUrl(' https://example.com/checkout?plan=pro ', 'Destination URL'))
      .toBe('https://example.com/checkout?plan=pro');
    expect(normalizeHttpUrl('http://example.com/checkout', 'Destination URL'))
      .toBe('http://example.com/checkout');

    expect(() => normalizeHttpUrl('', 'Destination URL')).toThrow('Destination URL is required');
    expect(() => normalizeHttpUrl('not a url', 'Destination URL')).toThrow('Destination URL must be a valid URL');
    expect(() => normalizeHttpUrl('javascript:alert(1)', 'Destination URL')).toThrow('Destination URL must use http or https');
    expect(() => normalizeHttpUrl('https://user:pass@example.com/checkout', 'Destination URL')).toThrow('Destination URL must not include credentials');
  });

  it('rejects local or private Slack destination URLs in production', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      expect(() => normalizeHttpUrl('http://127.0.0.1/admin', 'Destination URL')).toThrow('Destination URL must not use a local or private host in production');
      expect(() => normalizeHttpUrl('https://10.0.0.5/admin', 'Destination URL')).toThrow('Destination URL must not use a local or private host in production');
      expect(normalizeHttpUrl('https://example.com/checkout', 'Destination URL')).toBe('https://example.com/checkout');
    } finally {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }
    }
  });
});
