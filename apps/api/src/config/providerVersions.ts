import { logger } from '../lib/logger';
import { DEFAULT_META_GRAPH_API_VERSION } from '../modules/adPulse/providers/metaGraphVersion';

type Env = NodeJS.ProcessEnv;
type VersionedApi = {
  name: string;
  variables: string[];
  defaultVersion: string;
  /** Last day on which the provider promises an answer. A month without a day counts from its first day. */
  sunsets: Record<string, string>;
  source: string;
};

/** Read from the providers' own pages on 2026-12-23, Meta on 2026-12-30. Add a row when a version is announced. */
export const versionedApis = {
  googleAds: {
    name: 'google_ads', variables: ['AD_PULSE_GOOGLE_ADS_API_VERSION'], defaultVersion: 'v26',
    sunsets: { v23: '2027-02-01', v24: '2027-05-01', v25: '2027-08-01', v26: '2027-11-01' },
    source: 'https://developers.google.com/google-ads/api/docs/sunset-dates',
  },
  // Marketing API dates. The Graph API keeps the same version numbers for longer.
  metaAds: {
    name: 'meta_ads', variables: ['AD_PULSE_META_API_VERSION'], defaultVersion: DEFAULT_META_GRAPH_API_VERSION,
    sunsets: { 'v24.0': '2026-11-10', 'v25.0': '2027-02-23' },
    source: 'https://developers.facebook.com/docs/marketing-api/marketing-api-changelog/',
  },
  linkedin: {
    name: 'linkedin', variables: ['AD_PULSE_LINKEDIN_API_VERSION'], defaultVersion: '202611',
    sunsets: { 202601: '2027-01-15', 202603: '2027-03-16', 202611: '2027-11-16' },
    source: 'https://learn.microsoft.com/en-us/linkedin/marketing/versioning',
  },
  shopify: {
    name: 'shopify', variables: ['SHOPIFY_API_VERSION'], defaultVersion: '2026-10',
    sunsets: { '2026-01': '2027-01-16', '2026-10': '2027-10-01' },
    source: 'https://shopify.dev/docs/api/usage/versioning',
  },
} satisfies Record<string, VersionedApi>;

export function readProviderVersion(api: keyof typeof versionedApis, env: Env = process.env) {
  const { variables, defaultVersion } = versionedApis[api] as VersionedApi;
  const configured = variables.map((name) => env[name]?.trim()).find(Boolean) || defaultVersion;
  return (api === 'googleAds' || api === 'metaAds') && !configured.startsWith('v') ? `v${configured}` : configured;
}

const warningDays = 90;

/** An old value in the environment keeps winning over a newer default, so the operator has to hear about it. */
export function listExpiringProviderVersions(env: Env = process.env, now = new Date()) {
  return (Object.keys(versionedApis) as Array<keyof typeof versionedApis>).flatMap((api) => {
    const { name, sunsets, defaultVersion } = versionedApis[api] as VersionedApi;
    const version = readProviderVersion(api, env);
    const sunset = sunsets[version];
    // A version that is not listed and sorts before every listed one is already gone.
    const isOlder = !sunset && version.localeCompare(Object.keys(sunsets).sort()[0]!, undefined, { numeric: true }) < 0;
    const daysLeft = sunset ? Math.floor((Date.parse(sunset) - now.getTime()) / 86_400_000) : isOlder ? 0 : Infinity;
    return daysLeft <= warningDays ? [{ provider: name, version, sunset: sunset ?? null, daysLeft, recommended: version === defaultVersion ? null : defaultVersion }] : [];
  });
}

export function warnAboutExpiringProviderVersions() {
  for (const entry of listExpiringProviderVersions()) logger.warn('provider_api_version_expiring', entry);
}
