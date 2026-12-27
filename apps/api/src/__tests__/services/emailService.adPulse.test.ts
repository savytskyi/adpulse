import { jest } from '@jest/globals';
import { EmailService } from '../../services/emailService';
import { TokenService } from '../../services/tokenService';

jest.mock('../../services/tokenService');

const mockTokenService = TokenService as jest.Mocked<typeof TokenService>;

describe('EmailService sendAdPulseReportEmail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BACKEND_URL = 'https://api.example.com';
    mockTokenService.generateEmailPreferenceToken.mockReturnValue('report-preference-token');
  });

  afterEach(() => {
    delete process.env.BACKEND_URL;
  });

  it('delegates to the internal email sender', async () => {
    const service = new EmailService();
    const sendEmailSpy = jest.spyOn(service as any, 'sendEmail').mockResolvedValue(true);

    await service.sendAdPulseReportEmail({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      to: 'ops@example.com',
      subject: 'AdPulse report',
      html: '<p>Hello</p>',
      text: 'Hello',
    });

    expect(sendEmailSpy).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ops@example.com',
      subject: 'AdPulse report',
      html: expect.stringContaining('<p>Hello</p>'),
      text: expect.stringContaining('Hello'),
    }));
    expect(sendEmailSpy).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('https://api.example.com/api/settings/email/report-delivery/disable?token=report-preference-token'),
      text: expect.stringContaining('https://api.example.com/api/settings/email/report-delivery/disable?token=report-preference-token'),
    }));
    expect(mockTokenService.generateEmailPreferenceToken).toHaveBeenCalledWith({
      userId: 'user-1',
      workspaceId: 'workspace-1',
      email: 'ops@example.com',
      preference: 'report_delivery_email',
    });
  });

  it('adds workspace-scoped preference links to operator alert emails', async () => {
    const service = new EmailService();
    const sendEmailSpy = jest.spyOn(service as any, 'sendEmail').mockResolvedValue(true);

    await service.sendAdPulseOperatorEmail({
      userId: 'user-1',
      workspaceId: 'workspace-2',
      to: 'ops@example.com',
      subject: 'AdPulse urgent alert',
      html: '<p>Alert</p>',
      text: 'Alert',
    });

    expect(sendEmailSpy).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('https://api.example.com/api/settings/email/report-delivery/disable?token=report-preference-token'),
      text: expect.stringContaining('https://api.example.com/api/settings/email/report-delivery/disable?token=report-preference-token'),
    }));
    expect(mockTokenService.generateEmailPreferenceToken).toHaveBeenCalledWith({
      userId: 'user-1',
      workspaceId: 'workspace-2',
      email: 'ops@example.com',
      preference: 'report_delivery_email',
    });
  });

  it('sends report test emails without adding preference links', async () => {
    const service = new EmailService();
    const sendEmailSpy = jest.spyOn(service as any, 'sendEmail').mockResolvedValue(true);

    await service.sendAdPulseReportTestEmail({
      to: 'preview@example.com',
      subject: '[Test] AdPulse report',
      html: '<p>Preview</p>',
      text: 'Preview',
    });

    expect(sendEmailSpy).toHaveBeenCalledWith({
      to: 'preview@example.com',
      subject: '[Test] AdPulse report',
      html: '<p>Preview</p>',
      text: 'Preview',
    });
    expect(mockTokenService.generateEmailPreferenceToken).not.toHaveBeenCalled();
  });
});
