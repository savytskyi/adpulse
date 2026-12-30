import type { ServerExtension } from '../serverExtension';
import { isYouTubeEnabled, isLinkedInAdsEnabled, listOptInProblems } from './deployment';

type Env = NodeJS.ProcessEnv;

export type RequiredGroup = {
  names: string[];
  description?: string;
};

export type SecretRequirement = RequiredGroup & {
  minLength: number;
};

export type ConditionalProviderRequirement = {
  label: string;
  groups: RequiredGroup[];
  presenceNames?: string[];
};

export const REQUIRED_PRODUCTION_ENV: RequiredGroup[] = [
  { names: ['DATABASE_URL'] },
  { names: ['JWT_SECRET'] },
  { names: ['REFRESH_TOKEN_SECRET'] },
  { names: ['AD_PULSE_TOKEN_ENCRYPTION_KEY', 'TOKEN_ENCRYPTION_KEY'] },
  { names: ['FRONTEND_URL'] },
  { names: ['ADMIN_URL'] },
  { names: ['BACKEND_URL'] },
  { names: ['IP_HASH_SALT'] },
  { names: ['AD_PULSE_INTERNAL_INGESTION_SECRET'] },

];

const REQUIRED_URL_ENV = ['FRONTEND_URL', 'ADMIN_URL', 'BACKEND_URL'] as const;

export const SECRET_REQUIREMENTS: SecretRequirement[] = [
  { names: ['JWT_SECRET'], minLength: 32 },
  { names: ['REFRESH_TOKEN_SECRET'], minLength: 32 },
  { names: ['AD_PULSE_TOKEN_ENCRYPTION_KEY', 'TOKEN_ENCRYPTION_KEY'], minLength: 32 },
  { names: ['IP_HASH_SALT'], minLength: 16 },
  { names: ['AD_PULSE_INTERNAL_INGESTION_SECRET'], minLength: 32 },
  { names: ['AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN', 'TELEGRAM_REPORTER_BOT_TOKEN'], minLength: 16 },
  { names: ['AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN', 'TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN'], minLength: 16 },
  { names: ['AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN', 'TELEGRAM_WEBHOOK_SECRET_TOKEN'], minLength: 16 },
  { names: ['MAILGUN_API_KEY'], minLength: 16 },
];

export const CONDITIONAL_PROVIDER_ENV: ConditionalProviderRequirement[] = [
  {
    label: 'Mailgun',
    groups: [{ names: ['MAILGUN_API_KEY'] }, { names: ['MAILGUN_DOMAIN'] }],
  },
  {
    label: 'Telegram reporter',
    groups: [
      { names: ['AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN', 'TELEGRAM_REPORTER_BOT_TOKEN'] },
      { names: ['AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME', 'TELEGRAM_REPORTER_BOT_USERNAME'] },
      { names: ['AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN', 'TELEGRAM_WEBHOOK_SECRET_TOKEN'] },
    ],
    presenceNames: ['AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN', 'TELEGRAM_REPORTER_BOT_TOKEN', 'AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME', 'TELEGRAM_REPORTER_BOT_USERNAME'],
  },
  {
    label: 'Telegram channel tracker',
    groups: [
      { names: ['AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN', 'TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN'] },
      { names: ['AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME', 'TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME'] },
      { names: ['AD_PULSE_TELEGRAM_WEBHOOK_SECRET_TOKEN', 'TELEGRAM_WEBHOOK_SECRET_TOKEN'] },
    ],
    presenceNames: ['AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN', 'TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN', 'AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME', 'TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME'],
  },
  {
    label: 'Meta ads/audience',
    groups: [
      { names: ['AD_PULSE_META_APP_ID', 'AD_PULSE_META_AUDIENCE_APP_ID', 'FACEBOOK_APP_ID'] },
      { names: ['AD_PULSE_META_APP_SECRET', 'AD_PULSE_META_AUDIENCE_APP_SECRET', 'FACEBOOK_APP_SECRET'] },
    ],
  },
  {
    label: 'Google Ads',
    groups: [
      { names: ['AD_PULSE_GOOGLE_ADS_CLIENT_ID', 'GOOGLE_CLIENT_ID_WEB'] },
      { names: ['AD_PULSE_GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'TikTok Ads',
    groups: [
      { names: ['AD_PULSE_TIKTOK_APP_ID'] },
      { names: ['AD_PULSE_TIKTOK_APP_SECRET'] },
    ],
  },
  {
    label: 'LinkedIn Ads',
    groups: [
      { names: ['AD_PULSE_LINKEDIN_CLIENT_ID'] },
      { names: ['AD_PULSE_LINKEDIN_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'Reddit Ads',
    groups: [
      { names: ['AD_PULSE_REDDIT_CLIENT_ID'] },
      { names: ['AD_PULSE_REDDIT_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'X organic social',
    presenceNames: [
      'AD_PULSE_X_ORGANIC_CLIENT_ID',
      'X_CLIENT_ID',
      'TWITTER_CLIENT_ID',
      'AD_PULSE_X_ORGANIC_CLIENT_SECRET',
      'X_CLIENT_SECRET',
      'TWITTER_CLIENT_SECRET',
      'AD_PULSE_X_ORGANIC_REDIRECT_URI',
      'X_REDIRECT_URI',
      'TWITTER_REDIRECT_URI',
    ],
    groups: [
      { names: ['AD_PULSE_X_ORGANIC_CLIENT_ID', 'X_CLIENT_ID', 'TWITTER_CLIENT_ID'] },
    ],
  },
  {
    label: 'Threads organic social',
    presenceNames: [
      'AD_PULSE_THREADS_ORGANIC_CLIENT_ID',
      'AD_PULSE_THREADS_APP_ID',
      'THREADS_CLIENT_ID',
      'AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET',
      'AD_PULSE_THREADS_APP_SECRET',
      'THREADS_CLIENT_SECRET',
      'AD_PULSE_THREADS_ORGANIC_REDIRECT_URI',
      'THREADS_REDIRECT_URI',
    ],
    groups: [
      { names: ['AD_PULSE_THREADS_ORGANIC_CLIENT_ID', 'AD_PULSE_THREADS_APP_ID', 'THREADS_CLIENT_ID'] },
      { names: ['AD_PULSE_THREADS_ORGANIC_CLIENT_SECRET', 'AD_PULSE_THREADS_APP_SECRET', 'THREADS_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'Reddit organic social',
    presenceNames: [
      'AD_PULSE_REDDIT_ORGANIC_CLIENT_ID',
      'REDDIT_ORGANIC_CLIENT_ID',
      'AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET',
      'REDDIT_ORGANIC_CLIENT_SECRET',
      'AD_PULSE_REDDIT_ORGANIC_REDIRECT_URI',
      'REDDIT_ORGANIC_REDIRECT_URI',
    ],
    groups: [
      { names: ['AD_PULSE_REDDIT_ORGANIC_CLIENT_ID', 'REDDIT_ORGANIC_CLIENT_ID'] },
      { names: ['AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET', 'REDDIT_ORGANIC_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'Slack audience',
    groups: [
      { names: ['AD_PULSE_SLACK_CLIENT_ID'] },
      { names: ['AD_PULSE_SLACK_CLIENT_SECRET'] },
      { names: ['AD_PULSE_SLACK_SIGNING_SECRET'] },
    ],
  },
  {
    label: 'YouTube audience',
    groups: [
      { names: ['AD_PULSE_YOUTUBE_CLIENT_ID', 'GOOGLE_CLIENT_ID_WEB'] },
      { names: ['AD_PULSE_YOUTUBE_CLIENT_SECRET', 'GOOGLE_CLIENT_SECRET'] },
    ],
  },
  {
    label: 'Shopify payments',
    groups: [
      { names: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_API_KEY'] },
      { names: ['SHOPIFY_CLIENT_SECRET', 'SHOPIFY_API_SECRET'] },
    ],
  },
];

const KNOWN_PLACEHOLDER_ENV_NAMES = Array.from(new Set([
  ...REQUIRED_PRODUCTION_ENV.flatMap((group) => group.names),
  ...CONDITIONAL_PROVIDER_ENV.flatMap((provider) => [
    ...(provider.presenceNames || []),
    ...provider.groups.flatMap((group) => group.names),
  ]),
]));

function readEnv(env: Env, name: string) {
  return env[name]?.trim() || '';
}

function hasAnyEnv(env: Env, names: string[]) {
  return names.some((name) => Boolean(readEnv(env, name)));
}

function formatGroup(group: RequiredGroup) {
  return group.description || group.names.join(' or ');
}

export function isLikelyPlaceholder(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  return normalized === 'replace-me'
    || normalized === 'replace_me'
    || normalized === 'changeme'
    || normalized === 'change-me'
    || normalized === 'placeholder'
    || normalized === 'dummy'
    || normalized === 'secret'
    || normalized.includes('replace-me')
    || normalized.includes('replace_me')
    || normalized.includes('replace-with')
    || normalized.includes('placeholder')
    || normalized.includes('changeme')
    || normalized.includes('dummy-secret')
    || /^<.+>$/.test(normalized);
}

function isLocalOrPrivateHost(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isIpv6 = normalized.includes(':');
  if (normalized === 'localhost' || normalized.endsWith('.localhost') || normalized.endsWith('.local')) {
    return true;
  }

  if (isIpv6 && (normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:'))) {
    return true;
  }

  if (/^127\./.test(normalized) || /^10\./.test(normalized) || /^169\.254\./.test(normalized) || /^192\.168\./.test(normalized)) {
    return true;
  }

  const match = normalized.match(/^172\.(\d{1,2})\./);
  if (match) {
    const secondOctet = Number(match[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }

  return false;
}

function isValidProductionUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') {
      return true;
    }

    return parsed.protocol === 'http:' && isLocalOrPrivateHost(parsed.hostname);
  } catch {
    return false;
  }
}

function validateKnownPlaceholders(env: Env) {
  return KNOWN_PLACEHOLDER_ENV_NAMES
    .filter((name) => {
      const value = readEnv(env, name);
      return value && isLikelyPlaceholder(value);
    })
    .map((name) => `${name} must not use a placeholder value`);
}

function validateSecretStrength(env: Env) {
  const invalid: string[] = [];

  SECRET_REQUIREMENTS.forEach((requirement) => {
    requirement.names.forEach((name) => {
      const value = readEnv(env, name);
      if (value && value.length < requirement.minLength) {
        invalid.push(`${name} must be at least ${requirement.minLength} characters`);
      }
    });
  });

  return invalid;
}

function validateConditionalProviderEnv(env: Env) {
  const missing: string[] = [];

  CONDITIONAL_PROVIDER_ENV.forEach((provider) => {
    if (provider.label === 'LinkedIn Ads' && !isLinkedInAdsEnabled(env)) {
      return;
    }
    if (provider.label === 'YouTube audience' && !isYouTubeEnabled(env)) {
      return;
    }
    const providerHasAnyConfig = provider.presenceNames
      ? hasAnyEnv(env, provider.presenceNames)
      : provider.groups.some((group) => hasAnyEnv(env, group.names));
    if (!providerHasAnyConfig) {
      return;
    }

    provider.groups
      .filter((group) => !hasAnyEnv(env, group.names))
      .forEach((group) => missing.push(`${provider.label}: ${formatGroup(group)}`));
  });

  return missing;
}

export function validateProductionConfig(env: Env = process.env, extension?: Pick<ServerExtension, 'validateConfig'>) {
  const deployment = readEnv(env, 'ADPULSE_DEPLOYMENT');
  if (deployment && deployment !== 'self-hosted' && deployment !== 'hosted') {
    return { ok: false, missing: [], invalid: ['ADPULSE_DEPLOYMENT must be self-hosted or hosted'] };
  }
  if (env.NODE_ENV !== 'production') {
    return {
      ok: true,
      missing: [] as string[],
      invalid: [] as string[],
    };
  }

  const extra = extension?.validateConfig?.(env) ?? { missing: [], invalid: [] };
  const missing = REQUIRED_PRODUCTION_ENV
    .filter((group) => !hasAnyEnv(env, group.names))
    .map(formatGroup)
    .concat(validateConditionalProviderEnv(env), extra.missing);
  const invalid = REQUIRED_URL_ENV
    .filter((name) => readEnv(env, name) && !isValidProductionUrl(readEnv(env, name)))
    .map((name) => `${name} must be a valid HTTPS URL unless it uses a local/private host`)
    .concat(validateKnownPlaceholders(env))
    .concat(validateSecretStrength(env), listOptInProblems(env), extra.invalid);

  return {
    ok: missing.length === 0 && invalid.length === 0,
    missing,
    invalid,
  };
}

export function assertProductionConfig(env: Env = process.env, extension?: Pick<ServerExtension, 'validateConfig'>) {
  const result = validateProductionConfig(env, extension);
  if (result.ok) {
    return;
  }

  const details = [
    result.missing.length > 0
      ? `missing: ${result.missing.join(', ')}`
      : null,
    result.invalid.length > 0
      ? `invalid: ${result.invalid.join(', ')}`
      : null,
  ].filter(Boolean).join('; ');

  throw new Error(`Invalid production configuration (${details})`);
}
