import { jest } from '@jest/globals';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { 
  register, 
  login, 
  refreshToken,
  logout,
  googleAuth,
  appleAuth,
  appleWebCallback,
  facebookAuth,
  passwordResetRequest,
  passwordResetConfirm,
  verifyEmail,
  resendVerificationEmail,
  checkEmailVerificationStatus
} from '../../controllers/authController';
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../../middleware/errorHandler';

// Mock external services
jest.mock('../../lib/database', () => ({
  user: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  emailVerification: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
}));
jest.mock('../../services/emailService');
jest.mock('../../services/tokenService');
jest.mock('../../services/appleAuthService');
jest.mock('../../services/refreshTokenSessionService', () => ({
  RefreshTokenSessionService: {
    createSession: jest.fn(),
    findValidSession: jest.fn(),
    rotateSession: jest.fn(),
    wasJustRotated: jest.fn(),
    revokeSession: jest.fn(),
    revokeUserSessions: jest.fn(),
    revokeDeviceSession: jest.fn(),
  },
}));
jest.mock('../../utils/socialAuthHelper');
// Counted in PostgreSQL, so its tests are in integration/signInThrottle.test.ts.
jest.mock('../../services/signInThrottle', () => ({
  ...jest.requireActual<typeof import('../../services/signInThrottle')>('../../services/signInThrottle'),
  claimSignInAttempt: async () => 'attempt',
  rememberSignIn: async () => undefined,
}));
jest.mock('../../controllers/userController');
jest.mock('../../services/signupTracking', () => ({
  recordSignupTouch: jest.fn(),
  trackLoginSuccess: jest.fn(),
  trackSignupSuccess: jest.fn(),
  trackPurchaseCompleted: jest.fn(),
}));
jest.mock('../../services/workspaceService', () => ({
  workspaceService: {
    ensureDefaultWorkspace: jest.fn(),
  },
}));
jest.mock('../../lib/observability', () => ({
  identifyUserInObservability: jest.fn(),
  captureObservabilityEvent: jest.fn(),
}));
jest.mock('../../lib/logger', () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock('bcryptjs');
jest.mock('jsonwebtoken');

import prisma from '../../lib/database';
import { EmailService } from '../../services/emailService';
import { TokenService } from '../../services/tokenService';
import { AppleAuthService } from '../../services/appleAuthService';
import { RefreshTokenSessionService } from '../../services/refreshTokenSessionService';
import { handleSocialAuth } from '../../utils/socialAuthHelper';
import { returnUserValues } from '../../controllers/userController';
import { captureObservabilityEvent } from '../../lib/observability';
import { recordSignupTouch, trackLoginSuccess, trackSignupSuccess } from '../../services/signupTracking';
import { logger } from '../../lib/logger';
import { workspaceService } from '../../services/workspaceService';

const mockPrisma = prisma as jest.Mocked<typeof prisma>;
const mockBcrypt = bcrypt as jest.Mocked<typeof bcrypt>;
const mockEmailService = EmailService as jest.MockedClass<typeof EmailService>;
const mockTokenService = TokenService as jest.MockedClass<typeof TokenService>;
const mockAppleAuthService = AppleAuthService as jest.MockedClass<typeof AppleAuthService>;
const mockRefreshTokenSessionService = RefreshTokenSessionService as jest.Mocked<typeof RefreshTokenSessionService>;
const mockHandleSocialAuth = handleSocialAuth as jest.MockedFunction<typeof handleSocialAuth>;
const mockReturnUserValues = returnUserValues as jest.MockedFunction<typeof returnUserValues>;
const mockCaptureObservabilityEvent = captureObservabilityEvent as jest.MockedFunction<typeof captureObservabilityEvent>;
const mockTrackLoginSuccess = trackLoginSuccess as jest.MockedFunction<typeof trackLoginSuccess>;
const mockTrackSignupSuccess = trackSignupSuccess as jest.MockedFunction<typeof trackSignupSuccess>;
const mockRecordSignupTouch = recordSignupTouch as jest.MockedFunction<typeof recordSignupTouch>;
const mockLogger = logger as jest.Mocked<typeof logger>;
const mockWorkspaceService = workspaceService as jest.Mocked<typeof workspaceService>;

describe('Auth Controller', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;

  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockReq = {
      body: {},
      query: {},
      params: {},
      headers: {},
      user: undefined,
    };
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      redirect: jest.fn(),
      send: jest.fn(),
      cookie: jest.fn().mockReturnThis(),
      clearCookie: jest.fn().mockReturnThis(),
    };

    jest.clearAllMocks();
    mockWorkspaceService.ensureDefaultWorkspace.mockResolvedValue({ id: 'workspace-1' } as any);
    process.env.JWT_SECRET = 'test-secret';
    process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
    mockTokenService.decodeUserId = jest.fn((encodedId: string) => Buffer.from(encodedId, 'base64url').toString('utf-8')) as any;
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
    delete process.env.REFRESH_TOKEN_SECRET;
    delete process.env.ADMIN_URL;
  });

  describe('register', () => {
    beforeEach(() => {
      mockReturnUserValues.mockReturnValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
      });
    });

    it('should register user with email successfully', async () => {
      const userData = {
        email: 'test@example.com',
        name: 'Test User',
        password: 'password123',
      };
      
      mockReq.body = userData;
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockBcrypt.hash.mockResolvedValue('hashedPassword');
      
      const createdUser = {
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
        passwordHash: 'hashedPassword',
      };
      
      mockPrisma.user.create.mockResolvedValue(createdUser as any);
      
      const mockEmailServiceInstance = {
        ensureConfigured: jest.fn(),
        sendEmailSignupVerification: jest.fn(),
      };
      mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);
      
      const mockTokenServiceStatic = {
        generateTokens: jest.fn().mockReturnValue({
          access: 'access-token',
          refresh: 'refresh-token',
        }),
      };
      mockTokenService.generateTokens = mockTokenServiceStatic.generateTokens;

      await register(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findFirst).toHaveBeenCalledWith({
        where: { email: { equals: 'test@example.com', mode: 'insensitive' } },
        select: { id: true },
      });
      expect(mockBcrypt.hash).toHaveBeenCalledWith('password123', 12);
      expect(mockPrisma.user.create).toHaveBeenCalledWith({
        data: {
          email: 'test@example.com',
          phoneNumber: null,
          name: 'Test User',
          passwordHash: 'hashedPassword',
        },
      });
      expect(mockEmailServiceInstance.sendEmailSignupVerification).toHaveBeenCalledWith(createdUser);
      expect(mockTokenServiceStatic.generateTokens).toHaveBeenCalledWith(createdUser);
      expect(mockRefreshTokenSessionService.createSession).toHaveBeenCalledWith('user123', 'refresh-token');
      expect(mockRes.cookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        'refresh-token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith({
        user: { id: 'user123', email: 'test@example.com', name: 'Test User' },
        access: 'access-token',
      });
      expect(mockRecordSignupTouch).toHaveBeenCalledWith({ userId: 'user123', workspaceId: 'workspace-1' }, {});
      expect(mockTrackSignupSuccess).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user123',
        workspaceId: 'workspace-1',
        authMethod: 'password',
      }));
      expect(mockTrackLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user123',
        workspaceId: 'workspace-1',
        authMethod: 'password',
        isNewUser: true,
      }));
      expect(mockCaptureObservabilityEvent).toHaveBeenCalledWith(expect.objectContaining({
        distinctId: 'user123',
        event: 'user_registered',
      }));
    });

    it('should reject phone registration without SMS verification', async () => {
      const userData = {
        phoneNumber: '+1234567890',
        name: 'Test User',
      };
      
      mockReq.body = userData;

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Phone registration is not supported');

      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockBcrypt.hash).not.toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('should reject phone registration even when a password is provided', async () => {
      const userData = {
        phoneNumber: '+1234567890',
        name: 'Test User',
        password: 'password123',
      };
      
      mockReq.body = userData;

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Phone registration is not supported');

      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockBcrypt.hash).not.toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should reject email registration when an unverified phone number is included', async () => {
      const userData = {
        email: 'test@example.com',
        phoneNumber: '+1234567890',
        name: 'Test User',
        password: 'password123',
      };

      mockReq.body = userData;

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Phone registration is not supported');

      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockBcrypt.hash).not.toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should reject email registration without password', async () => {
      const userData = {
        email: 'test@example.com',
        name: 'Test User',
      };
      
      mockReq.body = userData;

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Email and password are required');

      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockBcrypt.hash).not.toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should use a generic error when email registration is unavailable', async () => {
      const userData = {
        email: 'test@example.com',
        name: 'Test User',
        password: 'password123',
      };
      
      mockReq.body = userData;
      mockPrisma.user.findFirst.mockResolvedValue({ id: 'existing' } as any);

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Registration could not be completed');
      expect(mockBcrypt.hash).not.toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should use the same generic error when a concurrent registration wins the email', async () => {
      const userData = {
        email: 'test@example.com',
        name: 'Test User',
        password: 'password123',
      };
      const mockEmailServiceInstance = {
        ensureConfigured: jest.fn(),
        sendEmailSignupVerification: jest.fn(),
      };

      mockReq.body = userData;
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);
      mockBcrypt.hash.mockResolvedValue('hashedPassword');
      mockPrisma.user.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

      await expect(register(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Registration could not be completed');
      expect(mockEmailServiceInstance.sendEmailSignupVerification).not.toHaveBeenCalled();
      expect(mockTokenService.generateTokens).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should register user even when verification email sending fails', async () => {
      const userData = {
        email: 'test@example.com',
        name: 'Test User',
        password: 'password123',
      };
      const sendError = new Error('Unauthorized');

      mockReq.body = userData;
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockBcrypt.hash.mockResolvedValue('hashedPassword');

      const createdUser = {
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
        passwordHash: 'hashedPassword',
      };

      mockPrisma.user.create.mockResolvedValue(createdUser as any);

      const mockEmailServiceInstance = {
        ensureConfigured: jest.fn(),
        sendEmailSignupVerification: jest.fn().mockRejectedValue(sendError),
      };
      mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

      const mockTokenServiceStatic = {
        generateTokens: jest.fn().mockReturnValue({
          access: 'access-token',
          refresh: 'refresh-token',
        }),
      };
      mockTokenService.generateTokens = mockTokenServiceStatic.generateTokens;

      await expect(register(mockReq as Request, mockRes as Response)).resolves.toBeUndefined();

      expect(mockEmailServiceInstance.sendEmailSignupVerification).toHaveBeenCalledWith(createdUser);
      expect(mockTokenServiceStatic.generateTokens).toHaveBeenCalledWith(createdUser);
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith({
        user: { id: 'user123', email: 'test@example.com', name: 'Test User' },
        access: 'access-token',
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'user_registration_verification_email_failed',
        expect.objectContaining({
          userId: 'user123',
          email: 'test@example.com',
          error: sendError,
        }),
      );
    });

    it('should fail registration before creating an email user when email delivery is not configured', async () => {
      mockReq.body = {
        email: 'test@example.com',
        name: 'Test User',
        password: 'password123',
      };
      mockPrisma.user.findUnique.mockResolvedValue(null);

      const configurationError = Object.assign(new Error('Email delivery is not configured'), { statusCode: 503 });
      const mockEmailServiceInstance = {
        ensureConfigured: jest.fn(() => {
          throw configurationError;
        }),
        sendEmailSignupVerification: jest.fn(),
      };
      mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

      await expect(register(mockReq as Request, mockRes as Response)).rejects.toThrow('Email delivery is not configured');

      expect(mockEmailServiceInstance.ensureConfigured).toHaveBeenCalled();
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    beforeEach(() => {
      mockReturnUserValues.mockReturnValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
      });
    });

    it('should login user successfully', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
      };
      
      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
        isDeleted: false,
        emailVerified: true,
      };
      
      const mockTokenServiceStatic = {
        generateTokens: jest.fn().mockReturnValue({
          access: 'access-token',
          refresh: 'refresh-token',
        }),
      };
      mockTokenService.generateTokens = mockTokenServiceStatic.generateTokens;
      
      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await login(mockReq as Request, mockRes as Response);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'test@example.com' } });
      expect(mockBcrypt.compare).toHaveBeenCalledWith('password123', 'hashedPassword');
      expect(mockTokenServiceStatic.generateTokens).toHaveBeenCalledWith(user);
      expect(mockRefreshTokenSessionService.createSession).toHaveBeenCalledWith('user123', 'refresh-token');
      expect(mockRes.cookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        'refresh-token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        user: { id: 'user123', email: 'test@example.com', name: 'Test User' },
        access: 'access-token',
      });
      expect(mockRecordSignupTouch).toHaveBeenCalledWith({ userId: 'user123', workspaceId: 'workspace-1' }, {});
      expect(mockTrackLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user123',
        workspaceId: 'workspace-1',
        authMethod: 'password',
      }));
      expect(mockCaptureObservabilityEvent).toHaveBeenCalledWith(expect.objectContaining({
        distinctId: 'user123',
        event: 'user_logged_in',
      }));
    });

    it('should throw error if user not found', async () => {
      const loginData = {
        email: 'nonexistent@example.com',
        password: 'password123',
      };
      
      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid credentials');
    });


    it('should throw error if no password hash', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
      };
      
      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: null,
        isActive: true,
      };
      
      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid credentials');
    });

    it('should throw error if password is incorrect', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'wrongpassword',
      };
      
      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
      };
      
      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockBcrypt.compare.mockResolvedValue(false);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Invalid credentials');
    });

    it('should reject inactive users', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
      };

      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: false,
        isDeleted: false,
        emailVerified: true,
      };

      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('User not found or inactive');
    });

    it('should reject deleted users', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
      };

      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
        isDeleted: true,
        emailVerified: true,
      };

      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('User not found or inactive');
    });

    it('should reject users with inactive status even when isActive is true', async () => {
      mockReq.body = {
        email: 'test@example.com',
        password: 'password123',
      };
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
        isDeleted: false,
        status: 'INACTIVE',
        emailVerified: true,
      } as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow('User not found or inactive');
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
    });

    it('should reject admin client logins for non-staff users before creating a session', async () => {
      process.env.ADMIN_URL = 'https://admin.example.com';
      mockReq.headers = {
        'x-client-app': 'admin',
        origin: 'https://admin.example.com',
      };
      mockReq.body = {
        email: 'test@example.com',
        password: 'password123',
      };
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
        isDeleted: false,
        status: 'ACTIVE',
        isStaff: false,
        emailVerified: true,
      } as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await expect(login(mockReq as Request, mockRes as Response))
        .rejects.toThrow(ForbiddenError);
      expect(mockRefreshTokenSessionService.createSession).not.toHaveBeenCalled();
      expect(mockRes.cookie).not.toHaveBeenCalled();
    });

    it('should allow unverified email logins', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
      };

      const user = {
        id: 'user123',
        email: 'test@example.com',
        passwordHash: 'hashedPassword',
        isActive: true,
        isDeleted: false,
        emailVerified: false,
      };

      mockReturnUserValues.mockReturnValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
        emailVerified: false,
      });

      const mockTokenServiceStatic = {
        generateTokens: jest.fn().mockReturnValue({
          access: 'access-token',
          refresh: 'refresh-token',
        }),
      };
      mockTokenService.generateTokens = mockTokenServiceStatic.generateTokens;

      mockReq.body = loginData;
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockBcrypt.compare.mockResolvedValue(true);

      await login(mockReq as Request, mockRes as Response);

      expect(mockTokenServiceStatic.generateTokens).toHaveBeenCalledWith(user);
      expect(mockRes.json).toHaveBeenCalledWith({
        user: {
          id: 'user123',
          email: 'test@example.com',
          name: 'Test User',
          emailVerified: false,
        },
        access: 'access-token',
      });
    });
  });

  describe('refreshToken', () => {
    beforeEach(() => {
      mockReturnUserValues.mockReturnValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
      });

      mockRefreshTokenSessionService.findValidSession.mockReset();
      mockRefreshTokenSessionService.rotateSession.mockReset();
      mockRefreshTokenSessionService.wasJustRotated.mockReset();
      mockRefreshTokenSessionService.wasJustRotated.mockResolvedValue(false);
    });

    it('should refresh token successfully', async () => {
      const decodedToken = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', tokenVersion: 3 };
      const user = { id: 'user123', email: 'test@example.com', name: 'Test User', isActive: true, isDeleted: false, tokenVersion: 3 };
      const refreshSession = {
        session: { id: 'session-1' },
        decoded: decodedToken,
      };
      
      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue(refreshSession as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockRefreshTokenSessionService.rotateSession.mockResolvedValue(true);
      
      const mockTokenServiceStatic = {
        generateTokens: jest.fn().mockReturnValue({
          access: 'new-access-token',
          refresh: 'new-refresh-token',
        }),
      };
      mockTokenService.generateTokens = mockTokenServiceStatic.generateTokens;

      await refreshToken(mockReq as Request, mockRes as Response);

      expect(mockRefreshTokenSessionService.findValidSession).toHaveBeenCalledWith('valid-refresh-token');
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user123' }
      });
      expect(mockTokenServiceStatic.generateTokens).toHaveBeenCalledWith(user);
      expect(mockRefreshTokenSessionService.rotateSession).toHaveBeenCalledWith('session-1', 'user123', 'new-refresh-token');
      expect(mockRes.cookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        'new-refresh-token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        access: 'new-access-token',
      });
    });

    it('should throw error for invalid refresh token', async () => {
      mockReq.headers = { cookie: 'adpulse_refresh_token=invalid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue(null);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
    });

    it('should reject a refresh token that was already rotated', async () => {
      const decodedToken = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', tokenVersion: 3 };
      const user = { id: 'user123', email: 'test@example.com', name: 'Test User', isActive: true, isDeleted: false, tokenVersion: 3 };

      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: decodedToken,
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockTokenService.generateTokens = jest.fn().mockReturnValue({
        access: 'new-access-token',
        refresh: 'new-refresh-token',
      });
      mockRefreshTokenSessionService.rotateSession.mockResolvedValue(false);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
    });

    it.each([
      ['before the session was read', null],
      ['between the read and the rotation', { session: { id: 'session-1' }, decoded: { userId: 'user123', tokenVersion: 3 } }],
    ])('keeps the new cookie when a parallel request won the rotation %s', async (_case, session) => {
      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue(session as any);
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user123', isActive: true, isDeleted: false, tokenVersion: 3 } as any);
      mockTokenService.generateTokens = jest.fn().mockReturnValue({ access: 'unused-access', refresh: 'unused-refresh' });
      mockRefreshTokenSessionService.rotateSession.mockResolvedValue(false);
      mockRefreshTokenSessionService.wasJustRotated.mockResolvedValue(true);

      await expect(refreshToken(mockReq as Request, mockRes as Response)).rejects.toMatchObject({ statusCode: 409 });

      expect(mockRes.clearCookie).not.toHaveBeenCalled();
      expect(mockRes.cookie).not.toHaveBeenCalled();
      expect(mockRes.json).not.toHaveBeenCalled();
    });

    it('should return no content when refresh token is missing', async () => {
      mockReq.body = {};

      await refreshToken(mockReq as Request, mockRes as Response);

      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.status).toHaveBeenCalledWith(204);
      expect(mockRes.send).toHaveBeenCalledTimes(1);
      expect(mockRefreshTokenSessionService.findValidSession).not.toHaveBeenCalled();
    });

    it('should throw error if user not found', async () => {
      const decodedToken = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', tokenVersion: 1 };
      
      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: decodedToken,
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalled();
    });

    it('should throw error if user is inactive', async () => {
      const decodedToken = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', tokenVersion: 1 };
      const user = { id: 'user123', email: 'test@example.com', name: 'Test User', isActive: false, isDeleted: false, tokenVersion: 1 };

      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: decodedToken,
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalled();
    });

    it('should throw error if user is deleted', async () => {
      const decodedToken = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', tokenVersion: 1 };
      const user = { id: 'user123', email: 'test@example.com', name: 'Test User', isActive: true, isDeleted: true, tokenVersion: 1 };

      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: decodedToken,
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalled();
    });

    it('should throw error if user status is inactive', async () => {
      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: { userId: 'user123', tokenType: 'refresh', tokenVersion: 1 },
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
        isActive: true,
        isDeleted: false,
        status: 'INACTIVE',
        tokenVersion: 1,
      } as any);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      expect(mockRes.clearCookie).toHaveBeenCalled();
    });

    it('should revoke stale admin refresh sessions for non-staff users', async () => {
      process.env.ADMIN_URL = 'https://admin.example.com';
      mockReq.headers = {
        'x-client-app': 'admin',
        origin: 'https://admin.example.com',
        cookie: 'adpulse_admin_refresh_token=valid-refresh-token',
      };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: { userId: 'user123', tokenType: 'refresh', tokenVersion: 1 },
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
        isActive: true,
        isDeleted: false,
        status: 'ACTIVE',
        isStaff: false,
        emailVerified: true,
        tokenVersion: 1,
      } as any);

      await expect(refreshToken(mockReq as Request, mockRes as Response))
        .rejects.toThrow(ForbiddenError);
      expect(mockRefreshTokenSessionService.revokeSession).toHaveBeenCalledWith('session-1');
      expect(mockRefreshTokenSessionService.rotateSession).not.toHaveBeenCalled();
      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_admin_refresh_token',
        expect.objectContaining({ path: '/api/auth' }),
      );
    });
  });

  describe('logout', () => {
    it('should revoke user sessions when a valid access token is provided', async () => {
      const user = {
        id: 'user123',
        email: 'test@example.com',
        isActive: true,
        isDeleted: false,
        tokenVersion: 2,
      };

      mockReq.headers = {
        authorization: 'Bearer access-token',
      };
      mockTokenService.verifyAccessToken.mockReturnValue({
        userId: 'user123',
        tokenType: 'access',
        sessionId: 'session-1',
        tokenVersion: 2,
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockRefreshTokenSessionService.revokeDeviceSession.mockResolvedValue(undefined);

      await logout(mockReq as Request, mockRes as Response);

      expect(mockTokenService.verifyAccessToken).toHaveBeenCalledWith('access-token');
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.revokeDeviceSession).toHaveBeenCalledWith('user123', 'session-1');
      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.status).toHaveBeenCalledWith(204);
      expect(mockRes.send).toHaveBeenCalled();
    });

    it('should fall back to the refresh cookie when the access token is missing', async () => {
      const user = {
        id: 'user123',
        email: 'test@example.com',
        isActive: true,
        isDeleted: false,
        tokenVersion: 4,
      };

      mockReq.headers = { cookie: 'adpulse_refresh_token=valid-refresh-token' };
      mockRefreshTokenSessionService.findValidSession.mockResolvedValue({
        session: { id: 'session-1' },
        decoded: {
          userId: 'user123',
          tokenType: 'refresh',
          tokenVersion: 4,
        },
      } as any);
      mockPrisma.user.findUnique.mockResolvedValue(user as any);
      mockRefreshTokenSessionService.revokeDeviceSession.mockResolvedValue(undefined);

      await logout(mockReq as Request, mockRes as Response);

      expect(mockRefreshTokenSessionService.findValidSession).toHaveBeenCalledWith('valid-refresh-token');
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
      expect(mockRefreshTokenSessionService.revokeDeviceSession).toHaveBeenCalledWith('user123', 'session-1');
      expect(mockRes.clearCookie).toHaveBeenCalledWith(
        'adpulse_refresh_token',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'lax',
          path: '/api/auth',
        }),
      );
      expect(mockRes.status).toHaveBeenCalledWith(204);
    });
  });

  describe('appleWebCallback', () => {
    it('should return token data for web', async () => {
      const callbackData = {
        idToken: 'test-id-token',
        code: 'test-code',
      };
      
      mockReq.body = callbackData;
      
      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await appleWebCallback(mockReq as Request, mockRes as Response);

      expect(mockAppleServiceInstance.validateWebToken).toHaveBeenCalledWith('test-id-token', 'test-code');
      expect(mockRes.json).toHaveBeenCalledWith({
        id_token: 'test-id-token',
        code: 'test-code',
      });
    });

    it('should accept snake_case id_token', async () => {
      const callbackData = {
        id_token: 'test-id-token',
        code: 'test-code',
      };

      mockReq.body = callbackData;

      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await appleWebCallback(mockReq as Request, mockRes as Response);

      expect(mockAppleServiceInstance.validateWebToken).toHaveBeenCalledWith('test-id-token', 'test-code');
      expect(mockRes.json).toHaveBeenCalledWith({
        id_token: 'test-id-token',
        code: 'test-code',
      });
    });

    it('should accept id token from query params', async () => {
      const callbackData = {
        code: 'test-code',
      };

      mockReq.body = callbackData;
      mockReq.query = { id_token: 'test-id-token' };

      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await appleWebCallback(mockReq as Request, mockRes as Response);

      expect(mockAppleServiceInstance.validateWebToken).toHaveBeenCalledWith('test-id-token', 'test-code');
      expect(mockRes.json).toHaveBeenCalledWith({
        id_token: 'test-id-token',
        code: 'test-code',
      });
    });

    it('should throw error when token is missing', async () => {
      const callbackData = {
        code: 'test-code',
      };

      mockReq.body = callbackData;
      mockReq.query = {};

      await expect(appleWebCallback(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
      await expect(appleWebCallback(mockReq as Request, mockRes as Response))
        .rejects.toThrow('Token validation failed');
    });

    it('should return empty code when not provided', async () => {
      const callbackData = {
        idToken: 'test-id-token',
      };

      mockReq.body = callbackData;

      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await appleWebCallback(mockReq as Request, mockRes as Response);

      expect(mockRes.json).toHaveBeenCalledWith({
        id_token: 'test-id-token',
        code: '',
      });
    });

    it('should redirect for Android deep link', async () => {
      const callbackData = {
        idToken: 'test-id-token',
        code: 'test-code',
        state: 'android:deeplink',
      };
      
      mockReq.body = callbackData;
      process.env.APPLE_APP_ID = 'com.test.app';
      
      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await appleWebCallback(mockReq as Request, mockRes as Response);

      expect(mockRes.redirect).toHaveBeenCalledWith(302, expect.stringContaining('intent://callback'));
    });

    it('should throw when Android package is not configured', async () => {
      const callbackData = {
        idToken: 'test-id-token',
        state: 'android:deeplink',
      };

      mockReq.body = callbackData;
      delete process.env.APPLE_APP_ID;

      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue({
          id: 'apple123',
          email: 'test@example.com',
        }),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await expect(appleWebCallback(mockReq as Request, mockRes as Response))
        .rejects.toThrow('APPLE_APP_ID is not configured for Android Apple callback');
      expect(mockRes.redirect).not.toHaveBeenCalled();
    });

    it('should throw error for invalid token', async () => {
      const callbackData = {
        idToken: 'invalid-token',
        code: 'test-code',
      };
      
      mockReq.body = callbackData;
      
      const mockAppleServiceInstance = {
        validateWebToken: jest.fn().mockResolvedValue(null),
      };
      mockAppleAuthService.mockImplementation(() => mockAppleServiceInstance as any);

      await expect(appleWebCallback(mockReq as Request, mockRes as Response))
        .rejects.toThrow(UnauthorizedError);
    });
  });

  describe('social authentication', () => {
    beforeEach(() => {
      mockReturnUserValues.mockReturnValue({
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
      });
    });

    describe('googleAuth', () => {
      it('should authenticate with Google successfully', async () => {
        const authData = { authToken: 'google-auth-token', name: 'Test User' };
        const user = { id: 'user123', email: 'test@example.com', name: 'Test User' };
        
        mockReq.body = authData;
        mockHandleSocialAuth.mockResolvedValue({
          user,
          access: 'access-token',
          refresh: 'refresh-token',
        });

        await googleAuth(mockReq as Request, mockRes as Response);

        expect(mockHandleSocialAuth).toHaveBeenCalledWith(mockReq, mockRes, 'google');
      });
    });

    describe('appleAuth', () => {
      it('should authenticate with Apple successfully', async () => {
        const authData = { authToken: 'apple-auth-token', name: 'Test User' };
        const user = { id: 'user123', email: 'test@example.com', name: 'Test User' };
        
        mockReq.body = authData;
        mockHandleSocialAuth.mockResolvedValue({
          user,
          access: 'access-token',
          refresh: 'refresh-token',
        });

        await appleAuth(mockReq as Request, mockRes as Response);

        expect(mockHandleSocialAuth).toHaveBeenCalledWith(mockReq, mockRes, 'apple');
      });
    });

    describe('facebookAuth', () => {
      it('should authenticate with Facebook successfully', async () => {
        const authData = { authToken: 'facebook-auth-token', name: 'Test User' };
        const user = { id: 'user123', email: 'test@example.com', name: 'Test User' };
        
        mockReq.body = authData;
        mockHandleSocialAuth.mockResolvedValue({
          user,
          access: 'access-token',
          refresh: 'refresh-token',
        });

        await facebookAuth(mockReq as Request, mockRes as Response);

        expect(mockHandleSocialAuth).toHaveBeenCalledWith(mockReq, mockRes, 'facebook');
      });
    });
  });

  describe('password reset', () => {
    describe('passwordResetRequest', () => {
      it('should send password reset email successfully', async () => {
        const resetData = { email: 'test@example.com' };
        const user = { id: 'user123', email: 'test@example.com', name: 'Test User' };
        
        mockReq.body = resetData;
        mockPrisma.user.findUnique.mockResolvedValue(user as any);
        
        const mockEmailServiceInstance = {
          ensureConfigured: jest.fn(),
          sendPasswordResetEmail: jest.fn(),
        };
        mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

        await passwordResetRequest(mockReq as Request, mockRes as Response);

        expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
          where: { email: 'test@example.com' }
        });
        expect(mockEmailServiceInstance.sendPasswordResetEmail).toHaveBeenCalledWith(user);
        expect(mockRes.json).toHaveBeenCalledWith({
          message: 'Password reset email has been sent'
        });
      });

      it('should fail before checking users when email delivery is not configured', async () => {
        mockReq.body = { email: 'test@example.com' };

        const configurationError = Object.assign(new Error('Email delivery is not configured'), { statusCode: 503 });
        const mockEmailServiceInstance = {
          ensureConfigured: jest.fn(() => {
            throw configurationError;
          }),
          sendPasswordResetEmail: jest.fn(),
        };
        mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

        await expect(passwordResetRequest(mockReq as Request, mockRes as Response)).rejects.toThrow('Email delivery is not configured');

        expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
        expect(mockEmailServiceInstance.sendPasswordResetEmail).not.toHaveBeenCalled();
      });

      it('should handle non-existent user gracefully', async () => {
        const resetData = { email: 'nonexistent@example.com' };

        mockReq.body = resetData;
        mockPrisma.user.findUnique.mockResolvedValue(null);

        const mockEmailServiceInstance = {
          ensureConfigured: jest.fn(),
          sendPasswordResetEmail: jest.fn(),
        };
        mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

        await passwordResetRequest(mockReq as Request, mockRes as Response);

        expect(mockRes.json).toHaveBeenCalledWith({
          message: 'Password reset email has been sent'
        });
        expect(mockEmailServiceInstance.sendPasswordResetEmail).not.toHaveBeenCalled();
      });
    });

    describe('passwordResetConfirm', () => {
      it('should reset password successfully', async () => {
        const resetData = { password: 'newpassword123' };
        const user = { id: 'user123', email: 'test@example.com', passwordHash: 'oldHash' };
        
        mockReq.body = resetData;
        mockReq.params = { uidb64: Buffer.from('user123', 'utf-8').toString('base64url'), token: 'valid-reset-token' };
        
        const mockTokenServiceStatic = {
          verifyPasswordResetToken: jest.fn().mockReturnValue(true),
        };
        mockTokenService.verifyPasswordResetToken = mockTokenServiceStatic.verifyPasswordResetToken;
        
        mockPrisma.user.findUnique.mockResolvedValue(user as any);
        mockBcrypt.hash.mockResolvedValue('newHashedPassword');
        mockPrisma.user.update.mockResolvedValue({ ...user, passwordHash: 'newHashedPassword' } as any);

        await passwordResetConfirm(mockReq as Request, mockRes as Response);

        expect(mockTokenServiceStatic.verifyPasswordResetToken).toHaveBeenCalledWith('valid-reset-token', user);
        expect(mockBcrypt.hash).toHaveBeenCalledWith('newpassword123', 12);
        expect(mockPrisma.user.update).toHaveBeenCalledWith({
          where: { id: 'user123' },
          data: {
            passwordHash: 'newHashedPassword',
            tokenVersion: { increment: 1 },
          },
        });
        expect(mockRes.json).toHaveBeenCalledWith({
          message: 'Password has been reset successfully'
        });
      });

      it('should throw error for invalid reset link when user not found', async () => {
        const resetData = { password: 'newpassword123' };
        
        mockReq.body = resetData;
        mockReq.params = { uidb64: Buffer.from('nonexistent', 'utf-8').toString('base64url'), token: 'valid-token' };
        
        mockPrisma.user.findUnique.mockResolvedValue(null);

        await expect(passwordResetConfirm(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
        await expect(passwordResetConfirm(mockReq as Request, mockRes as Response))
          .rejects.toThrow('Invalid reset link');
      });

      it('should throw error for invalid token', async () => {
        const resetData = { password: 'newpassword123' };
        
        mockReq.body = resetData;
        mockReq.params = { uidb64: Buffer.from('user123', 'utf-8').toString('base64url'), token: 'invalid-reset-token' };
        
        const mockTokenServiceStatic = {
          verifyPasswordResetToken: jest.fn().mockReturnValue(false),
        };
        mockTokenService.verifyPasswordResetToken = mockTokenServiceStatic.verifyPasswordResetToken;
        
        const user = { id: 'user123', email: 'test@example.com' };
        mockPrisma.user.findUnique.mockResolvedValue(user as any);

        await expect(passwordResetConfirm(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
      });

      it('does not mask unexpected persistence failures as invalid reset links', async () => {
        const resetData = { password: 'newpassword123' };
        const user = { id: 'user123', email: 'test@example.com', passwordHash: 'oldHash' };

        mockReq.body = resetData;
        mockReq.params = { uidb64: Buffer.from('user123', 'utf-8').toString('base64url'), token: 'valid-reset-token' };

        const mockTokenServiceStatic = {
          verifyPasswordResetToken: jest.fn().mockReturnValue(true),
        };
        mockTokenService.verifyPasswordResetToken = mockTokenServiceStatic.verifyPasswordResetToken;

        mockPrisma.user.findUnique.mockResolvedValue(user as any);
        mockBcrypt.hash.mockResolvedValue('newHashedPassword');
        mockPrisma.user.update.mockRejectedValue(new Error('database unavailable'));

        await expect(passwordResetConfirm(mockReq as Request, mockRes as Response))
          .rejects.toThrow('database unavailable');
      });
    });
  });

  describe('email verification', () => {
    describe('verifyEmail', () => {
      it('should verify email successfully for API clients', async () => {
        const verification = {
          id: 'verification123',
          userId: 'user123',
          token: 'valid-verification-token',
          isUsed: false,
          expiresAt: new Date(Date.now() + 86400000),
        };
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: false,
          emailVerifiedAt: null,
        };
        
        mockReq.query = { token: 'valid-verification-token' };
        mockReq.accepts = jest.fn().mockReturnValue('json');
        
        mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
        mockPrisma.user.update.mockResolvedValue({ ...user, emailVerified: true, emailVerifiedAt: new Date() } as any);
        mockPrisma.emailVerification.update.mockResolvedValue({ ...verification, isUsed: true } as any);

        await verifyEmail(mockReq as Request, mockRes as Response);

        expect(mockPrisma.emailVerification.findFirst).toHaveBeenCalledWith({
          where: {
            token: 'valid-verification-token',
            isUsed: false,
            expiresAt: { gt: expect.any(Date) },
          },
        });
        expect(mockPrisma.user.update).toHaveBeenCalledWith({
          where: { id: 'user123' },
          data: {
            emailVerified: true,
            emailVerifiedAt: expect.any(Date),
          },
        });
        expect(mockPrisma.emailVerification.update).toHaveBeenCalledWith({
          where: { id: 'verification123' },
          data: { isUsed: true },
        });
        expect(mockRes.json).toHaveBeenCalledWith({
          success: true,
          message: 'Email verified successfully',
          user: { id: 'user123', email: 'test@example.com', name: 'Test User' },
        });
      });

      it('should verify email successfully for web browser', async () => {
        const verification = {
          id: 'verification123',
          userId: 'user123',
          token: 'valid-verification-token',
          isUsed: false,
          expiresAt: new Date(Date.now() + 86400000),
        };
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: false,
          emailVerifiedAt: null,
        };
        
        mockReq.query = { token: 'valid-verification-token' };
        mockReq.accepts = jest.fn().mockReturnValue('html');
        
        mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
        mockPrisma.user.update.mockResolvedValue({ ...user, emailVerified: true, emailVerifiedAt: new Date() } as any);
        mockPrisma.emailVerification.update.mockResolvedValue({ ...verification, isUsed: true } as any);

        await verifyEmail(mockReq as Request, mockRes as Response);

        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('Email Verified'));
        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('<!DOCTYPE html>'));
      });

      it('should include FRONTEND_URL in web response when configured', async () => {
        const verification = {
          id: 'verification123',
          userId: 'user123',
          token: 'valid-verification-token',
          isUsed: false,
          expiresAt: new Date(Date.now() + 86400000),
        };
        const user = {
          id: 'user123',
          email: 'test@example.com',
          emailVerified: false,
          emailVerifiedAt: null,
        };

        process.env.FRONTEND_URL = 'https://example.com';
        mockReq.query = { token: 'valid-verification-token' };
        mockReq.accepts = jest.fn().mockReturnValue('html');

        mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
        mockPrisma.user.update.mockResolvedValue({ ...user, emailVerified: true, emailVerifiedAt: new Date() } as any);
        mockPrisma.emailVerification.update.mockResolvedValue({ ...verification, isUsed: true } as any);

        await verifyEmail(mockReq as Request, mockRes as Response);

        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('https://example.com'));
        delete process.env.FRONTEND_URL;
      });

      it('should return HTML when browser accepts HTML', async () => {
        const verification = {
          id: 'verification123',
          userId: 'user123',
          token: 'valid-verification-token',
          isUsed: false,
          expiresAt: new Date(Date.now() + 86400000),
        };
        const user = {
          id: 'user123',
          email: 'test@example.com',
          emailVerified: false,
          emailVerifiedAt: null,
        };

        mockReq.query = { token: 'valid-verification-token' };
        mockReq.accepts = jest.fn().mockReturnValue('html');

        mockPrisma.emailVerification.findFirst.mockResolvedValue(verification as any);
        mockPrisma.user.update.mockResolvedValue({ ...user, emailVerified: true, emailVerifiedAt: new Date() } as any);
        mockPrisma.emailVerification.update.mockResolvedValue({ ...verification, isUsed: true } as any);

        await verifyEmail(mockReq as Request, mockRes as Response);

        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('Email Verified'));
      });

      it('should throw error when token is missing', async () => {
        mockReq.query = {};

        await expect(verifyEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
        await expect(verifyEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow('Invalid verification token');
      });

      it('should throw error when token is not a string', async () => {
        mockReq.query = { token: ['array-token'] };

        await expect(verifyEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
        await expect(verifyEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow('Invalid verification token');
      });

      it('should throw error for invalid verification token', async () => {
        mockReq.query = { token: 'invalid-verification-token' };
        mockPrisma.emailVerification.findFirst.mockResolvedValue(null);

        await expect(verifyEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
      });
    });

    describe('resendVerificationEmail', () => {
      it('should resend verification email successfully', async () => {
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: false 
        };
        
        mockReq.user = user as any;
        mockPrisma.emailVerification.findFirst.mockResolvedValue(null);
        
        const mockEmailServiceInstance = {
          ensureConfigured: jest.fn(),
          sendEmailSignupVerification: jest.fn(),
        };
        mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

        await resendVerificationEmail(mockReq as Request, mockRes as Response);

        expect(mockPrisma.emailVerification.findFirst).toHaveBeenCalledWith({
          where: {
            userId: 'user123',
            email: 'test@example.com',
            createdAt: { gt: expect.any(Date) },
          },
        });
        expect(mockEmailServiceInstance.sendEmailSignupVerification).toHaveBeenCalledWith(user);
        expect(mockRes.json).toHaveBeenCalledWith({
          message: 'Verification email sent successfully',
          email: 'test@example.com',
        });
      });

      it('should throw error if no email address', async () => {
        const user = { 
          id: 'user123', 
          email: null, 
          emailVerified: false 
        };
        
        mockReq.user = user as any;

        await expect(resendVerificationEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
      });

      it('should throw error if email already verified', async () => {
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: true 
        };
        
        mockReq.user = user as any;

        await expect(resendVerificationEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
      });

      it('should throw error for rate limiting when recent verification email sent', async () => {
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: false 
        };
        const recentVerification = {
          id: 'verification123',
          userId: 'user123',
          email: 'test@example.com',
          createdAt: new Date(Date.now() - 2 * 60 * 1000), // 2 minutes ago
        };
        
        mockReq.user = user as any;
        mockPrisma.emailVerification.findFirst.mockResolvedValue(recentVerification as any);

        await expect(resendVerificationEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow(BadRequestError);
        await expect(resendVerificationEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow('Verification email was sent recently');
      });

      it('should fail when email delivery is not configured', async () => {
        const user = {
          id: 'user123',
          email: 'test@example.com',
          emailVerified: false,
        };

        mockReq.user = user as any;
        mockPrisma.emailVerification.findFirst.mockResolvedValue(null);

        const configurationError = Object.assign(new Error('Email delivery is not configured'), { statusCode: 503 });
        const mockEmailServiceInstance = {
          sendEmailSignupVerification: jest.fn().mockRejectedValue(configurationError),
        };
        mockEmailService.mockImplementation(() => mockEmailServiceInstance as any);

        await expect(resendVerificationEmail(mockReq as Request, mockRes as Response))
          .rejects.toThrow('Email delivery is not configured');

        expect(mockEmailServiceInstance.sendEmailSignupVerification).toHaveBeenCalledWith(user);
      });
    });

    describe('checkEmailVerificationStatus', () => {
      it('should return verification status for authenticated user', async () => {
        const user = { 
          id: 'user123', 
          email: 'test@example.com', 
          emailVerified: true,
          emailVerifiedAt: new Date(),
        };
        
        mockReq.user = user as any;

        await checkEmailVerificationStatus(mockReq as Request, mockRes as Response);

        expect(mockRes.json).toHaveBeenCalledWith({
          emailVerified: true,
          emailVerifiedAt: expect.any(Date),
          email: 'test@example.com',
        });
      });
    });
  });
});
