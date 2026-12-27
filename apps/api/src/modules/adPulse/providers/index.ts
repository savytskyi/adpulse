import type { AdPlatformSlug } from '../types';
import { BaseAdsProvider, ProviderConfigurationError, ProviderReconnectRequiredError } from './internal';
import { GoogleAdsProvider } from './google';
import { LinkedInAdsProvider } from './linkedin';
import { MetaAdsProvider } from './meta';
import { RedditAdsProvider } from './reddit';
import { TikTokAdsProvider } from './tiktok';

export {
  GoogleAdsProvider,
  LinkedInAdsProvider,
  MetaAdsProvider,
  ProviderConfigurationError,
  ProviderReconnectRequiredError,
  RedditAdsProvider,
  TikTokAdsProvider,
};

const providerRegistry: Record<AdPlatformSlug, BaseAdsProvider> = {
  meta: new MetaAdsProvider(),
  google: new GoogleAdsProvider(),
  tiktok: new TikTokAdsProvider(),
  linkedin: new LinkedInAdsProvider(),
  reddit: new RedditAdsProvider(),
};

export function getAdsProvider(platform: AdPlatformSlug): BaseAdsProvider {
  return providerRegistry[platform];
}

export function isProviderReconnectError(error: unknown): error is ProviderReconnectRequiredError {
  return error instanceof ProviderReconnectRequiredError;
}
