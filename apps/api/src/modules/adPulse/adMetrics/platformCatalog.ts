import { platformSlugToDb, type AdPlatformSlug } from '../types';

export const supportedAdPlatforms = ['meta', 'google', 'linkedin', 'tiktok', 'reddit'] as const;
export const lowerLevelMetricPlatforms = ['meta', 'google', 'tiktok', 'linkedin', 'reddit'] as const;
export const strictLowerLevelMetricPlatforms = ['meta', 'google', 'tiktok', 'linkedin', 'reddit'] as const;

export type SupportedAdPlatformSlug = (typeof supportedAdPlatforms)[number];

const supportedPlatformSet = new Set<AdPlatformSlug>(supportedAdPlatforms);
const lowerLevelMetricPlatformSet = new Set<AdPlatformSlug>(lowerLevelMetricPlatforms);
const strictLowerLevelMetricPlatformSet = new Set<AdPlatformSlug>(strictLowerLevelMetricPlatforms);

const platformDisplayNames: Record<AdPlatformSlug, string> = {
  meta: 'Meta Ads',
  google: 'Google Ads',
  tiktok: 'TikTok Ads',
  linkedin: 'LinkedIn Ads',
  reddit: 'Reddit Ads',
};

export const supportedAdPlatformDbValues: Array<(typeof platformSlugToDb)[SupportedAdPlatformSlug]> =
  supportedAdPlatforms.map((platform) => platformSlugToDb[platform]);

export function isSupportedAdPlatform(value: string): value is SupportedAdPlatformSlug {
  return supportedPlatformSet.has(value as AdPlatformSlug);
}

export function isSupportedAdPlatformDb(value: string): value is (typeof supportedAdPlatformDbValues)[number] {
  return supportedAdPlatformDbValues.includes(value as (typeof supportedAdPlatformDbValues)[number]);
}

export function getPlatformDisplayName(platform: AdPlatformSlug): string {
  return platformDisplayNames[platform];
}

export function filterSupportedPlatformDbValues(values: string[]) {
  return values.filter(isSupportedAdPlatformDb);
}

export function supportsLowerLevelMetricRows(platform: AdPlatformSlug): boolean {
  return lowerLevelMetricPlatformSet.has(platform);
}

export function requiresLowerLevelMetricRowsForUpgrade(platform: AdPlatformSlug): boolean {
  return strictLowerLevelMetricPlatformSet.has(platform);
}
