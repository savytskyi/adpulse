import {
  getAttributionProvider,
  isKnownAttributionProvider,
  isSupportedAttributionProvider,
  parseAttributionProvider,
} from '../../../modules/adPulse/mobileAttribution/providers';
import { attributionProviderSlugs, knownAttributionProviderSlugs } from '../../../modules/adPulse/mobileAttribution/types';

describe('attribution provider registry', () => {
  it('only exposes implemented providers as supported', () => {
    expect(knownAttributionProviderSlugs).toEqual(['appsflyer', 'branch', 'adjust', 'singular']);
    expect(attributionProviderSlugs).toEqual(['appsflyer']);
    expect(isKnownAttributionProvider('branch')).toBe(true);
    expect(isSupportedAttributionProvider('branch')).toBe(false);
  });

  it('rejects known but unimplemented providers before lookup', () => {
    expect(() => parseAttributionProvider('branch')).toThrow('Unsupported attribution provider. Supported providers: appsflyer');
    expect(getAttributionProvider('appsflyer').provider).toBe('appsflyer');
  });
});
