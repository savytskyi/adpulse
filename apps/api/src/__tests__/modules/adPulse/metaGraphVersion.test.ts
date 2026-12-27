import {
  DEFAULT_META_GRAPH_API_VERSION,
  normalizeMetaGraphVersion,
  resolveMetaGraphVersion,
} from '../../../modules/adPulse/providers/metaGraphVersion';

describe('metaGraphVersion', () => {
  it('defaults to the current Meta Graph API version', () => {
    expect(DEFAULT_META_GRAPH_API_VERSION).toBe('v25.0');
    expect(resolveMetaGraphVersion()).toBe('v25.0');
    expect(resolveMetaGraphVersion('', '   ', undefined)).toBe('v25.0');
  });

  it('normalizes configured versions with or without a v prefix', () => {
    expect(normalizeMetaGraphVersion('25.0')).toBe('v25.0');
    expect(normalizeMetaGraphVersion(' v25.0 ')).toBe('v25.0');
    expect(normalizeMetaGraphVersion('V24.0')).toBe('v24.0');
  });

  it('uses the first configured version in fallback order', () => {
    expect(resolveMetaGraphVersion(undefined, '24.0', '23.0')).toBe('v24.0');
    expect(resolveMetaGraphVersion('v23.0', 'v24.0')).toBe('v23.0');
  });
});
