import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';
import type { AudienceProviderSlug } from '../socialAudienceTypes';

export const META_AUTH_PROVIDER = 'meta';
export type MetaAudienceProvider = Extract<AudienceProviderSlug, 'instagram' | 'facebook_page'>;

export function getMetaAudienceClientId() {
  return process.env.AD_PULSE_META_AUDIENCE_APP_ID?.trim()
    || process.env.AD_PULSE_META_APP_ID?.trim()
    || process.env.FACEBOOK_APP_ID?.trim()
    || '';
}

export function getMetaAudienceClientSecret() {
  return process.env.AD_PULSE_META_AUDIENCE_APP_SECRET?.trim()
    || process.env.AD_PULSE_META_APP_SECRET?.trim()
    || process.env.FACEBOOK_APP_SECRET?.trim()
    || '';
}

export function getMetaAudienceGraphVersion() {
  return resolveMetaGraphVersion(process.env.AD_PULSE_META_AUDIENCE_API_VERSION, process.env.AD_PULSE_META_API_VERSION);
}

export function isMetaAudienceConfigured() {
  return Boolean(getMetaAudienceClientId() && getMetaAudienceClientSecret());
}
