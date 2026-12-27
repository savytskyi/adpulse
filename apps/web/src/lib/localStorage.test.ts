import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStoredJson, writeStoredJson } from './localStorage';

describe('localStorage helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('reads and writes JSON values from localStorage', () => {
    writeStoredJson('dashboard-view', { accountIds: ['account-1'] });

    expect(window.localStorage.getItem('dashboard-view')).toBe('{"accountIds":["account-1"]}');
    expect(readStoredJson<{ accountIds: string[] }>('dashboard-view')).toEqual({ accountIds: ['account-1'] });
    expect(readStoredJson('missing-key')).toBeNull();
  });

  it('returns null for invalid json and ignores write failures', () => {
    window.localStorage.setItem('broken', '{bad json');

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    expect(readStoredJson('broken')).toBeNull();
    expect(() => writeStoredJson('dashboard-view', { accountIds: ['account-1'] })).not.toThrow();

    setItemSpy.mockRestore();
  });

  it('returns early when window is unavailable', () => {
    vi.stubGlobal('window', undefined);

    expect(readStoredJson('dashboard-view')).toBeNull();
    expect(writeStoredJson('dashboard-view', { accountIds: ['account-1'] })).toBeUndefined();
  });
});
