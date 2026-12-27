import { getPlatformLabel } from './reportTable';
import type {
  AttributionConnectionsOverview,
  AudienceConnectionsOverview,
  IntegrationItem,
  OrganicSocialConnectionsOverviewResponse,
  PaymentConnectionsOverview,
} from './types';

export type IntegrationReconnectCategory = 'ad' | 'audience' | 'organic-social' | 'attribution' | 'messaging' | 'payment';

export type IntegrationFocusTarget = {
  category: IntegrationReconnectCategory;
  provider: string;
};

export type IntegrationReconnectWarning = IntegrationFocusTarget & {
  href: string;
  key: string;
  label: string;
};

export type IntegrationReconnectWarningsEventDetail = {
  warnings: IntegrationReconnectWarning[];
  workspaceId: string;
};

type ReconnectWarningData = {
  integrations?: IntegrationItem[] | null;
  audienceOverview?: AudienceConnectionsOverview | null;
  organicSocialOverview?: OrganicSocialConnectionsOverviewResponse | null;
  attributionOverview?: AttributionConnectionsOverview | null;
  paymentOverview?: PaymentConnectionsOverview | null;
};

export const INTEGRATION_RECONNECT_WARNINGS_EVENT = 'adpulse:integration-reconnect-warnings-updated';

const categoryRanks: Record<IntegrationReconnectCategory, number> = {
  ad: 0,
  audience: 1,
  'organic-social': 2,
  attribution: 3,
  messaging: 4,
  payment: 5,
};

const providerAliases: Record<string, string> = {
  'apple-iap': 'apple_iap',
  'facebook-pages': 'facebook_page',
  'google-ads': 'google',
  google_ads: 'google',
  'google-play': 'google_play',
  'linkedin-ads': 'linkedin',
  linkedin_ads: 'linkedin',
  'meta-ads': 'meta',
  meta_ads: 'meta',
  'reddit-ads': 'reddit',
  reddit_ads: 'reddit',
  'tiktok-ads': 'tiktok',
  tiktok_ads: 'tiktok',
};

const adFocusProviders = new Set(['meta', 'google', 'tiktok', 'linkedin', 'reddit']);

function isReconnectRequired(status: string | null | undefined) {
  return status?.toUpperCase() === 'RECONNECT_REQUIRED';
}

function isReconnectCategory(value: string | null): value is IntegrationReconnectCategory {
  return value === 'ad' || value === 'audience' || value === 'organic-social' || value === 'attribution' || value === 'messaging' || value === 'payment';
}

function normalizeProviderForFocus(provider: string) {
  const normalized = provider.trim().toLowerCase();
  return providerAliases[normalized] || normalized;
}

function slugProvider(provider: string) {
  return normalizeProviderForFocus(provider)
    .replace(/_/g, '-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normalizeIntegrationFocusTarget(target: IntegrationFocusTarget): IntegrationFocusTarget {
  return {
    category: target.category,
    provider: normalizeProviderForFocus(target.provider),
  };
}

export function integrationFocusKey(target: IntegrationFocusTarget) {
  const normalizedTarget = normalizeIntegrationFocusTarget(target);
  return `${normalizedTarget.category}:${normalizedTarget.provider}`;
}

export function getIntegrationTargetId(category: IntegrationReconnectCategory, provider: string) {
  return `integration-${category}-${slugProvider(provider)}`;
}

export function createIntegrationFocusHref(category: IntegrationReconnectCategory, provider: string) {
  const normalizedProvider = normalizeProviderForFocus(provider);
  const searchParams = new URLSearchParams({
    integrationType: category,
    integration: normalizedProvider,
  });

  return `/app/integrations?${searchParams.toString()}#${getIntegrationTargetId(category, normalizedProvider)}`;
}

export function getIntegrationFocusFromSearchParams(searchParams: URLSearchParams): IntegrationFocusTarget | null {
  const category = searchParams.get('integrationType');
  const provider = searchParams.get('integration') || searchParams.get('provider');

  if (isReconnectCategory(category) && provider?.trim()) {
    return normalizeIntegrationFocusTarget({ category, provider });
  }

  const platform = searchParams.get('platform');
  const normalizedPlatform = platform?.trim() ? normalizeProviderForFocus(platform) : null;
  if (normalizedPlatform && adFocusProviders.has(normalizedPlatform) && !searchParams.get('code') && !searchParams.get('state')) {
    return { category: 'ad', provider: normalizedPlatform };
  }

  return null;
}

function createWarning(category: IntegrationReconnectCategory, provider: string, label: string): IntegrationReconnectWarning {
  const normalizedProvider = normalizeProviderForFocus(provider);

  return {
    category,
    href: createIntegrationFocusHref(category, normalizedProvider),
    key: `${category}:${normalizedProvider}`,
    label,
    provider: normalizedProvider,
  };
}

export function buildIntegrationReconnectWarnings({
  integrations,
  audienceOverview,
  organicSocialOverview,
  attributionOverview,
  paymentOverview,
}: ReconnectWarningData): IntegrationReconnectWarning[] {
  const warnings = new Map<string, IntegrationReconnectWarning>();

  (integrations || []).forEach((integration) => {
    if (isReconnectRequired(integration.status)) {
      const warning = createWarning('ad', integration.platform, getPlatformLabel(integration.platform));
      warnings.set(warning.key, warning);
    }
  });

  (audienceOverview?.statuses || []).forEach((status) => {
    if (isReconnectRequired(status.status)) {
      const warning = createWarning('audience', status.provider, status.label);
      warnings.set(warning.key, warning);
    }
  });

  (organicSocialOverview?.statuses || []).forEach((status) => {
    if (isReconnectRequired(status.status)) {
      const warning = createWarning('audience', status.provider, status.label);
      warnings.set(warning.key, warning);
    }
  });

  (attributionOverview?.statuses || []).forEach((status) => {
    if (isReconnectRequired(status.status)) {
      const warning = createWarning('attribution', status.provider, status.label);
      warnings.set(warning.key, warning);
    }
  });

  (paymentOverview?.statuses || []).forEach((status) => {
    if (isReconnectRequired(status.status)) {
      const warning = createWarning('payment', status.provider, status.label);
      warnings.set(warning.key, warning);
    }
  });

  return [...warnings.values()].sort((left, right) => {
    return categoryRanks[left.category] - categoryRanks[right.category]
      || left.label.localeCompare(right.label, undefined, { sensitivity: 'base' });
  });
}

export function formatReconnectWarningMessage(warnings: IntegrationReconnectWarning[]) {
  const labels = warnings.map((warning) => warning.label);

  if (labels.length === 0) {
    return '';
  }

  if (labels.length === 1) {
    return `${labels[0]} needs to be reconnected.`;
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]} need to be reconnected.`;
  }

  if (labels.length === 3) {
    return `${labels[0]}, ${labels[1]}, and ${labels[2]} need to be reconnected.`;
  }

  return `${labels[0]}, ${labels[1]}, ${labels[2]}, and ${labels.length - 3} more need to be reconnected.`;
}

export function notifyIntegrationReconnectWarningsChanged(warnings: IntegrationReconnectWarning[], workspaceId?: string | null) {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(new CustomEvent<IntegrationReconnectWarning[] | IntegrationReconnectWarningsEventDetail>(INTEGRATION_RECONNECT_WARNINGS_EVENT, {
    detail: workspaceId ? { warnings, workspaceId } : warnings,
  }));
}
