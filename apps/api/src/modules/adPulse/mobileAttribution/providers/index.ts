import { BadRequestError } from '../../../../middleware/errorHandler';
import {
  AttributionProvider,
  AttributionProviderSlug,
  attributionProviderSlugs,
  getAttributionProviderLabel,
  knownAttributionProviderSlugs,
} from '../types';
import {
  AttributionProviderConfigurationError,
  AttributionProviderReconnectRequiredError,
} from './errors';
import { AppsFlyerAttributionProvider } from './appsflyer';

export {
  AttributionProviderConfigurationError,
  AttributionProviderReconnectRequiredError,
};

const providerRegistry: Partial<Record<AttributionProviderSlug, AttributionProvider>> = {
  appsflyer: new AppsFlyerAttributionProvider(),
};

export function isKnownAttributionProvider(value: string): value is AttributionProviderSlug {
  return knownAttributionProviderSlugs.includes(value as AttributionProviderSlug);
}

export function isSupportedAttributionProvider(value: string): value is AttributionProviderSlug {
  return attributionProviderSlugs.includes(value as AttributionProviderSlug);
}

export function parseAttributionProvider(value: string): AttributionProviderSlug {
  if (!isSupportedAttributionProvider(value)) {
    throw new BadRequestError(`Unsupported attribution provider. Supported providers: ${attributionProviderSlugs.join(', ')}`);
  }

  return value;
}

export function getAttributionProvider(provider: AttributionProviderSlug): AttributionProvider {
  const resolved = providerRegistry[provider];

  if (!resolved) {
    throw new BadRequestError(`${getAttributionProviderLabel(provider)} is not implemented yet`);
  }

  return resolved;
}

export function isAttributionProviderReconnectError(error: unknown): error is AttributionProviderReconnectRequiredError {
  return error instanceof AttributionProviderReconnectRequiredError;
}
