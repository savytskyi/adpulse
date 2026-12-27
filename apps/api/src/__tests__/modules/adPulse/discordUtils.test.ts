import {
  buildDiscordTrackedRedirectUrl,
  buildDiscordEventsUrl,
  createDiscordEventSignature,
  getDiscordBotPermissions,
  getDiscordBotToken,
  getDiscordFrontendIntegrationsUrl,
  getDiscordLinkSigningSecret,
  getDiscordPublicBaseUrl,
  getDiscordRedirectUri,
  isDiscordConfigured,
  normalizeHttpUrl,
  normalizeOptionalText,
  signDiscordTrackedLink,
  verifyDiscordEventSignature,
  verifyDiscordTrackedLink,
} from '../../../modules/adPulse/socialAudience/discordUtils';
import { getDiscordClientId, getDiscordClientSecret } from '../../../modules/adPulse/providers/discordApp';

describe('Discord audience utilities', () => {
  const envKeys = [
    'AD_PULSE_DISCORD_EVENTS_SECRET',
    'AD_PULSE_DISCORD_BOT_PERMISSIONS',
    'AD_PULSE_DISCORD_BOT_TOKEN',
    'AD_PULSE_DISCORD_CLIENT_ID',
    'AD_PULSE_DISCORD_CLIENT_SECRET',
    'AD_PULSE_DISCORD_LINK_SIGNING_SECRET',
    'AD_PULSE_DISCORD_REDIRECT_URI',
    'AD_PULSE_INTERNAL_INGESTION_SECRET',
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
    process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET = 'discord-link-secret';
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

  it('accepts valid Discord event signatures and rejects stale or tampered requests', () => {
    const now = Date.now();
    const timestamp = String(now);
    const rawBody = JSON.stringify({ type: 'guild_member_add', id: 'evt-1' });
    const signature = createDiscordEventSignature('discord-events-secret', timestamp, rawBody);

    expect(() => verifyDiscordEventSignature({
      eventsSecret: 'discord-events-secret',
      timestamp,
      signature,
      rawBody,
      now,
    })).not.toThrow();

    expect(() => verifyDiscordEventSignature({
      eventsSecret: 'discord-events-secret',
      timestamp,
      signature: `${signature.slice(0, -1)}${signature.endsWith('0') ? '1' : '0'}`,
      rawBody,
      now,
    })).toThrow('Invalid Discord event signature');

    expect(() => verifyDiscordEventSignature({
      eventsSecret: 'discord-events-secret',
      timestamp: String(now - 10 * 60 * 1000),
      signature,
      rawBody,
      now,
    })).toThrow('Discord event timestamp is invalid');
  });

  it('creates signed Discord tracked links and rejects tampered destinations', () => {
    const fields = {
      connectionId: 'connection-1',
      destinationUrl: 'https://example.com/checkout',
      source: 'discord',
      medium: 'community',
      campaign: 'launch',
    };
    const signature = signDiscordTrackedLink(fields);
    const redirectUrl = buildDiscordTrackedRedirectUrl(fields);
    const parsedUrl = new URL(redirectUrl);

    expect(parsedUrl.origin).toBe('https://api.example.test');
    expect(parsedUrl.pathname).toBe('/r/discord/connection-1');
    expect(parsedUrl.searchParams.get('sig')).toBe(signature);
    expect(() => verifyDiscordTrackedLink(fields, signature)).not.toThrow();
    expect(() => verifyDiscordTrackedLink({
      ...fields,
      destinationUrl: 'https://evil.example/phish',
    }, signature)).toThrow('Invalid Discord tracked link signature');
  });

  it('accepts both second and millisecond Discord event timestamps', () => {
    const now = Date.now();
    const timestamp = String(Math.floor(now / 1000));
    const rawBody = JSON.stringify({ type: 'guild_member_update', id: 'evt-2' });
    const signature = createDiscordEventSignature('discord-events-secret', timestamp, rawBody);

    expect(() => verifyDiscordEventSignature({
      eventsSecret: 'discord-events-secret',
      timestamp,
      signature,
      rawBody,
      now,
    })).not.toThrow();
  });

  it('uses the safest available tracked link signing secret fallback', () => {
    process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET = ' explicit-link-secret ';
    process.env.AD_PULSE_INTERNAL_INGESTION_SECRET = ' internal-secret ';
    process.env.AD_PULSE_DISCORD_EVENTS_SECRET = ' events-secret ';

    expect(getDiscordLinkSigningSecret()).toBe('explicit-link-secret');

    delete process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET;
    expect(getDiscordLinkSigningSecret()).toBe('internal-secret');

    delete process.env.AD_PULSE_INTERNAL_INGESTION_SECRET;
    expect(getDiscordLinkSigningSecret()).toBe('events-secret');
  });

  it('builds Discord setup URLs from configured app and backend settings', () => {
    process.env.AD_PULSE_DISCORD_CLIENT_ID = ' discord-client-id ';
    process.env.AD_PULSE_DISCORD_CLIENT_SECRET = ' discord-client-secret ';
    process.env.AD_PULSE_DISCORD_BOT_TOKEN = ' discord-bot-token ';
    process.env.AD_PULSE_DISCORD_BOT_PERMISSIONS = ' 2048 ';
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.BACKEND_URL = 'https://api.example.test///';

    expect(getDiscordClientId()).toBe('discord-client-id');
    expect(getDiscordClientSecret()).toBe('discord-client-secret');
    expect(getDiscordBotToken()).toBe('discord-bot-token');
    expect(getDiscordBotPermissions()).toBe('2048');
    expect(isDiscordConfigured()).toBe(true);
    expect(getDiscordPublicBaseUrl()).toBe('https://api.example.test');
    expect(getDiscordFrontendIntegrationsUrl()).toBe('https://app.example.test/app/integrations');
    expect(getDiscordRedirectUri()).toBe('https://api.example.test/api/ad-pulse/integrations/discord/callback');
    expect(buildDiscordEventsUrl()).toBe('https://api.example.test/api/ad-pulse/integrations/discord/events');

    process.env.AD_PULSE_DISCORD_REDIRECT_URI = 'https://custom.example.test/discord/callback';
    expect(getDiscordRedirectUri()).toBe('https://custom.example.test/discord/callback');

    delete process.env.AD_PULSE_DISCORD_BOT_TOKEN;
    expect(isDiscordConfigured()).toBe(false);
  });

  it('rejects unsigned Discord events and links before trusting their payloads', () => {
    const fields = {
      connectionId: 'connection-1',
      destinationUrl: 'https://example.com/checkout',
    };

    expect(() => verifyDiscordEventSignature({
      eventsSecret: '',
      timestamp: String(Date.now()),
      signature: 'v1=signature',
      rawBody: '{}',
    })).toThrow('Discord events signing secret is not configured');

    expect(() => verifyDiscordEventSignature({
      eventsSecret: 'discord-events-secret',
      timestamp: '0',
      signature: 'v1=signature',
      rawBody: '{}',
    })).toThrow('Discord event timestamp is invalid');

    delete process.env.AD_PULSE_DISCORD_LINK_SIGNING_SECRET;
    delete process.env.AD_PULSE_INTERNAL_INGESTION_SECRET;
    delete process.env.AD_PULSE_DISCORD_EVENTS_SECRET;

    expect(() => signDiscordTrackedLink(fields)).toThrow('Discord tracked link signing secret is not configured');
    expect(() => verifyDiscordTrackedLink(fields, null, 'discord-link-secret')).toThrow('Discord tracked link signature is required');
  });

  it('normalizes only http and https Discord destination URLs', () => {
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

  it('rejects local or private Discord destination URLs in production', () => {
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
