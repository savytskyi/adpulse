import {
  buildDefaultReportConfigCreateInput,
  resolveDefaultReportDeliveryChannels,
} from '../../../modules/adPulse/delivery/reportConfigDefaults';

describe('reportConfigDefaults', () => {
  it('enables default scheduled delivery when an email is available', () => {
    expect(resolveDefaultReportDeliveryChannels('ops@example.com')).toEqual(['EMAIL']);
    expect(buildDefaultReportConfigCreateInput({ userId: 'user-1', email: 'ops@example.com' })).toEqual({
      userId: 'user-1',
      includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
      deliveryChannels: ['EMAIL'],
      funnelType: 'directResponse',
      primaryKpi: 'auto',
      isEnabled: true,
    });
  });

  it('keeps email delivery off on a server without an email service', () => {
    const apiKey = process.env.MAILGUN_API_KEY;
    delete process.env.MAILGUN_API_KEY;
    try {
      expect(resolveDefaultReportDeliveryChannels('ops@example.com')).toEqual([]);
      expect(buildDefaultReportConfigCreateInput({ userId: 'user-1', email: 'ops@example.com' }).isEnabled).toBe(false);
    } finally {
      process.env.MAILGUN_API_KEY = apiKey;
    }
  });

  it('keeps scheduled delivery disabled when no default channel is available', () => {
    expect(resolveDefaultReportDeliveryChannels('')).toEqual([]);
    expect(buildDefaultReportConfigCreateInput({ userId: 'user-1', email: null })).toEqual({
      userId: 'user-1',
      includedPlatforms: ['META', 'GOOGLE', 'LINKEDIN', 'TIKTOK', 'REDDIT'],
      deliveryChannels: [],
      funnelType: 'directResponse',
      primaryKpi: 'auto',
      isEnabled: false,
    });
  });
});
