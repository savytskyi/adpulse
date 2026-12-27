import { describe, expect, it } from 'vitest';
import {
  buildAudienceSourceOptions,
  describeConnectedAccounts,
  getAggregateConnectionStatus,
  getAudienceVisibleStatus,
  getNextSelection,
  isAccessRequiredError,
  sortAccounts,
  sortAudienceSources,
  sortPlatformIntegrations,
} from './integrationsPage';
import type { AudienceSourceItem, IntegrationItem } from './types';

describe('integrationsPage helpers', () => {
  it('recognizes missing access by the code of the API and not by the message', () => {
    expect(isAccessRequiredError(Object.assign(new Error('Any text'), { code: 'ENTITLEMENT_REQUIRED' }))).toBe(true);
    expect(isAccessRequiredError(new Error('An active subscription is required'))).toBe(false);
    expect(isAccessRequiredError(null)).toBe(false);
  });

  it('toggles account selection ids', () => {
    expect(getNextSelection(['a', 'b'], 'a')).toEqual(['b']);
    expect(getNextSelection(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('sorts selected accounts first and then alphabetically', () => {
    const accounts = [
      { id: '2', name: 'bravo', externalAccountId: '2', isSelected: false, currency: 'USD', timezone: 'UTC' },
      { id: '3', name: 'Alpha', externalAccountId: '3', isSelected: false, currency: 'USD', timezone: 'UTC' },
      { id: '1', name: 'Alpha', externalAccountId: '1', isSelected: false, currency: 'USD', timezone: 'UTC' },
    ];

    expect(sortAccounts(accounts, new Set(['2'])).map((account) => account.id)).toEqual(['2', '1', '3']);
  });

  it('sorts platform integrations by status priority and then alphabetically', () => {
    const integrations: IntegrationItem[] = [
      { platform: 'tiktok', status: 'DISCONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'google', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'meta', status: 'RECONNECT_REQUIRED', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'reddit', status: 'UNKNOWN', accountCount: 0, selectedAccountIds: [], accounts: [] },
      { platform: 'linkedin', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [] },
    ];

    expect(sortPlatformIntegrations(integrations).map((item) => item.platform)).toEqual(['google', 'linkedin', 'meta', 'reddit', 'tiktok']);
  });

  it('keeps missing and unknown aggregate statuses visible', () => {
    expect(getAggregateConnectionStatus([])).toBe('UNKNOWN');
    expect(getAggregateConnectionStatus([null])).toBe('UNKNOWN');
    expect(getAggregateConnectionStatus(['DISCONNECTED', 'UNKNOWN'])).toBe('UNKNOWN');
    expect(getAggregateConnectionStatus(['CONNECTED', 'DISCONNECTED'])).toBe('PARTIAL');
  });

  it('builds connection summaries for zero, one, and many accounts', () => {
    expect(describeConnectedAccounts(0)).toBe('The connection succeeded, but no ad accounts were returned yet.');
    expect(describeConnectedAccounts(1)).toBe('1 ad account is now available to review, and recent ad metrics were synced.');
    expect(describeConnectedAccounts(3)).toBe('3 ad accounts are now available to review, and recent ad metrics were synced.');
  });

  it('sorts audience sources by selection and then alphabetically', () => {
    const sources: AudienceSourceItem[] = [
      { id: '2', provider: 'instagram', providerLabel: 'Instagram', sourceId: '2', sourceName: 'Zulu', isSelected: false, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      { id: '3', provider: 'instagram', providerLabel: 'Instagram', sourceId: '3', sourceName: 'alpha', isSelected: false, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      { id: '1', provider: 'instagram', providerLabel: 'Instagram', sourceId: '1', sourceName: 'Bravo', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
    ];

    expect(sortAudienceSources(sources).map((source) => source.id)).toEqual(['1', '3', '2']);
  });

  it('marks reconnect-required audience source options', () => {
    expect(buildAudienceSourceOptions([
      { id: '1', provider: 'instagram', providerLabel: 'Instagram', sourceId: '1', sourceName: '@adpulse', isSelected: true, status: 'RECONNECT_REQUIRED', lastSyncedAt: null, metadata: null },
      { id: '2', provider: 'instagram', providerLabel: 'Instagram', sourceId: '2', sourceName: '@unknown', isSelected: true, status: 'UNKNOWN', lastSyncedAt: null, metadata: null },
    ])).toEqual([
      { id: '1', label: '@adpulse', platform: 'instagram', description: 'Reconnect required' },
      { id: '2', label: '@unknown', platform: 'instagram', description: 'Status unavailable' },
    ]);
  });

  it('derives audience card visible statuses and connect button visibility', () => {
    expect(getAudienceVisibleStatus({ provider: 'instagram', label: 'Instagram', status: 'CONNECTED', isConfigured: true, availableCount: 1, selectedCount: 1, lastSyncedAt: null }, true, null)).toBe('PENDING');
    expect(getAudienceVisibleStatus(null, false, 'Unable to load audience connections')).toBe('UNAVAILABLE');
    expect(getAudienceVisibleStatus(null, false, null)).toBe('UNKNOWN');
  });
});
