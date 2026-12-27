import {
  createSmartLinkVisitProof,
  isTrackablePublicSmartLinkRequest,
  isValidSmartLinkVisitProof,
} from '../../../modules/adPulse/smartLinks/smartLinkPublicTracking';

describe('smartLinkPublicTracking', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalPublicPagesUrl = process.env.PUBLIC_PAGES_URL;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
    if (originalPublicPagesUrl === undefined) {
      delete process.env.PUBLIC_PAGES_URL;
    } else {
      process.env.PUBLIC_PAGES_URL = originalPublicPagesUrl;
    }
    delete process.env.AD_PULSE_SMART_LINK_TRACK_UNTRUSTED_PUBLIC_REQUESTS;
  });

  it('signs visit ids and rejects tampered proofs', () => {
    const proof = createSmartLinkVisitProof('visit-1');

    expect(isValidSmartLinkVisitProof('visit-1', proof)).toBe(true);
    expect(isValidSmartLinkVisitProof('visit-2', proof)).toBe(false);
    expect(isValidSmartLinkVisitProof('visit-1', 'tampered')).toBe(false);
  });

  it('tracks production render requests only from allowed public origins by default', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.PUBLIC_PAGES_URL = 'https://pages.example.com';

    expect(isTrackablePublicSmartLinkRequest((name) => new Map([['origin', 'https://pages.example.com']]).get(name))).toBe(true);
    expect(isTrackablePublicSmartLinkRequest((name) => new Map([['origin', 'https://evil.example']]).get(name))).toBe(false);
    expect(isTrackablePublicSmartLinkRequest(() => undefined)).toBe(false);
  });
});
