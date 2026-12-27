import { describe, expect, it, vi } from 'vitest';
import {
  buildIntegrationReconnectWarnings,
  createIntegrationFocusHref,
  formatReconnectWarningMessage,
  getIntegrationFocusFromSearchParams,
  notifyIntegrationReconnectWarningsChanged,
} from './integrationReconnectWarnings';

describe('integration reconnect warnings', () => {
  it('collects reconnect-required integrations across provider groups', () => {
    const warnings = buildIntegrationReconnectWarnings({
      integrations: [
        { platform: 'google', status: 'RECONNECT_REQUIRED', accountCount: 1, selectedAccountIds: [], accounts: [] },
        { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: [], accounts: [] },
      ],
      audienceOverview: {
        statuses: [
          { provider: 'instagram', label: 'Instagram', status: 'RECONNECT_REQUIRED', isConfigured: true, availableCount: 1, selectedCount: 1, lastSyncedAt: null },
        ],
        sources: [],
      },
      organicSocialOverview: {
        statuses: [
          { provider: 'threads', label: 'Threads', status: 'RECONNECT_REQUIRED', isConfigured: true, connectedAccountCount: 1, lastSyncedAt: null, requiredScopes: [] },
        ],
        connections: [],
      },
      attributionOverview: {
        statuses: [
          { provider: 'appsflyer', label: 'AppsFlyer', status: 'CONNECTED', isConfigured: true, accountName: null, lastSyncedAt: null, connectedAt: null, appCount: 0, selectedAppCount: 0 },
        ],
        apps: [],
      },
      paymentOverview: {
        statuses: [
          { provider: 'stripe', label: 'Stripe', status: 'RECONNECT_REQUIRED', isConfigured: true, accountName: 'Main', lastSyncedAt: null, connectedAt: null },
        ],
      },
    });

    expect(warnings.map((warning) => warning.key)).toEqual(['ad:google', 'audience:instagram', 'audience:threads', 'payment:stripe']);
    expect(warnings[0].href).toBe('/app/integrations?integrationType=ad&integration=google#integration-ad-google');
    expect(warnings[2].href).toBe('/app/integrations?integrationType=audience&integration=threads#integration-audience-threads');
    expect(formatReconnectWarningMessage(warnings)).toBe('Google, Instagram, Threads, and 1 more need to be reconnected.');
  });

  it('creates and parses focused integration links', () => {
    const href = createIntegrationFocusHref('organic-social', 'facebook-pages');
    const url = new URL(href, 'https://app.example.test');

    expect(href).toBe('/app/integrations?integrationType=organic-social&integration=facebook_page#integration-organic-social-facebook-page');
    expect(getIntegrationFocusFromSearchParams(url.searchParams)).toEqual({ category: 'organic-social', provider: 'facebook_page' });
  });

  it('notifies listeners when reconnect warnings change', () => {
    const listener = vi.fn();

    window.addEventListener('adpulse:integration-reconnect-warnings-updated', listener);
    notifyIntegrationReconnectWarningsChanged([
      {
        category: 'ad',
        href: '/app/integrations?integrationType=ad&integration=meta#integration-ad-meta',
        key: 'ad:meta',
        label: 'Meta',
        provider: 'meta',
      },
    ]);
    window.removeEventListener('adpulse:integration-reconnect-warnings-updated', listener);

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ detail: [expect.objectContaining({ key: 'ad:meta' })] }));
  });
});
