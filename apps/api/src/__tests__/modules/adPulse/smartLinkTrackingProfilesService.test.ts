import {
  buildPublicTrackingProfile,
  validateTrackingProviderConfig,
} from '../../../modules/adPulse/smartLinks/smartLinkTrackingProfilesService';

describe('smartLinkTrackingProfilesService', () => {
  const originalCustomScriptFlag = process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS;

  afterEach(() => {
    if (originalCustomScriptFlag === undefined) {
      delete process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS;
    } else {
      process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS = originalCustomScriptFlag;
    }
  });

  it('validates required provider fields', () => {
    expect(() => validateTrackingProviderConfig('META_PIXEL', {})).toThrow('Meta pixel ID is required');
    expect(() => validateTrackingProviderConfig('GOOGLE_GTAG', {})).toThrow('Google tag measurement ID or Ads conversion ID is required');
    expect(validateTrackingProviderConfig('GOOGLE_ANALYTICS_4', { measurementId: 'G-123' })).toEqual({ measurementId: 'G-123' });
    expect(validateTrackingProviderConfig('GOOGLE_GTAG', { adsConversionId: 'AW-123' })).toEqual({ adsConversionId: 'AW-123' });
    expect(validateTrackingProviderConfig('GOOGLE_ADS', { adsConversionId: 'AW-456', defaultConversionLabel: ' signup ' })).toEqual({
      adsConversionId: 'AW-456',
      defaultConversionLabel: 'signup',
    });
    expect(validateTrackingProviderConfig('TIKTOK_PIXEL', { pixelId: ' tk-1 ', accessToken: ' secret ' })).toEqual({
      pixelId: 'tk-1',
      accessToken: 'secret',
    });
    expect(validateTrackingProviderConfig('MIXPANEL', { token: ' mix-token ' })).toEqual({ token: 'mix-token' });
  });

  it('normalizes provider configs without retaining empty values', () => {
    expect(validateTrackingProviderConfig('POSTHOG', { apiKey: ' ph-key ' })).toEqual({
      apiKey: 'ph-key',
      host: 'https://app.posthog.com',
    });
    expect(validateTrackingProviderConfig('LINKEDIN_INSIGHT', {
      partnerId: ' partner-1 ',
      conversionIds: {
        lead: ' 123 ',
        empty: ' ',
        invalid: 123,
      },
    })).toEqual({
      partnerId: 'partner-1',
      conversionIds: { lead: '123' },
    });
    expect(validateTrackingProviderConfig('LINKEDIN_INSIGHT', {
      partnerId: 'partner-1',
      conversionIds: ['not', 'a', 'map'],
    } as any)).toEqual({
      partnerId: 'partner-1',
    });
  });

  it('does not expose server-side tokens in the public tracking payload', () => {
    const payload = buildPublicTrackingProfile({
      id: 'profile-1',
      projectId: 'user-1',
      name: 'Main tracking',
      description: null,
      isDefault: true,
      createdAt: new Date('2026-04-27T10:00:00.000Z'),
      updatedAt: new Date('2026-04-27T10:00:00.000Z'),
      providers: [
        {
          id: 'provider-1',
          projectId: 'user-1',
          trackingProfileId: 'profile-1',
          provider: 'META_PIXEL',
          name: 'Meta',
          enabled: true,
          config: {
            pixelId: '123',
            accessToken: 'server-secret',
            testEventCode: 'TEST123',
          },
          createdAt: new Date('2026-04-27T10:00:00.000Z'),
          updatedAt: new Date('2026-04-27T10:00:00.000Z'),
        },
      ],
    } as any);

    expect(payload?.providers[0].config).toEqual({ pixelId: '123', testEventCode: 'TEST123' });
    expect(JSON.stringify(payload)).not.toContain('server-secret');
  });

  it('handles missing profiles and non-object public provider config safely', () => {
    expect(buildPublicTrackingProfile(null)).toBeNull();

    const payload = buildPublicTrackingProfile({
      id: 'profile-1',
      projectId: 'user-1',
      name: 'Main tracking',
      description: null,
      isDefault: true,
      createdAt: new Date('2026-04-27T10:00:00.000Z'),
      updatedAt: new Date('2026-04-27T10:00:00.000Z'),
      providers: [
        {
          id: 'provider-1',
          projectId: 'user-1',
          trackingProfileId: 'profile-1',
          provider: 'POSTHOG',
          name: 'PostHog',
          enabled: true,
          config: 'not-an-object',
          createdAt: new Date('2026-04-27T10:00:00.000Z'),
          updatedAt: new Date('2026-04-27T10:00:00.000Z'),
        },
      ],
    } as any);

    expect(payload?.providers).toEqual([
      expect.objectContaining({
        provider: 'POSTHOG',
        config: {},
      }),
    ]);
  });

  it('rejects custom scripts unless explicitly enabled', () => {
    delete process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS;
    expect(() => validateTrackingProviderConfig('CUSTOM_SCRIPT', { headHtml: '<script>console.log(1)</script>' })).toThrow('Custom scripts are disabled');
  });

  it('rejects unsafe custom script markup even when custom scripts are enabled', () => {
    process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS = 'true';

    expect(() => validateTrackingProviderConfig('CUSTOM_SCRIPT', { bodyHtml: '<img src=x onerror="alert(1)">' })).toThrow(
      'Custom script HTML contains unsafe markup',
    );
  });

  it('accepts safe custom script markup only when custom scripts are enabled', () => {
    process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS = 'yes';

    expect(validateTrackingProviderConfig('CUSTOM_SCRIPT', {
      headHtml: ' <script defer src="https://cdn.example.test/tracker.js"></script> ',
      bodyHtml: '',
    })).toEqual({
      headHtml: '<script defer src="https://cdn.example.test/tracker.js"></script>',
    });
  });

  it('omits disabled providers and custom scripts from public tracking payloads', () => {
    const payload = buildPublicTrackingProfile({
      id: 'profile-1',
      projectId: 'user-1',
      name: 'Main tracking',
      description: null,
      isDefault: true,
      createdAt: new Date('2026-04-27T10:00:00.000Z'),
      updatedAt: new Date('2026-04-27T10:00:00.000Z'),
      providers: [
        {
          id: 'disabled-provider',
          projectId: 'user-1',
          trackingProfileId: 'profile-1',
          provider: 'META_PIXEL',
          name: 'Disabled Meta',
          enabled: false,
          config: { pixelId: '123' },
          createdAt: new Date('2026-04-27T10:00:00.000Z'),
          updatedAt: new Date('2026-04-27T10:00:00.000Z'),
        },
        {
          id: 'custom-script',
          projectId: 'user-1',
          trackingProfileId: 'profile-1',
          provider: 'CUSTOM_SCRIPT',
          name: 'Custom',
          enabled: true,
          config: { headHtml: '<script>console.log(1)</script>' },
          createdAt: new Date('2026-04-27T10:00:00.000Z'),
          updatedAt: new Date('2026-04-27T10:00:00.000Z'),
        },
      ],
    } as any);

    expect(payload).toBeNull();
  });
});
