import { jest } from '@jest/globals';
import { EmailService } from '../../services/emailService';
import { User } from '../../generated/prisma/client';

// Mock dependencies
jest.mock('mailgun.js');
jest.mock('form-data', () => jest.fn());
jest.mock('../../services/tokenService');
jest.mock('../../lib/database', () => ({
  emailVerification: {
    create: jest.fn(),
  },
}));
jest.mock('crypto', () => {
  const actualCrypto = jest.requireActual<typeof import('crypto')>('crypto');
  return {
    ...actualCrypto,
    randomUUID: jest.fn(),
  };
});

import Mailgun from 'mailgun.js';
import { randomUUID } from 'crypto';
import { TokenService } from '../../services/tokenService';
import prisma from '../../lib/database';

const mockMailgun = Mailgun as jest.MockedClass<typeof Mailgun>;
const mockRandomUUID = randomUUID as jest.MockedFunction<typeof randomUUID>;
const mockTokenService = TokenService as jest.Mocked<typeof TokenService>;
const mockPrisma = prisma as jest.Mocked<typeof prisma>;

describe('EmailService', () => {
  let emailService: EmailService;
  let mockMailgunInstance: any;
  let mockMailgunClient: any;
  let consoleWarnSpy: jest.SpyInstance;
  let consoleLogSpy: jest.SpyInstance;
  let consoleErrorSpy: jest.SpyInstance;

  const mockUser: User = {
    id: 'user123',
    email: 'test@example.com',
    name: 'Test User',
    stripeCustomerId: null,
    phoneNumber: null,
    passwordHash: null,
    profilePhotoUrl: null,
    appleId: null,
    googleId: null,
    facebookId: null,
    bio: null,
    birthdate: null,
    emailVerified: false,
    emailVerifiedAt: null,
    isActive: true,
    lastSeenAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    // Mock Mailgun client methods
    mockMailgunInstance = {
      messages: {
        create: jest.fn(),
      },
      validate: {
        get: jest.fn(),
      },
    };

    mockMailgunClient = {
      client: jest.fn().mockReturnValue(mockMailgunInstance),
    };

    mockMailgun.mockImplementation(() => mockMailgunClient);

    // Mock console methods
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    jest.clearAllMocks();

    // Set up environment variables
    process.env.MAILGUN_USERNAME = 'api';
    process.env.MAILGUN_API_KEY = 'test-api-key';
    process.env.MAILGUN_DOMAIN = 'test.example.com';
    process.env.MAILGUN_FROM = 'noreply@test.example.com';
    delete process.env.MAILGUN_URL;
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.BACKEND_URL = 'https://api.example.com';
    process.env.ADMIN_EMAIL = 'admin@example.com';
  });

  afterEach(() => {
    consoleWarnSpy.mockRestore();
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    
    delete process.env.MAILGUN_USERNAME;
    delete process.env.MAILGUN_API_KEY;
    delete process.env.MAILGUN_DOMAIN;
    delete process.env.MAILGUN_FROM;
    delete process.env.MAILGUN_URL;
    delete process.env.FRONTEND_URL;
    delete process.env.BACKEND_URL;
    delete process.env.ADMIN_EMAIL;
    delete process.env.API_BASE_URL;
  });

  describe('constructor', () => {
    it('should initialize Mailgun with credentials', () => {
      emailService = new EmailService();

      expect(mockMailgun).toHaveBeenCalled();
      expect(mockMailgunClient.client).toHaveBeenCalledWith({
        username: 'api',
        key: 'test-api-key',
        url: 'https://api.mailgun.net',
      });
    });

    it('should use empty username when MAILGUN_USERNAME is missing', () => {
      delete process.env.MAILGUN_USERNAME;

      emailService = new EmailService();

      expect(mockMailgunClient.client).toHaveBeenCalledWith({
        username: 'api',
        key: 'test-api-key',
        url: 'https://api.mailgun.net',
      });
    });

    it('should warn when credentials are missing', () => {
      delete process.env.MAILGUN_API_KEY;

      emailService = new EmailService();

      expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_mailgun_credentials_not_configured_email_sending_won_t_work"'));
      expect(emailService.isConfigured()).toBe(false);
    });

    it('should warn when domain is missing', () => {
      delete process.env.MAILGUN_DOMAIN;

      emailService = new EmailService();

      expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_mailgun_credentials_not_configured_email_sending_won_t_work"'));
      expect(emailService.isConfigured()).toBe(false);
    });

    it('should use custom Mailgun URL when provided', () => {
      process.env.MAILGUN_URL = 'https://api.eu.mailgun.net';
      
      emailService = new EmailService();

      expect(mockMailgunClient.client).toHaveBeenCalledWith({
        username: 'api',
        key: 'test-api-key',
        url: 'https://api.eu.mailgun.net',
      });
    });

    it('reports when email delivery is configured', () => {
      emailService = new EmailService();

      expect(emailService.isConfigured()).toBe(true);
      expect(() => emailService.ensureConfigured()).not.toThrow();
    });

    it('throws when required email delivery is not configured', () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      expect(() => emailService.ensureConfigured()).toThrow('Email delivery is not configured');
    });
  });

  describe('sendEmail', () => {
    beforeEach(() => {
      emailService = new EmailService();
    });

    it('should send email successfully', async () => {
      const emailOptions = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      };

      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_123' });

      // Access private method for testing
      await (emailService as any).sendEmail(emailOptions);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', {
        from: 'noreply@test.example.com',
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      });
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_email_sent_successfully"'));
    });

    it('should use default from address when MAILGUN_FROM is missing', async () => {
      delete process.env.MAILGUN_FROM;

      const emailOptions = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      };

      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_default_from' });

      await (emailService as any).sendEmail(emailOptions);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', {
        from: 'noreply@test.example.com',
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      });
    });

    it('should include reply-to when provided', async () => {
      const emailOptions = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
        replyTo: 'reply@example.com',
      };

      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_456' });

      await (emailService as any).sendEmail(emailOptions);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', {
        from: 'noreply@test.example.com',
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
        'h:Reply-To': 'reply@example.com',
      });
    });

    it('should skip sending when Mailgun not configured', async () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      const emailOptions = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      };

      await expect((emailService as any).sendEmail(emailOptions))
        .resolves.not.toThrow();
      expect(mockMailgunInstance.messages.create).not.toHaveBeenCalled();
    });

    it('should handle Mailgun API errors', async () => {
      const emailOptions = {
        to: 'recipient@example.com',
        subject: 'Test Subject',
        html: '<p>Test HTML</p>',
        text: 'Test text',
      };

      const apiError = new Error('Mailgun API error');
      mockMailgunInstance.messages.create.mockRejectedValue(apiError);

      await expect((emailService as any).sendEmail(emailOptions))
        .rejects.toThrow('Mailgun API error');
      
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_email"'));
    });
  });

  describe('sendPasswordResetEmail', () => {
    beforeEach(() => {
      emailService = new EmailService();
      mockTokenService.generatePasswordResetToken.mockReturnValue('reset-token-123');
      mockTokenService.encodeUserId.mockReturnValue('encoded-user-id');
      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_reset' });
    });

    it('should send password reset email successfully', async () => {
      await emailService.sendPasswordResetEmail(mockUser);

      expect(mockTokenService.generatePasswordResetToken).toHaveBeenCalledWith(mockUser);
      expect(mockTokenService.encodeUserId).toHaveBeenCalledWith('user123');
      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', 
        expect.objectContaining({
          to: 'test@example.com',
          subject: 'AdPulse password reset request',
          html: expect.stringContaining('https://app.example.com/auth/reset-password/encoded-user-id/reset-token-123'),
          text: expect.stringContaining('https://app.example.com/auth/reset-password/encoded-user-id/reset-token-123'),
        })
      );
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_password_reset_email_sent_to"'));
    });

    it('should fall back to BACKEND_URL when FRONTEND_URL is missing', async () => {
      delete process.env.FRONTEND_URL;
      process.env.BACKEND_URL = 'https://backend.example.com/';

      await emailService.sendPasswordResetEmail(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          html: expect.stringContaining(
            'https://backend.example.com/auth/reset-password/encoded-user-id/reset-token-123',
          ),
          text: expect.stringContaining(
            'https://backend.example.com/auth/reset-password/encoded-user-id/reset-token-123',
          ),
        })
      );
    });

    it('should fall back to API_BASE_URL when FRONTEND_URL and BACKEND_URL are missing', async () => {
      delete process.env.FRONTEND_URL;
      delete process.env.BACKEND_URL;
      process.env.API_BASE_URL = 'https://api-base.example.com/';

      await emailService.sendPasswordResetEmail(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          html: expect.stringContaining(
            'https://api-base.example.com/auth/reset-password/encoded-user-id/reset-token-123',
          ),
          text: expect.stringContaining(
            'https://api-base.example.com/auth/reset-password/encoded-user-id/reset-token-123',
          ),
        })
      );
    });

    it('should throw when no base URL is configured', async () => {
      delete process.env.FRONTEND_URL;
      delete process.env.BACKEND_URL;
      delete process.env.API_BASE_URL;

      await expect(emailService.sendPasswordResetEmail(mockUser))
        .rejects.toThrow('Password reset base URL not configured');
    });

    it('should throw error when user has no email', async () => {
      const userWithoutEmail = { ...mockUser, email: null };

      await expect(emailService.sendPasswordResetEmail(userWithoutEmail))
        .rejects.toThrow('User has no email address');

      expect(mockTokenService.generatePasswordResetToken).not.toHaveBeenCalled();
    });

    it('should reject when email delivery is not configured', async () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      await expect(emailService.sendPasswordResetEmail(mockUser))
        .rejects.toThrow('Email delivery is not configured');

      expect(mockTokenService.generatePasswordResetToken).not.toHaveBeenCalled();
    });

    it('should handle email sending errors', async () => {
      mockMailgunInstance.messages.create.mockRejectedValue(new Error('Send failed'));

      await expect(emailService.sendPasswordResetEmail(mockUser))
        .rejects.toThrow('Send failed');

      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_password_reset_email"'));
    });
  });

  describe('sendWelcomeEmail', () => {
    beforeEach(() => {
      emailService = new EmailService();
      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_welcome' });
    });

    it('should send welcome email successfully', async () => {
      await emailService.sendWelcomeEmail(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          to: 'test@example.com',
          subject: 'Welcome to AdPulse!',
          html: expect.stringContaining('Welcome to AdPulse!'),
          text: expect.stringContaining('Welcome to AdPulse!'),
        })
      );
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_welcome_email_sent_to"'));
    });

    it('should skip sending when user has no email', async () => {
      const userWithoutEmail = { ...mockUser, email: null };

      await emailService.sendWelcomeEmail(userWithoutEmail);

      expect(mockMailgunInstance.messages.create).not.toHaveBeenCalled();
    });

    it('should not throw error when email sending fails', async () => {
      mockMailgunInstance.messages.create.mockRejectedValue(new Error('Send failed'));

      await expect(emailService.sendWelcomeEmail(mockUser)).resolves.not.toThrow();

      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_welcome_email"'));
    });
  });

  describe('sendEmailSignupVerification', () => {
    beforeEach(() => {
      emailService = new EmailService();
      mockRandomUUID.mockReturnValue('verification-token-uuid');
      mockPrisma.emailVerification.create.mockResolvedValue({} as any);
      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_verify' });
    });

    it('should send verification email successfully', async () => {
      await emailService.sendEmailSignupVerification(mockUser);

      expect(mockRandomUUID).toHaveBeenCalled();
      expect(mockPrisma.emailVerification.create).toHaveBeenCalledWith({
        data: {
          userId: 'user123',
          email: 'test@example.com',
          token: 'verification-token-uuid',
          expiresAt: expect.any(Date),
        },
      });
      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          to: 'test@example.com',
          subject: 'Verify your AdPulse email address',
          html: expect.stringContaining('https://api.example.com/api/auth/verify-email?token=verification-token-uuid'),
          text: expect.stringContaining('https://api.example.com/api/auth/verify-email?token=verification-token-uuid'),
        })
      );
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_verification_email_sent_to"'));
    });

    it('should fall back to FRONTEND_URL when BACKEND_URL is missing', async () => {
      delete process.env.BACKEND_URL;

      await emailService.sendEmailSignupVerification(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          html: expect.stringContaining('https://app.example.com/api/auth/verify-email?token=verification-token-uuid'),
          text: expect.stringContaining('https://app.example.com/api/auth/verify-email?token=verification-token-uuid'),
        })
      );
    });

    it('should use API_BASE_URL when BACKEND_URL and FRONTEND_URL are missing', async () => {
      delete process.env.BACKEND_URL;
      delete process.env.FRONTEND_URL;
      process.env.API_BASE_URL = 'https://api-base.example.com/';

      await emailService.sendEmailSignupVerification(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          html: expect.stringContaining('https://api-base.example.com/api/auth/verify-email?token=verification-token-uuid'),
          text: expect.stringContaining('https://api-base.example.com/api/auth/verify-email?token=verification-token-uuid'),
        })
      );
    });

    it('should allow empty base URL when no base URL is configured', async () => {
      delete process.env.BACKEND_URL;
      delete process.env.FRONTEND_URL;
      delete process.env.API_BASE_URL;

      await emailService.sendEmailSignupVerification(mockUser);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          html: expect.stringContaining('/api/auth/verify-email?token=verification-token-uuid'),
          text: expect.stringContaining('/api/auth/verify-email?token=verification-token-uuid'),
        })
      );
    });

    it('should throw error when user has no email', async () => {
      const userWithoutEmail = { ...mockUser, email: null };

      await expect(emailService.sendEmailSignupVerification(userWithoutEmail))
        .rejects.toThrow('User has no email address');

      expect(mockPrisma.emailVerification.create).not.toHaveBeenCalled();
    });

    it('should reject when email delivery is not configured', async () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      await expect(emailService.sendEmailSignupVerification(mockUser))
        .rejects.toThrow('Email delivery is not configured');

      expect(mockPrisma.emailVerification.create).not.toHaveBeenCalled();
    });

    it('should handle database errors', async () => {
      mockPrisma.emailVerification.create.mockRejectedValue(new Error('Database error'));

      await expect(emailService.sendEmailSignupVerification(mockUser))
        .rejects.toThrow('Database error');

      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_verification_email"'));
    });
  });

  describe('sendEmailChangeVerification', () => {
    beforeEach(() => {
      emailService = new EmailService();
      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_change' });
    });

    it('should send email change verification successfully', async () => {
      await emailService.sendEmailChangeVerification(mockUser, 'newemail@example.com', 'change-token');

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com',
        expect.objectContaining({
          to: 'newemail@example.com',
          subject: 'Verify your new AdPulse email address',
          html: expect.stringContaining('https://api.example.com/api/settings/email/verify-update?token=change-token'),
          text: expect.stringContaining('https://api.example.com/api/settings/email/verify-update?token=change-token'),
        })
      );
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_email_verification_sent_to"'));
    });

    it('should handle email sending errors', async () => {
      mockMailgunInstance.messages.create.mockRejectedValue(new Error('Send failed'));

      await expect(emailService.sendEmailChangeVerification(mockUser, 'newemail@example.com', 'token'))
        .rejects.toThrow('Send failed');

      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_email_verification"'));
    });

    it('should reject when email delivery is not configured', async () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      await expect(emailService.sendEmailChangeVerification(mockUser, 'newemail@example.com', 'token'))
        .rejects.toThrow('Email delivery is not configured');

      expect(mockMailgunInstance.messages.create).not.toHaveBeenCalled();
    });
  });

  describe('sendBulkEmail', () => {
    beforeEach(() => {
      emailService = new EmailService();
      mockMailgunInstance.messages.create.mockResolvedValue({ id: 'msg_bulk' });
    });

    it('should send bulk email successfully', async () => {
      const recipients = ['user1@example.com', 'user2@example.com', 'user3@example.com'];
      const options = {
        recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
      };

      const result = await emailService.sendBulkEmail(options);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', {
        from: 'noreply@test.example.com',
        to: recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
      });
      expect(result).toEqual({ success: 3, failed: 0 });
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_bulk_email_batch_sent_to_recipients"'));
    });

    it('should use default from address when MAILGUN_FROM is missing', async () => {
      delete process.env.MAILGUN_FROM;

      const recipients = ['user1@example.com'];
      const options = {
        recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
      };

      const result = await emailService.sendBulkEmail(options);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledWith('test.example.com', {
        from: 'noreply@test.example.com',
        to: recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
      });
      expect(result).toEqual({ success: 1, failed: 0 });
    });

    it('should handle bulk email in batches', async () => {
      const recipients = Array.from({ length: 2500 }, (_, i) => `user${i}@example.com`);
      const options = {
        recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
        batchSize: 1000,
      };

      const result = await emailService.sendBulkEmail(options);

      expect(mockMailgunInstance.messages.create).toHaveBeenCalledTimes(3); // 3 batches
      expect(result).toEqual({ success: 2500, failed: 0 });
    });

    it('should handle batch failures', async () => {
      const recipients = ['user1@example.com', 'user2@example.com'];
      const options = {
        recipients,
        subject: 'Bulk Test',
        html: '<p>Bulk HTML</p>',
        text: 'Bulk text',
      };

      mockMailgunInstance.messages.create.mockRejectedValue(new Error('Batch failed'));

      const result = await emailService.sendBulkEmail(options);

      expect(result).toEqual({ success: 0, failed: 2 });
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"email_service_error_sending_bulk_email_batch"'));
    });

    it('should throw error when Mailgun not configured', async () => {
      delete process.env.MAILGUN_API_KEY;
      emailService = new EmailService();

      const options = {
        recipients: ['user@example.com'],
        subject: 'Test',
        html: '<p>Test</p>',
        text: 'Test',
      };

      await expect(emailService.sendBulkEmail(options))
        .rejects.toThrow('Mailgun not configured');
    });
  });
});
