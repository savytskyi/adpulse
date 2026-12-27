import { beforeEach, describe, expect, it } from 'vitest';
import { clearIntegrationOAuthWorkspace, readIntegrationOAuthWorkspace, storeIntegrationOAuthWorkspace } from './integrationOAuthWorkspace';

describe('integration OAuth workspace storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('stores and reads the initiating workspace for the matching platform', () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-original');

    expect(readIntegrationOAuthWorkspace('google')).toBe('workspace-original');
    expect(readIntegrationOAuthWorkspace('meta')).toBeNull();
  });

  it('stores concurrent OAuth workspace hints by provider state', () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-first', 'state-first');
    storeIntegrationOAuthWorkspace('google', 'workspace-second', 'state-second');

    expect(readIntegrationOAuthWorkspace('google', 'state-first')).toBe('workspace-first');
    expect(readIntegrationOAuthWorkspace('google', 'state-second')).toBe('workspace-second');
  });

  it('clears only the matching platform workspace hint', () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-original');

    clearIntegrationOAuthWorkspace('meta');
    expect(readIntegrationOAuthWorkspace('google')).toBe('workspace-original');

    clearIntegrationOAuthWorkspace('google');
    expect(readIntegrationOAuthWorkspace('google')).toBeNull();
  });

  it('clears only the matching provider state when state is supplied', () => {
    storeIntegrationOAuthWorkspace('google', 'workspace-first', 'state-first');
    storeIntegrationOAuthWorkspace('google', 'workspace-second', 'state-second');
    storeIntegrationOAuthWorkspace('meta', 'workspace-meta', 'state-first');

    clearIntegrationOAuthWorkspace('google', 'state-first');

    expect(readIntegrationOAuthWorkspace('google', 'state-first')).toBeNull();
    expect(readIntegrationOAuthWorkspace('google', 'state-second')).toBe('workspace-second');
    expect(readIntegrationOAuthWorkspace('meta', 'state-first')).toBe('workspace-meta');
  });

  it('ignores empty workspace ids and invalid stored values', () => {
    storeIntegrationOAuthWorkspace('google', null);
    expect(readIntegrationOAuthWorkspace('google')).toBeNull();

    window.localStorage.setItem('ad-pulse-integration-oauth-workspace', '{bad json');
    expect(readIntegrationOAuthWorkspace('google')).toBeNull();
  });
  it('purges legacy plaintext hints and stores only a session-scoped digest', () => {
    const storageKey = 'ad-pulse-integration-oauth-workspace';
    window.localStorage.setItem(storageKey, JSON.stringify({ platform: 'google', workspaceId: 'old', state: 'synthetic-legacy-state' }));
    storeIntegrationOAuthWorkspace('google', 'workspace-original', 'synthetic-oauth-state');

    expect(window.localStorage.getItem(storageKey)).toBeNull();
    expect(window.sessionStorage.getItem(storageKey)).not.toContain('synthetic-oauth-state');
    expect(readIntegrationOAuthWorkspace('google', 'synthetic-oauth-state')).toBe('workspace-original');
    expect(readIntegrationOAuthWorkspace('google', 'wrong-state')).toBeNull();
  });

});
