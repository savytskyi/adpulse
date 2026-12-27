import { handleSocialAuth } from '../../utils/socialAuthHelper';
import { GoogleAuthService } from '../../services/googleAuthService';
import { AppleAuthService } from '../../services/appleAuthService';
import { FacebookAuthService } from '../../services/facebookAuthService';
import { TokenService } from '../../services/tokenService';
import { UnauthorizedError } from '../../middleware/errorHandler';
import { returnUserValues } from '../../controllers/userController';
import { captureObservabilityEvent } from '../../lib/observability';
import prisma from '../../lib/database';
import { Request, Response } from 'express';
import { recordSignupTouch, trackLoginSuccess, trackSignupSuccess } from '../../services/signupTracking';
import { workspaceService } from '../../services/workspaceService';

jest.mock('../../services/googleAuthService');
jest.mock('../../services/appleAuthService');
jest.mock('../../services/facebookAuthService');
jest.mock('../../services/tokenService');
jest.mock('../../controllers/userController');
jest.mock('../../services/signupTracking', () => ({
  recordSignupTouch: jest.fn(),
  trackLoginSuccess: jest.fn(),
  trackSignupSuccess: jest.fn(),
}));
jest.mock('../../services/workspaceService', () => ({
  workspaceService: {
    ensureDefaultWorkspace: jest.fn(),
  },
}));
jest.mock('../../lib/observability', () => ({
  captureObservabilityEvent: jest.fn(),
}));
jest.mock('../../services/refreshTokenSessionService', () => ({
  RefreshTokenSessionService: {
    createSession: jest.fn(),
  },
}));
jest.mock('../../utils/authCookies', () => ({
  isAdminClientRequest: jest.fn(() => false),
  setRefreshTokenCookie: jest.fn(),
}));
jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  },
}));

const MockedGoogleAuthService = GoogleAuthService as jest.MockedClass<typeof GoogleAuthService>;
const MockedAppleAuthService = AppleAuthService as jest.MockedClass<typeof AppleAuthService>;
const MockedFacebookAuthService = FacebookAuthService as jest.MockedClass<typeof FacebookAuthService>;
const MockedTokenService = TokenService as jest.MockedClass<typeof TokenService>;
const mockReturnUserValues = returnUserValues as jest.MockedFunction<typeof returnUserValues>;
const mockCaptureObservabilityEvent = captureObservabilityEvent as jest.MockedFunction<typeof captureObservabilityEvent>;
const mockTrackLoginSuccess = trackLoginSuccess as jest.MockedFunction<typeof trackLoginSuccess>;
const mockTrackSignupSuccess = trackSignupSuccess as jest.MockedFunction<typeof trackSignupSuccess>;
const mockRecordSignupTouch = recordSignupTouch as jest.MockedFunction<typeof recordSignupTouch>;
const mockWorkspaceService = workspaceService as jest.Mocked<typeof workspaceService>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('socialAuthHelper', () => {
  let mockGoogleService: jest.Mocked<GoogleAuthService>;
  let mockAppleService: jest.Mocked<AppleAuthService>;
  let mockFacebookService: jest.Mocked<FacebookAuthService>;
  let mockTokenService: jest.Mocked<TokenService>;

  const mockUser = {
    id: 'user123',
    email: 'test@example.com',
    name: 'Test User',
    googleId: null,
    appleId: null,
    facebookId: null,
    profilePhotoUrl: null,
    emailVerified: true,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    mockGoogleService = {
      validateToken: jest.fn(),
    } as any;

    mockAppleService = {
      validateToken: jest.fn(),
    } as any;

    mockFacebookService = {
      validateToken: jest.fn(),
    } as any;

    mockTokenService = {
      generateTokens: jest.fn(),
    } as any;

    MockedGoogleAuthService.mockImplementation(() => mockGoogleService);
    MockedAppleAuthService.mockImplementation(() => mockAppleService);
    MockedFacebookAuthService.mockImplementation(() => mockFacebookService);
    MockedTokenService.mockImplementation(() => mockTokenService);

    jest.clearAllMocks();
    mockWorkspaceService.ensureDefaultWorkspace.mockResolvedValue({ id: 'workspace-1' } as any);
  });


  describe('handleSocialAuth', () => {
    let mockReq: Partial<Request>;
    let mockRes: Partial<Response>;
    let mockJson: jest.Mock;

    const mockTokens = {
      access: 'access-token',
      refresh: 'refresh-token',
    };

    const mockUserResponse = {
      id: 'user-123',
      email: 'test@example.com',
      name: 'Test User',
    };

    beforeEach(() => {
      mockJson = jest.fn();
      mockReq = {
        body: {},
      };
      mockRes = {
        json: mockJson,
      };

      MockedTokenService.generateTokens = jest.fn().mockReturnValue(mockTokens);
      mockReturnUserValues.mockReturnValue(mockUserResponse);
    });

    describe('Google authentication', () => {
      it('should handle successful Google auth for new user', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Test User',
          profilePhotoUrl: 'https://example.com/photo.jpg',
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, googleId: 'google-123' } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockGoogleService.validateToken).toHaveBeenCalledWith('google-token');
        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: {
            email: 'test@example.com',
            name: 'Test User',
            googleId: 'google-123',
            profilePhotoUrl: 'https://example.com/photo.jpg',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
        expect(mockJson).toHaveBeenCalledWith({
          user: mockUserResponse,
          isNewUser: true,
          access: 'access-token',
        });
        expect(mockRecordSignupTouch).toHaveBeenCalledWith({ userId: 'user123', workspaceId: 'workspace-1' }, {});
        expect(mockTrackSignupSuccess).toHaveBeenCalledWith(expect.objectContaining({
          userId: 'user123',
          workspaceId: 'workspace-1',
          authMethod: 'google',
        }));
        expect(mockTrackLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({
          userId: 'user123',
          workspaceId: 'workspace-1',
          authMethod: 'google',
          isNewUser: true,
        }));
        expect(mockCaptureObservabilityEvent).toHaveBeenCalledWith(expect.objectContaining({
          distinctId: 'user123',
          event: 'user_registered',
        }));
      });

      it('should handle existing Google user', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        const existingUser = { ...mockUser, googleId: 'google-123' };
        mockedPrisma.user.findUnique.mockResolvedValue(existingUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.findUnique).toHaveBeenCalledWith({
          where: { googleId: 'google-123' },
        });
        expect(mockJson).toHaveBeenCalledWith({
          user: mockUserResponse,
          isNewUser: false,
          access: 'access-token',
        });
        expect(mockRecordSignupTouch).toHaveBeenCalledWith({ userId: 'user123', workspaceId: 'workspace-1' }, {});
        expect(mockTrackLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({
          userId: 'user123',
          workspaceId: 'workspace-1',
          authMethod: 'google',
          isNewUser: false,
        }));
        expect(mockCaptureObservabilityEvent).toHaveBeenCalledWith(expect.objectContaining({
          distinctId: 'user123',
          event: 'social_auth_completed',
        }));
      });

      it('should link Google account to existing email user', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Test User',
          profilePhotoUrl: 'https://example.com/photo.jpg',
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        
        const existingEmailUser = { ...mockUser, googleId: null, emailVerified: false };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, googleId: 'google-123' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            googleId: 'google-123',
            profilePhotoUrl: 'https://example.com/photo.jpg',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
        expect(mockJson).toHaveBeenCalledWith({
          user: mockUserResponse,
          isNewUser: false,
          access: 'access-token',
        });
      });

      it('rejects linking to an existing email user when provider email is not verified', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: false,
          name: 'Test User',
          profilePhotoUrl: 'https://example.com/photo.jpg',
          googleId: 'google-unverified',
        };

        mockReq.body = { authToken: 'google-token' };
        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ ...mockUser, googleId: null } as any);

        await expect(handleSocialAuth(mockReq as Request, mockRes as Response, 'google'))
          .rejects.toThrow('Provider email must be verified before linking accounts');
        expect(mockedPrisma.user.update).not.toHaveBeenCalled();
        expect(MockedTokenService.generateTokens).not.toHaveBeenCalled();
      });

      it('does not mark a new social user email verified without provider evidence', async () => {
        const mockGoogleUser = {
          email: 'new@example.com',
          emailVerified: false,
          name: 'New User',
          googleId: 'google-new-unverified',
        };

        mockReq.body = { authToken: 'google-token' };
        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, id: 'new-user', email: 'new@example.com', googleId: 'google-new-unverified', emailVerified: false } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: expect.not.objectContaining({
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          }),
        });
      });

      it('verifies email when linking Google account to an unverified user', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Test User',
          profilePhotoUrl: 'https://example.com/photo.jpg',
          googleId: 'google-999',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);

        const existingEmailUser = { ...mockUser, googleId: null, emailVerified: false };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        mockedPrisma.user.update.mockResolvedValue({
          ...existingEmailUser,
          googleId: 'google-999',
          emailVerified: true,
        } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: expect.objectContaining({
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          }),
        });
      });

      it('does not update email verification when already verified', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Test User',
          profilePhotoUrl: 'https://example.com/photo.jpg',
          googleId: 'google-888',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);

        const existingEmailUser = { ...mockUser, googleId: null, emailVerified: true };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        mockedPrisma.user.update.mockResolvedValue({
          ...existingEmailUser,
          googleId: 'google-888',
        } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        const updateData = mockedPrisma.user.update.mock.calls[0][0].data;
        expect(updateData.emailVerified).toBeUndefined();
        expect(updateData.emailVerifiedAt).toBeUndefined();
      });
    });

    describe('Apple authentication', () => {
      it('should handle Apple auth with provided name', async () => {
        const mockAppleUser = {
          email: 'test@example.com',
          emailVerified: true,
          appleId: 'apple-123',
        };

        mockReq.body = { authToken: 'apple-token', name: 'John Doe' };

        mockAppleService.validateToken.mockResolvedValue(mockAppleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, appleId: 'apple-123' } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'apple');

        expect(mockAppleService.validateToken).toHaveBeenCalledWith('apple-token', 'John Doe');
        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: {
            email: 'test@example.com',
            name: 'John Doe',
            appleId: 'apple-123',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });

      it('should handle Apple auth without name (use default)', async () => {
        const mockAppleUser = {
          email: 'test@example.com',
          emailVerified: true,
          appleId: 'apple-123',
        };

        mockReq.body = { authToken: 'apple-token' };

        mockAppleService.validateToken.mockResolvedValue(mockAppleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, appleId: 'apple-123' } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'apple');

        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: {
            email: 'test@example.com',
            name: 'Apple User',
            appleId: 'apple-123',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });

      it('should preserve existing name when linking Apple account', async () => {
        const mockAppleUser = {
          email: 'test@example.com',
          emailVerified: true,
          appleId: 'apple-123',
        };

        mockReq.body = { authToken: 'apple-token', name: 'New Name' };

        mockAppleService.validateToken.mockResolvedValue(mockAppleUser);
        
        const existingEmailUser = { ...mockUser, appleId: null, name: 'Existing Name', emailVerified: false };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, appleId: 'apple-123' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'apple');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            appleId: 'apple-123',
            name: 'Existing Name', // Should preserve existing name
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });

      it('should use provided name when existing name is empty', async () => {
        const mockAppleUser = {
          email: 'test@example.com',
          emailVerified: true,
          appleId: 'apple-123',
        };

        mockReq.body = { authToken: 'apple-token', name: 'Provided Name' };

        mockAppleService.validateToken.mockResolvedValue(mockAppleUser);

        const existingEmailUser = { ...mockUser, appleId: null, name: '', emailVerified: false };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, appleId: 'apple-123', name: 'Provided Name' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'apple');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            appleId: 'apple-123',
            name: 'Provided Name',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });
    });

    describe('Facebook authentication', () => {
      it('should handle Facebook auth with profile photo', async () => {
        const mockFacebookUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Facebook User',
          profilePhotoUrl: 'https://facebook.com/photo.jpg',
          facebookId: 'facebook-123',
        };

        mockReq.body = { authToken: 'facebook-token' };

        mockFacebookService.validateToken.mockResolvedValue(mockFacebookUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, facebookId: 'facebook-123' } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'facebook');

        expect(mockFacebookService.validateToken).toHaveBeenCalledWith('facebook-token');
        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: {
            email: 'test@example.com',
            name: 'Facebook User',
            facebookId: 'facebook-123',
            profilePhotoUrl: 'https://facebook.com/photo.jpg',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });
    });

    describe('Error handling', () => {
      it('should throw UnauthorizedError when token validation fails', async () => {
        mockReq.body = { authToken: 'invalid-token' };

        mockGoogleService.validateToken.mockResolvedValue(null);

        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow(UnauthorizedError);
        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow('Token validation failed');
      });

      it('should throw UnauthorizedError when social ID is missing', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);

        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow(UnauthorizedError);
        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow('Failed to create or find user');
      });

      it('should throw UnauthorizedError when user creation fails', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue(null);

        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow(UnauthorizedError);
        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'google')
        ).rejects.toThrow('Failed to create or find user');
      });
    });

    describe('Edge cases', () => {
      it('should handle user data without email', async () => {
        const mockGoogleUser = {
          name: 'Test User',
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        mockedPrisma.user.findUnique.mockResolvedValue(null);
        mockedPrisma.user.create.mockResolvedValue({ ...mockUser, googleId: 'google-123' } as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.create).toHaveBeenCalledWith({
          data: {
            email: null,
            name: 'Test User',
            googleId: 'google-123',
            profilePhotoUrl: undefined,
          },
        });
      });

      it('should preserve existing profile photo when available', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          profilePhotoUrl: 'https://google.com/new-photo.jpg',
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        
        const existingEmailUser = { 
          ...mockUser, 
          googleId: null, 
          profilePhotoUrl: 'https://existing.com/photo.jpg',
          emailVerified: false,
        };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, googleId: 'google-123' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            googleId: 'google-123',
            profilePhotoUrl: 'https://existing.com/photo.jpg', // Should preserve existing photo
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });

      it('should use new photo when no existing photo', async () => {
        const mockGoogleUser = {
          email: 'test@example.com',
          emailVerified: true,
          profilePhotoUrl: 'https://google.com/new-photo.jpg',
          googleId: 'google-123',
        };

        mockReq.body = { authToken: 'google-token' };

        mockGoogleService.validateToken.mockResolvedValue(mockGoogleUser);
        
        const existingEmailUser = { 
          ...mockUser, 
          googleId: null, 
          profilePhotoUrl: null,
          emailVerified: false,
        };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, googleId: 'google-123' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'google');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            googleId: 'google-123',
            profilePhotoUrl: 'https://google.com/new-photo.jpg', // Should use new photo
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
      });

      it('should handle linking Facebook account to existing email user', async () => {
        const mockFacebookUser = {
          email: 'test@example.com',
          emailVerified: true,
          name: 'Facebook User',
          profilePhotoUrl: 'https://facebook.com/photo.jpg',
          facebookId: 'facebook-123',
        };

        mockReq.body = { authToken: 'facebook-token' };

        mockFacebookService.validateToken.mockResolvedValue(mockFacebookUser);
        
        const existingEmailUser = { ...mockUser, facebookId: null, emailVerified: false };
        mockedPrisma.user.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existingEmailUser as any);

        const updatedUser = { ...existingEmailUser, facebookId: 'facebook-123' };
        mockedPrisma.user.update.mockResolvedValue(updatedUser as any);

        await handleSocialAuth(mockReq as Request, mockRes as Response, 'facebook');

        expect(mockedPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            facebookId: 'facebook-123',
            profilePhotoUrl: 'https://facebook.com/photo.jpg',
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
        expect(mockJson).toHaveBeenCalledWith({
          user: mockUserResponse,
          isNewUser: false,
          access: 'access-token',
        });
      });

      it('should reject unknown providers', async () => {
        mockReq.body = { authToken: 'token' };

        await expect(
          handleSocialAuth(mockReq as Request, mockRes as Response, 'unknown' as any)
        ).rejects.toThrow(UnauthorizedError);
      });
    });
  });
});
