import { lifecycleWorker } from '../../modules/adPulse/scheduling/lifecycleWorker';
import { deleteUserAccount } from '../../modules/adPulse/workspaceDeletion/workspaceDeletion';
import { jest } from '@jest/globals';
import { Request, Response } from 'express';
import {
  getSettingsProfile,
  updateUserProfile,
  requestEmailUpdate,
  verifyEmailUpdate,
  verifyEmailUpdateFromLink,
  previewReportEmailDeliveryDisableFromLink,
  disableReportEmailDeliveryFromLink,
  connectSocialAccount,
  disconnectSocialAccount,
  deleteAccount,
} from '../../controllers/settingsController';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../middleware/errorHandler';

// Mock external services and dependencies
jest.mock('../../lib/database', () => ({
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([{ id: 'workspace-1' }]),
  user: {
    update: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  emailVerification: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  reportConfig: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  supportRequest: {
    create: jest.fn(),
  },
  fAQ: {
    findMany: jest.fn(),
  },
  workspace: {
    findFirst: jest.fn(),
  },
  workspaceMember: {
    deleteMany: jest.fn(),
  },
  workspaceInvitation: {
    updateMany: jest.fn(),
  },
}));

jest.mock('../../modules/adPulse/workspaceDeletion/workspaceDeletion', () => ({
  deleteUserAccount: jest.fn().mockResolvedValue([{ provider: 'google', outcome: 'revoked' }]),
}));
jest.mock('../../modules/adPulse/scheduling/lifecycleWorker', () => ({ lifecycleWorker: { poll: jest.fn() } }));
jest.mock('../../services/emailService');
jest.mock('../../services/tokenService');
jest.mock('../../services/googleAuthService');
jest.mock('../../services/appleAuthService');
jest.mock('../../services/facebookAuthService');
jest.mock('crypto', () => {
  const actualCrypto = jest.requireActual<typeof import('crypto')>('crypto');
  return {
    ...actualCrypto,
    randomUUID: jest.fn(),
  };
});
jest.mock('bcryptjs');

import prisma from '../../lib/database';
import { EmailService } from '../../services/emailService';
import { TokenService } from '../../services/tokenService';
import { GoogleAuthService } from '../../services/googleAuthService';
import { AppleAuthService } from '../../services/appleAuthService';
import { FacebookAuthService } from '../../services/facebookAuthService';
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';

const mockPrisma = prisma as jest.Mocked<typeof prisma>;
const mockEmailService = EmailService as jest.MockedClass<typeof EmailService>;
const mockTokenService = TokenService as jest.Mocked<typeof TokenService>;
const mockGoogleAuthService = GoogleAuthService as jest.MockedClass<typeof GoogleAuthService>;
const mockAppleAuthService = AppleAuthService as jest.MockedClass<typeof AppleAuthService>;
const mockFacebookAuthService = FacebookAuthService as jest.MockedClass<typeof FacebookAuthService>;
const mockRandomUUID = randomUUID as jest.MockedFunction<typeof randomUUID>;
const mockBcrypt = bcrypt as jest.Mocked<typeof bcrypt>;

describe('Settings Controller', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;

  const mockUser = {
    id: 'user123',
    email: 'test@example.com',
    phoneNumber: '+1234567890',
    name: 'Test User',
    bio: 'Test bio',
    birthdate: new Date('1990-01-01'),
    profilePhotoUrl: 'https://example.com/photo.jpg',
    googleId: 'google123',
    appleId: null,
    facebookId: null,
    passwordHash: 'hashedPassword',
    isActive: true,
    isDeleted: false,
    deletedAt: null,
  };

  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockReq = {
      user: mockUser,
      body: {},
      params: {},
      query: {},
      accepts: jest.fn().mockReturnValue('json'),
    };
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      send: jest.fn(),
    };

    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockPrisma));
    mockPrisma.workspace.findFirst.mockResolvedValue(null as any);
    mockPrisma.workspaceMember.deleteMany.mockResolvedValue({ count: 0 } as any);
    mockPrisma.workspaceInvitation.updateMany.mockResolvedValue({ count: 0 } as any);
  });

  describe('getSettingsProfile', () => {
    it('returns profile reads without workspace owner lookups', async () => {
      mockReq.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'user123',
        role: 'OWNER',
        canWrite: true,
      };
      mockPrisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        emailVerified: true,
        emailVerifiedAt: new Date('2026-04-11T08:00:00.000Z'),
        preferredCurrency: 'USD',
        isStaff: false,
        attributions: [],
      } as any);

      await getSettingsProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledTimes(1);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        id: 'user123',
        preferredCurrency: 'USD',
      }));
    });

    it('returns account settings without workspace-scoped report config fields', async () => {
      mockReq.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'user123',
        role: 'OWNER',
        canWrite: true,
      };
      mockPrisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        emailVerified: true,
        emailVerifiedAt: new Date('2026-04-11T08:00:00.000Z'),
        preferredCurrency: 'USD',
        isStaff: false,
        attributions: [],
      } as any);

      await getSettingsProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user123' },
      });
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        id: 'user123',
        email: 'test@example.com',
        preferredCurrency: 'USD',
        isStaff: false,
      }));
      expect((mockRes.json as jest.Mock).mock.calls[0][0]).not.toHaveProperty('reportTimezone');
    });

    it('returns the real user preferred currency for selected workspace settings', async () => {
      mockReq.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'user123',
        role: 'OWNER',
        canWrite: true,
      };
      mockPrisma.user.findUnique.mockResolvedValue({
          ...mockUser,
          emailVerified: true,
          emailVerifiedAt: new Date('2026-04-11T08:00:00.000Z'),
          preferredCurrency: 'GBP',
          isStaff: false,
          attributions: [],
        } as any);

      await getSettingsProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledTimes(1);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        id: 'user123',
        preferredCurrency: 'GBP',
      }));
    });
  });

  describe('updateUserProfile', () => {
    it('should update user profile successfully', async () => {
      const updateData = {
        name: 'Updated Name',
        bio: 'Updated bio',
        birthdate: '1995-05-15',
      };

      const updatedUser = {
        ...mockUser,
        name: 'Updated Name',
        bio: 'Updated bio',
        birthdate: new Date('1995-05-15'),
      };

      mockReq.body = updateData;
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: {
          name: 'Updated Name',
          bio: 'Updated bio',
          birthdate: new Date('1995-05-15'),
        },
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        id: 'user123',
        email: 'test@example.com',
        phoneNumber: '+1234567890',
        name: 'Updated Name',
        bio: 'Updated bio',
        birthdate: new Date('1995-05-15'),
        profilePhotoUrl: 'https://example.com/photo.jpg',
        googleId: 'connected',
        appleId: null,
        facebookId: null,
      });
    });

    it('should update only provided fields', async () => {
      const updateData = { name: 'New Name' };

      const updatedUser = { ...mockUser, name: 'New Name' };

      mockReq.body = updateData;
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { name: 'New Name' },
      });
    });

    it('should handle empty bio', async () => {
      const updateData = { bio: '' };

      const updatedUser = { ...mockUser, bio: '' };

      mockReq.body = updateData;
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { bio: '' },
      });
    });

    it('updates real user preferred currency with account profile fields', async () => {
      mockReq.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'user123',
        role: 'OWNER',
        canWrite: true,
      };
      mockReq.body = { name: 'Updated Name', preferredCurrency: 'GBP' };
      mockPrisma.user.update.mockResolvedValue({ ...mockUser, name: 'Updated Name', preferredCurrency: 'GBP' } as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { name: 'Updated Name', preferredCurrency: 'GBP' },
      });
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Updated Name',
        preferredCurrency: 'GBP',
      }));
    });

    it('rejects workspace preferred currency changes from read-only guests', async () => {
      mockReq.workspace = {
        id: 'workspace-1',
        name: 'Workspace',
        ownerUserId: 'owner-1',
        role: 'GUEST',
        canWrite: false,
      };
      mockReq.body = { preferredCurrency: 'GBP' };

      await expect(updateUserProfile(mockReq as Request, mockRes as Response)).rejects.toThrow(ForbiddenError);

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('allows preferred currency changes without an active workspace', async () => {
      mockReq.body = { preferredCurrency: 'GBP' };
      mockPrisma.user.update.mockResolvedValue({ ...mockUser, preferredCurrency: 'GBP' } as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { preferredCurrency: 'GBP' },
      });
    });

    it('should handle null bio', async () => {
      const updateData = { bio: null };

      const updatedUser = { ...mockUser, bio: null };

      mockReq.body = updateData;
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { bio: null },
      });
    });

    it('should return connected status for all social accounts', async () => {
      const updateData = { name: 'Updated Name' };
      const updatedUser = {
        ...mockUser,
        name: 'Updated Name',
        appleId: 'apple123',
        facebookId: 'facebook123',
      };

      mockReq.body = updateData;
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockRes.json).toHaveBeenCalledWith({
        id: 'user123',
        email: 'test@example.com',
        phoneNumber: '+1234567890',
        name: 'Updated Name',
        bio: 'Test bio',
        birthdate: new Date('1990-01-01'),
        profilePhotoUrl: 'https://example.com/photo.jpg',
        googleId: 'connected',
        appleId: 'connected',
        facebookId: 'connected',
      });
    });

    it('should return null for disconnected social accounts', async () => {
      const updatedUser = {
        ...mockUser,
        googleId: null,
        appleId: null,
        facebookId: null,
      };

      mockReq.body = { name: 'Updated Name' };
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);

      await updateUserProfile(mockReq as Request, mockRes as Response);

      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          googleId: null,
          appleId: null,
          facebookId: null,
        })
      );
    });
  });

  describe('requestEmailUpdate', () => {
    let mockEmailServiceInstance: any;

    beforeEach(() => {
      mockEmailServiceInstance = {
        ensureConfigured: jest.fn(),
        sendEmailChangeVerification: jest.fn(),
      };
      mockEmailService.mockImplementation(() => mockEmailServiceInstance);
      mockRandomUUID.mockReturnValue('verification-token-123');
    });

    it('should request email update successfully', async () => {
      const newEmail = 'newemail@example.com';
      mockReq.body = { newEmail };

      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.emailVerification.create.mockResolvedValue({} as any);

      await requestEmailUpdate(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findFirst).toHaveBeenCalledWith({
        where: { email: { equals: newEmail, mode: 'insensitive' } },
        select: { id: true },
      });
      expect(mockPrisma.emailVerification.create).toHaveBeenCalledWith({
        data: {
          userId: 'user123',
          email: newEmail,
          token: 'verification-token-123',
          expiresAt: expect.any(Date),
        },
      });
      expect(mockEmailServiceInstance.sendEmailChangeVerification).toHaveBeenCalledWith(
        mockUser,
        newEmail,
        'verification-token-123'
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'Verification email sent',
        expiresAt: expect.any(String),
      });
    });

    it('should throw error when email already in use', async () => {
      const newEmail = 'existing@example.com';
      mockReq.body = { newEmail };

      mockPrisma.user.findFirst.mockResolvedValue({ id: 'other-user' } as any);

      await expect(requestEmailUpdate(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(requestEmailUpdate(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Email already in use');

      expect(mockPrisma.emailVerification.create).not.toHaveBeenCalled();
    });

    it('should fail before creating a verification token when email delivery is not configured', async () => {
      mockReq.body = { newEmail: 'newemail@example.com' };
      mockPrisma.user.findUnique.mockResolvedValue(null);

      const configurationError = Object.assign(new Error('Email delivery is not configured'), { statusCode: 503 });
      mockEmailServiceInstance.ensureConfigured.mockImplementation(() => {
        throw configurationError;
      });

      await expect(requestEmailUpdate(mockReq as Request, mockRes as Response)).rejects.toThrow('Email delivery is not configured');

      expect(mockPrisma.emailVerification.create).not.toHaveBeenCalled();
      expect(mockEmailServiceInstance.sendEmailChangeVerification).not.toHaveBeenCalled();
    });
  });

  describe('verifyEmailUpdate', () => {
    it('should verify email update successfully', async () => {
      const token = 'valid-token';
      const verification = {
        id: 'verification123',
        userId: 'user123',
        email: 'newemail@example.com',
        token,
        isUsed: false,
        expiresAt: new Date(Date.now() + 60000),
      };

      const updatedUser = {
        ...mockUser,
        email: 'newemail@example.com',
      };

      mockReq.body = { token };
      mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
      mockPrisma.user.update.mockResolvedValue(updatedUser as any);
      mockPrisma.emailVerification.update.mockResolvedValue({} as any);

      await verifyEmailUpdate(mockReq as Request, mockRes as Response);

      expect(mockPrisma.emailVerification.findFirst).toHaveBeenCalledWith({
        where: {
          token,
          userId: 'user123',
          isUsed: false,
          expiresAt: { gt: expect.any(Date) },
        },
      });
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: {
          email: 'newemail@example.com',
          emailVerified: true,
          emailVerifiedAt: expect.any(Date),
        },
      });
      expect(mockPrisma.emailVerification.update).toHaveBeenCalledWith({
        where: { id: 'verification123' },
        data: { isUsed: true },
      });
    });

    it('should throw error for invalid token', async () => {
      const token = 'invalid-token';
      mockReq.body = { token };

      mockPrisma.emailVerification.findFirst.mockResolvedValue(null);

      await expect(verifyEmailUpdate(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(verifyEmailUpdate(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid or expired verification token');
    });
  });

  describe('verifyEmailUpdateFromLink', () => {
    it('should throw error when token is missing', async () => {
      mockReq.query = {};

      await expect(verifyEmailUpdateFromLink(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid verification token');
    });

    it('should throw error when verification is not found', async () => {
      mockReq.query = { token: 'invalid-token' };
      mockPrisma.emailVerification.findFirst.mockResolvedValue(null);

      await expect(verifyEmailUpdateFromLink(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid or expired verification token');
    });

    it('should return HTML response when accessed from a browser', async () => {
      const originalFrontendUrl = process.env.FRONTEND_URL;
      process.env.FRONTEND_URL = 'https://app.example.com';

      const verification = {
        id: 'verification123',
        userId: 'user123',
        email: 'newemail@example.com',
        token: 'valid-token',
        isUsed: false,
        expiresAt: new Date(Date.now() + 60000),
      };

      mockReq.query = { token: 'valid-token' };
      mockReq.accepts = jest.fn().mockReturnValue('html');
      mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        email: 'newemail@example.com',
      } as any);
      mockPrisma.emailVerification.update.mockResolvedValue({} as any);

      try {
        await verifyEmailUpdateFromLink(mockReq as Request, mockRes as Response);

        expect(mockRes.send).toHaveBeenCalledWith(
          expect.stringContaining('https://app.example.com')
        );
      } finally {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
    });

    it('should return HTML response with default link when frontend URL is not set', async () => {
      const originalFrontendUrl = process.env.FRONTEND_URL;
      process.env.FRONTEND_URL = '';

      const verification = {
        id: 'verification123',
        userId: 'user123',
        email: 'newemail@example.com',
        token: 'valid-token',
        isUsed: false,
        expiresAt: new Date(Date.now() + 60000),
      };

      mockReq.query = { token: 'valid-token' };
      mockReq.accepts = jest.fn().mockReturnValue('html');
      mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        email: 'newemail@example.com',
      } as any);
      mockPrisma.emailVerification.update.mockResolvedValue({} as any);

      try {
        await verifyEmailUpdateFromLink(mockReq as Request, mockRes as Response);

        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('href=\"/\"'));
      } finally {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
    });

    it('should return JSON response when accessed from Dart client', async () => {
      const verification = {
        id: 'verification123',
        userId: 'user123',
        email: 'newemail@example.com',
        token: 'valid-token',
        isUsed: false,
        expiresAt: new Date(Date.now() + 60000),
      };

      mockReq.query = { token: 'valid-token' };
      mockReq.accepts = jest.fn().mockReturnValue('json');
      mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        email: 'newemail@example.com',
      } as any);
      mockPrisma.emailVerification.update.mockResolvedValue({} as any);

      await verifyEmailUpdateFromLink(mockReq as Request, mockRes as Response);

      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        message: 'Email updated successfully',
        email: 'newemail@example.com',
      });
    });
  });

  describe('report email delivery disable flow', () => {
    it('previews the disable action without mutating state on GET', async () => {
      mockReq.query = { token: 'report-token' };
      mockReq.accepts = jest.fn().mockReturnValue('json');
      mockTokenService.verifyEmailPreferenceToken.mockReturnValue({
        userId: 'user123',
        workspaceId: 'workspace-1',
        email: 'test@example.com',
        preference: 'report_delivery_email',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user123', email: 'test@example.com' } as any);
      mockPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user123' } as any);
      mockPrisma.reportConfig.findFirst.mockResolvedValue({
        deliveryChannels: ['EMAIL', 'TELEGRAM'],
        isEnabled: true,
      } as any);

      await previewReportEmailDeliveryDisableFromLink(mockReq as Request, mockRes as Response);

      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.workspace.findFirst).toHaveBeenCalledWith({
        where: { id: 'workspace-1', ownerUserId: 'user123' },
        select: { id: true },
      });
      expect(mockPrisma.reportConfig.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { userId: 'user123', workspaceId: 'workspace-1' },
      }));
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        requiresConfirmation: true,
        deliveryChannels: ['telegram'],
        isEnabled: true,
      });
    });

    it('disables only email report delivery and preserves other channels on POST', async () => {
      mockReq.body = { token: 'report-token' };
      mockReq.accepts = jest.fn().mockReturnValue('json');
      mockTokenService.verifyEmailPreferenceToken.mockReturnValue({
        userId: 'user123',
        workspaceId: 'workspace-1',
        email: 'test@example.com',
        preference: 'report_delivery_email',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user123', email: 'test@example.com' } as any);
      mockPrisma.reportConfig.findFirst.mockResolvedValue({
        deliveryChannels: ['EMAIL', 'TELEGRAM'],
        isEnabled: true,
      } as any);
      mockPrisma.reportConfig.findUnique.mockResolvedValue({
        deliveryChannels: ['EMAIL', 'TELEGRAM'],
        isEnabled: true,
      } as any);
      mockPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-1', ownerUserId: 'user123' } as any);
      mockPrisma.reportConfig.upsert.mockResolvedValue({} as any);

      await disableReportEmailDeliveryFromLink(mockReq as Request, mockRes as Response);

      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith({
        where: { workspaceId: 'workspace-1' },
        update: {
          deliveryChannels: ['TELEGRAM'],
          isEnabled: true,
        },
        create: expect.objectContaining({
          userId: 'user123',
          workspaceId: 'workspace-1',
          deliveryChannels: [],
          isEnabled: false,
        }),
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        deliveryChannels: ['telegram'],
        isEnabled: true,
      });
    });

    it('accepts owner email tokens for report configs', async () => {
      mockReq.body = { token: 'report-token' };
      mockReq.accepts = jest.fn().mockReturnValue('json');
      mockTokenService.verifyEmailPreferenceToken.mockReturnValue({
        userId: 'owner-1',
        workspaceId: 'workspace-owner-1',
        email: 'owner@example.com',
        preference: 'report_delivery_email',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-1', email: 'owner@example.com' } as any);
      mockPrisma.reportConfig.findFirst.mockResolvedValue({
        deliveryChannels: ['EMAIL'],
        isEnabled: true,
      } as any);
      mockPrisma.reportConfig.findUnique.mockResolvedValue({
        deliveryChannels: ['EMAIL'],
        isEnabled: true,
      } as any);
      mockPrisma.workspace.findFirst.mockResolvedValue({ id: 'workspace-owner-1', ownerUserId: 'owner-1' } as any);
      mockPrisma.reportConfig.upsert.mockResolvedValue({} as any);

      await disableReportEmailDeliveryFromLink(mockReq as Request, mockRes as Response);

      expect(mockPrisma.reportConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { workspaceId: 'workspace-owner-1' },
        update: {
          deliveryChannels: [],
          isEnabled: false,
        },
      }));
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        deliveryChannels: [],
        isEnabled: false,
      });
    });

    it('rejects report email tokens when the workspace no longer belongs to the user', async () => {
      mockReq.body = { token: 'report-token' };
      mockReq.accepts = jest.fn().mockReturnValue('json');
      mockTokenService.verifyEmailPreferenceToken.mockReturnValue({
        userId: 'user123',
        workspaceId: 'workspace-2',
        email: 'test@example.com',
        preference: 'report_delivery_email',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user123', email: 'test@example.com' } as any);
      mockPrisma.workspace.findFirst.mockResolvedValue(null as any);

      await expect(disableReportEmailDeliveryFromLink(mockReq as Request, mockRes as Response)).rejects.toThrow(BadRequestError);
      expect(mockPrisma.reportConfig.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });

    it('renders an HTML error page for invalid GET links opened in the browser', async () => {
      mockReq.query = { token: 'bad-token' };
      mockReq.accepts = jest.fn().mockReturnValue('html');
      mockTokenService.verifyEmailPreferenceToken.mockImplementation(() => {
        throw new Error('invalid');
      });

      await previewReportEmailDeliveryDisableFromLink(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('Report email link expired'));
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });

    it('renders an HTML error page for invalid POST confirmations opened in the browser', async () => {
      mockReq.body = { token: 'bad-token' };
      mockReq.accepts = jest.fn().mockReturnValue('html');
      mockTokenService.verifyEmailPreferenceToken.mockImplementation(() => {
        throw new Error('invalid');
      });

      await disableReportEmailDeliveryFromLink(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('Report email link expired'));
      expect(mockPrisma.reportConfig.upsert).not.toHaveBeenCalled();
    });
  });

  describe('connectSocialAccount', () => {
    it('should connect Google account successfully', async () => {
      const authData = { provider: 'google', authToken: 'google-token' };
      const userData = { googleId: 'google123' };

      mockReq.body = authData;

      const mockGoogleServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(userData),
      };
      mockGoogleAuthService.mockImplementation(() => mockGoogleServiceInstance as any);

      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        googleId: 'google123',
      } as any);

      await connectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockGoogleServiceInstance.validateToken).toHaveBeenCalledWith('google-token');
      expect(mockPrisma.user.findFirst).toHaveBeenCalledWith({
        where: {
          googleId: 'google123',
          NOT: { id: 'user123' },
        },
      });
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { googleId: 'google123' },
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'google account connected successfully',
        user: expect.objectContaining({
          googleId: 'connected',
        }),
      });
    });

    it('should connect Apple account successfully', async () => {
      const authData = { provider: 'apple', authToken: 'apple-token' };
      const userData = { appleId: 'apple123' };

      mockReq.body = authData;

      const mockAppleServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(userData),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        googleId: null,
        appleId: 'apple123',
      } as any);

      await connectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockAppleServiceInstance.validateToken).toHaveBeenCalledWith('apple-token');
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'apple account connected successfully',
        user: expect.objectContaining({
          googleId: null,
          appleId: 'connected',
        }),
      });
    });

    it('should throw error for invalid Apple token', async () => {
      const authData = { provider: 'apple', authToken: 'invalid-apple-token' };

      mockReq.body = authData;

      const mockAppleServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(null),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid Apple token');
    });

    it('should connect Facebook account successfully', async () => {
      const authData = { provider: 'facebook', authToken: 'facebook-token' };
      const userData = { facebookId: 'facebook123' };

      mockReq.body = authData;

      const mockFacebookServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(userData),
      };
      mockFacebookAuthService.mockImplementation(() => mockFacebookServiceInstance as any);

      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.user.update.mockResolvedValue({
        ...mockUser,
        facebookId: 'facebook123',
      } as any);

      await connectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockFacebookServiceInstance.validateToken).toHaveBeenCalledWith('facebook-token');
    });

    it('should throw error for invalid Facebook token', async () => {
      const authData = { provider: 'facebook', authToken: 'invalid-facebook-token' };

      mockReq.body = authData;

      const mockFacebookServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(null),
      };
      mockFacebookAuthService.mockImplementation(() => mockFacebookServiceInstance as any);

      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid Facebook token');
    });

    it('should throw error for invalid provider', async () => {
      const authData = { provider: 'invalid', authToken: 'token' };
      mockReq.body = authData;

      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid provider');
    });

    it('should throw error for invalid token', async () => {
      const authData = { provider: 'google', authToken: 'invalid-token' };
      mockReq.body = authData;

      const mockGoogleServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(null),
      };
      mockGoogleAuthService.mockImplementation(() => mockGoogleServiceInstance as any);

      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid Google token');
    });

    it('should throw error when social account already connected', async () => {
      const authData = { provider: 'google', authToken: 'google-token' };
      const userData = { googleId: 'google123' };

      mockReq.body = authData;

      const mockGoogleServiceInstance = {
        validateToken: jest.fn().mockResolvedValue(userData),
      };
      mockGoogleAuthService.mockImplementation(() => mockGoogleServiceInstance as any);

      mockPrisma.user.findFirst.mockResolvedValue({ id: 'other-user' } as any);

      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(connectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('This social account is already connected to another user');
    });
  });

  describe('disconnectSocialAccount', () => {
    it('should disconnect Google account successfully', async () => {
      const userWithMultipleAuth = {
        ...mockUser,
        googleId: 'google123',
        passwordHash: 'hashedPassword',
      };

      mockReq.params = { provider: 'google' };
      mockReq.user = userWithMultipleAuth;

      mockPrisma.user.findUnique.mockResolvedValue(userWithMultipleAuth as any);
      mockPrisma.user.update.mockResolvedValue({
        ...userWithMultipleAuth,
        googleId: null,
      } as any);

      await disconnectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { googleId: null },
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'google account disconnected successfully',
        user: expect.objectContaining({
          googleId: null,
        }),
      });
    });

    it('should disconnect Apple account successfully', async () => {
      const userWithApple = {
        ...mockUser,
        appleId: 'apple123',
        passwordHash: 'hashedPassword',
      };

      mockReq.params = { provider: 'apple' };
      mockReq.user = userWithApple;

      mockPrisma.user.findUnique.mockResolvedValue(userWithApple as any);
      mockPrisma.user.update.mockResolvedValue({
        ...userWithApple,
        appleId: null,
      } as any);

      await disconnectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { appleId: null },
      });
    });

    it('should disconnect Facebook account successfully', async () => {
      const userWithFacebook = {
        ...mockUser,
        facebookId: 'facebook123',
        passwordHash: 'hashedPassword',
      };

      mockReq.params = { provider: 'facebook' };
      mockReq.user = userWithFacebook;

      mockPrisma.user.findUnique.mockResolvedValue(userWithFacebook as any);
      mockPrisma.user.update.mockResolvedValue({
        ...userWithFacebook,
        facebookId: null,
      } as any);

      await disconnectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user123' },
        data: { facebookId: null },
      });
    });

    it('should include connected status for remaining providers', async () => {
      const userWithMultipleAuth = {
        ...mockUser,
        googleId: 'google123',
        appleId: 'apple123',
        facebookId: 'facebook123',
        passwordHash: 'hashedPassword',
      };

      mockReq.params = { provider: 'google' };
      mockReq.user = userWithMultipleAuth;

      mockPrisma.user.findUnique.mockResolvedValue(userWithMultipleAuth as any);
      mockPrisma.user.update.mockResolvedValue({
        ...userWithMultipleAuth,
        googleId: null,
      } as any);

      await disconnectSocialAccount(mockReq as Request, mockRes as Response);

      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'google account disconnected successfully',
        user: expect.objectContaining({
          appleId: 'connected',
          facebookId: 'connected',
        }),
      });
    });

    it('should throw error when user not found', async () => {
      mockReq.params = { provider: 'google' };
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(NotFoundError);
      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('User not found');
    });

    it('should throw error when disconnecting only auth method', async () => {
      const userWithOnlyGoogle = {
        ...mockUser,
        googleId: 'google123',
        passwordHash: null,
        phoneNumber: null,
        appleId: null,
        facebookId: null,
      };

      mockReq.params = { provider: 'google' };
      mockReq.user = userWithOnlyGoogle;

      mockPrisma.user.findUnique.mockResolvedValue(userWithOnlyGoogle as any);

      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Cannot disconnect the only authentication method');
    });

    it('should throw error for invalid provider', async () => {
      mockReq.params = { provider: 'invalid' };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(disconnectSocialAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid provider');
    });
  });

  describe('deleteAccount', () => {
    beforeEach(() => {
      mockBcrypt.compare.mockResolvedValue(true);
    });

    it('should delete account with password verification', async () => {
      const password = 'userPassword';
      mockReq.body = { password };

      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);
      mockPrisma.user.update.mockResolvedValue({} as any);

      await deleteAccount(mockReq as Request, mockRes as Response);

      expect(mockBcrypt.compare).toHaveBeenCalledWith(password, 'hashedPassword');
      // The deletion itself is covered with a real database in integration/dataLifecycle.test.ts.
      expect(deleteUserAccount).toHaveBeenCalledWith('user123');
      expect(lifecycleWorker.poll).toHaveBeenCalled();
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'Account deleted successfully',
        revocations: [{ provider: 'google', outcome: 'revoked' }],
      });
    });

    it('should delete account without password when user has no password', async () => {
      const userWithoutPassword = {
        ...mockUser,
        passwordHash: null,
      };

      mockReq.user = userWithoutPassword;
      mockPrisma.user.findUnique.mockResolvedValue(userWithoutPassword as any);
      mockPrisma.user.update.mockResolvedValue({} as any);

      await deleteAccount(mockReq as Request, mockRes as Response);

      expect(mockBcrypt.compare).not.toHaveBeenCalled();
      expect(deleteUserAccount).toHaveBeenCalledWith('user123');
    });

    it('should throw error when user not found', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(NotFoundError);
      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('User not found');
    });

    it('should throw error when password required but not provided', async () => {
      mockReq.body = {};
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Password required to delete account');
    });

    it('should throw error when password is invalid', async () => {
      const password = 'wrongPassword';
      mockReq.body = { password };

      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);
      mockBcrypt.compare.mockResolvedValue(false);

      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow(BadRequestError);
      await expect(deleteAccount(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid password');
      expect(deleteUserAccount).not.toHaveBeenCalled();
    });
  });

});
