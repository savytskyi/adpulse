import fs from 'node:fs';
import path from 'node:path';
import {
  CONDITIONAL_PROVIDER_ENV,
  REQUIRED_PRODUCTION_ENV,
  SECRET_REQUIREMENTS,
  assertProductionConfig,
  validateProductionConfig,
  type RequiredGroup,
} from '../../config/productionConfig';
import { communityExtension } from '../../serverExtension';

function formatGroup(group: RequiredGroup) {
  return group.description || group.names.join(' or ');
}

function readEnvExampleNames() {
  const envExample = fs.readFileSync(path.resolve(__dirname, '../../../.env.example'), 'utf8');
  return new Set(
    envExample
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split('=')[0]?.trim())
      .filter((name): name is string => Boolean(name)),
  );
}

const validProductionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/adpulse',
  JWT_SECRET: 'jwt-secret-32-characters-minimum-value',
  REFRESH_TOKEN_SECRET: 'refresh-secret-32-characters-minimum',
  AD_PULSE_TOKEN_ENCRYPTION_KEY: 'token-encryption-secret-32-characters',
  FRONTEND_URL: 'https://app.adpulse.io',
  ADMIN_URL: 'https://admin.adpulse.io',
  BACKEND_URL: 'https://api.adpulse.io',
  IP_HASH_SALT: 'ip-hash-salt-16-chars',
  AD_PULSE_INTERNAL_INGESTION_SECRET: 'ingestion-secret-32-characters-value',
  AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN: 'telegram-reporter-bot-token-16-chars',
  AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME: 'adpulse_reporter_bot',
  AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN: 'telegram-channel-tracker-bot-token-16-chars',
  AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME: 'adpulse_tracker_bot',
  AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN: 'telegram-secret-16-chars',
  MAILGUN_API_KEY: 'key-123456789012345678901234',
  MAILGUN_DOMAIN: 'mg.adpulse.io',
  APPLE_IAP_ROOT_CERT_PEM: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
};

describe('production config validation', () => {
  it('skips fail-fast checks outside production', () => {
    expect(validateProductionConfig({ NODE_ENV: 'test' }).ok).toBe(true);
  });

  it('accepts a complete production environment', () => {
    expect(validateProductionConfig(validProductionEnv).ok).toBe(true);
    expect(() => assertProductionConfig(validProductionEnv)).not.toThrow();
  });

  it('documents required production env groups in .env.example', () => {
    const envExampleNames = readEnvExampleNames();
    const requiredGroups = [
      ...REQUIRED_PRODUCTION_ENV,
      ...SECRET_REQUIREMENTS,
      ...CONDITIONAL_PROVIDER_ENV.flatMap((provider) => provider.groups),
    ];
    const missingGroups = requiredGroups
      .filter((group) => !group.names.some((name) => envExampleNames.has(name)))
      .map(formatGroup);

    expect(envExampleNames.has('IP_HASH_SALT')).toBe(true);
    expect(missingGroups).toEqual([]);
  });

  it('accepts documented fallback secret names', () => {
    const env = {
      ...validProductionEnv,
      AD_PULSE_TOKEN_ENCRYPTION_KEY: '',
      TOKEN_ENCRYPTION_KEY: 'legacy-encryption-secret-32-characters',
      AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN: '',
      TELEGRAM_WEBHOOK_SECRET_TOKEN: 'legacy-telegram-secret-16-chars',
    };

    expect(validateProductionConfig(env).ok).toBe(true);
  });

  it('accepts a self-hosted installation with only local secrets and verifies the core requirements', () => {
    const env = {
      NODE_ENV: 'production',
      ADPULSE_DEPLOYMENT: 'self-hosted',
      DATABASE_URL: validProductionEnv.DATABASE_URL,
      JWT_SECRET: validProductionEnv.JWT_SECRET,
      REFRESH_TOKEN_SECRET: validProductionEnv.REFRESH_TOKEN_SECRET,
      AD_PULSE_TOKEN_ENCRYPTION_KEY: validProductionEnv.AD_PULSE_TOKEN_ENCRYPTION_KEY,
      FRONTEND_URL: validProductionEnv.FRONTEND_URL,
      ADMIN_URL: validProductionEnv.FRONTEND_URL,
      BACKEND_URL: validProductionEnv.FRONTEND_URL,
      IP_HASH_SALT: validProductionEnv.IP_HASH_SALT,
      AD_PULSE_INTERNAL_INGESTION_SECRET: validProductionEnv.AD_PULSE_INTERNAL_INGESTION_SECRET,
    };
    expect(validateProductionConfig(env).ok).toBe(true);
    expect(validateProductionConfig({ ...env, JWT_SECRET: '' }).missing).toContain('JWT_SECRET');
  });

  it('rejects partial email and Telegram setups', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      MAILGUN_DOMAIN: '',
      AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN: '',
      AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN: '',
      AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME: '',
    });
    expect(result.missing).toEqual([
      'Mailgun: MAILGUN_DOMAIN',
      'Telegram reporter: AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN or TELEGRAM_REPORTER_BOT_TOKEN',
    ]);
  });

  it('adds the requirements of an extension to its own', () => {
    const extension = { ...communityExtension, validateConfig: () => ({ missing: ['BILLING_KEY'], invalid: ['BILLING_KEY is weak'] }) };
    const result = validateProductionConfig({ ...validProductionEnv, JWT_SECRET: '' }, extension);
    expect(result.missing).toEqual(['JWT_SECRET', 'BILLING_KEY']);
    expect(result.invalid).toEqual(['BILLING_KEY is weak']);
    expect(() => assertProductionConfig(validProductionEnv, extension)).toThrow('BILLING_KEY');
  });

  it('rejects placeholders and weak production secrets', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      JWT_SECRET: 'replace-me',
      AD_PULSE_TOKEN_ENCRYPTION_KEY: 'short-secret',
      AD_PULSE_INTERNAL_INGESTION_SECRET: 'replace-with-32-byte-secret',
    });

    expect(result.ok).toBe(false);
    expect(result.invalid).toEqual(expect.arrayContaining([
      'JWT_SECRET must not use a placeholder value',
      'JWT_SECRET must be at least 32 characters',
      'AD_PULSE_TOKEN_ENCRYPTION_KEY must be at least 32 characters',
      'AD_PULSE_INTERNAL_INGESTION_SECRET must not use a placeholder value',
    ]));
  });

  it('requires complete configured provider credential groups', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_GOOGLE_ADS_CLIENT_ID: 'google-client-id',
    });

    expect(result.ok).toBe(false);
    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_GOOGLE_ADS_CLIENT_ID: 'google-client-id',
      AD_PULSE_GOOGLE_ADS_CLIENT_SECRET: 'google-client-secret',
    }).ok).toBe(true);
    expect(result.missing).toEqual(expect.arrayContaining([
      'Google Ads: AD_PULSE_GOOGLE_ADS_CLIENT_SECRET or GOOGLE_CLIENT_SECRET',
    ]));
  });

  it('requires complete Shopify payment app credentials when Shopify is configured', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      SHOPIFY_CLIENT_ID: 'shopify-client-id',
    });

    expect(result.ok).toBe(false);
    expect(result.missing).toContain('Shopify payments: SHOPIFY_CLIENT_SECRET or SHOPIFY_API_SECRET');
  });

  it('accepts complete Meta audience-specific provider credentials', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_META_AUDIENCE_APP_ID: 'meta-audience-app-id',
      AD_PULSE_META_AUDIENCE_APP_SECRET: 'meta-audience-app-secret',
    });

    expect(result.ok).toBe(true);
  });

  it('validates direct organic social provider credential groups', () => {
    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_X_ORGANIC_CLIENT_ID: 'x-organic-client-id',
    }).ok).toBe(true);

    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_X_ORGANIC_CLIENT_SECRET: 'x-organic-client-secret',
    }).missing).toContain('X organic social: AD_PULSE_X_ORGANIC_CLIENT_ID or X_CLIENT_ID or TWITTER_CLIENT_ID');

    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_X_ORGANIC_REDIRECT_URI: 'https://api.example.com/api/ad-pulse/integrations/organic-social/x/callback',
    }).missing).toContain('X organic social: AD_PULSE_X_ORGANIC_CLIENT_ID or X_CLIENT_ID or TWITTER_CLIENT_ID');

    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_THREADS_ORGANIC_CLIENT_ID: 'threads-client-id',
    }).missing).toContain('Threads organic social: AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET or AD_PULSE_THREADS_APP_SECRET or THREADS_CLIENT_SECRET');

    const threadsRedirectOnly = validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_THREADS_ORGANIC_REDIRECT_URI: 'https://api.example.com/api/ad-pulse/integrations/organic-social/threads/callback',
    });
    expect(threadsRedirectOnly.missing).toContain('Threads organic social: AD_PULSE_THREADS_ORGANIC_CLIENT_ID or AD_PULSE_THREADS_APP_ID or THREADS_CLIENT_ID');
    expect(threadsRedirectOnly.missing).toContain('Threads organic social: AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET or AD_PULSE_THREADS_APP_SECRET or THREADS_CLIENT_SECRET');

    expect(validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_REDDIT_ORGANIC_CLIENT_ID: 'reddit-organic-client-id',
    }).missing).toContain('Reddit organic social: AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET or REDDIT_ORGANIC_CLIENT_SECRET');

    const redditRedirectOnly = validateProductionConfig({
      ...validProductionEnv,
      AD_PULSE_REDDIT_ORGANIC_REDIRECT_URI: 'https://api.example.com/api/ad-pulse/integrations/organic-social/reddit/callback',
    });
    expect(redditRedirectOnly.missing).toContain('Reddit organic social: AD_PULSE_REDDIT_ORGANIC_CLIENT_ID or REDDIT_ORGANIC_CLIENT_ID');
    expect(redditRedirectOnly.missing).toContain('Reddit organic social: AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET or REDDIT_ORGANIC_CLIENT_SECRET');
  });

  it('throws with all missing and invalid production settings listed', () => {
    const env = {
      NODE_ENV: 'production',
      FRONTEND_URL: 'not-a-url',
    };

    expect(() => assertProductionConfig(env)).toThrow(/missing: DATABASE_URL, JWT_SECRET, REFRESH_TOKEN_SECRET, AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY/);
    expect(() => assertProductionConfig(env)).toThrow(/invalid: FRONTEND_URL must be a valid HTTPS URL unless it uses a local\/private host/);
  });

  it('rejects public http production URLs', () => {
    const result = validateProductionConfig({
      ...validProductionEnv,
      FRONTEND_URL: 'http://app.example.com',
    });

    expect(result.ok).toBe(false);
    expect(result.invalid).toEqual(['FRONTEND_URL must be a valid HTTPS URL unless it uses a local/private host']);
  });

  it('allows http production URLs only for local or private hosts', () => {
    expect(validateProductionConfig({
      ...validProductionEnv,
      FRONTEND_URL: 'http://localhost:5173',
      ADMIN_URL: 'http://192.168.1.10:5174',
      BACKEND_URL: 'http://[::1]:3000',
    }).ok).toBe(true);
  });
});
