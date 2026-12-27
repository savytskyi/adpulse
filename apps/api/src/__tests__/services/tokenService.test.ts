import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { TokenService } from '../../services/tokenService';

jest.mock('jsonwebtoken');
jest.mock('crypto');

const mockJwt = jwt as jest.Mocked<typeof jwt>;
const mockCrypto = crypto as jest.Mocked<typeof crypto>;

describe('TokenService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret';
    process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
    mockCrypto.randomUUID.mockReturnValue('session-123');
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
    delete process.env.REFRESH_TOKEN_SECRET;
  });

  describe('generateTokens', () => {
    it('should generate access and refresh tokens', () => {
      const user = {
        id: 'user123',
        email: 'test@example.com',
        name: 'Test User',
      };

      mockJwt.sign
        .mockReturnValueOnce('access-token')
        .mockReturnValueOnce('refresh-token');

      const result = TokenService.generateTokens(user as any);

      expect(mockJwt.sign).toHaveBeenCalledTimes(2);
      expect(mockJwt.sign).toHaveBeenNthCalledWith(
        1,
        { userId: user.id, email: user.email, tokenType: 'access', tokenVersion: 0, sessionId: 'session-123' },
        'test-secret',
        { expiresIn: '1h' }
      );
      expect(mockJwt.sign).toHaveBeenNthCalledWith(
        2,
        { userId: user.id, email: user.email, tokenType: 'refresh', tokenVersion: 0, sessionId: 'session-123' },
        'test-refresh-secret',
        { expiresIn: '14d' }
      );
      expect(result).toEqual({
        access: 'access-token',
        refresh: 'refresh-token',
      });
    });

    it('should throw error if JWT_SECRET is not configured', () => {
      delete process.env.JWT_SECRET;
      
      const user = { id: 'user123', email: 'test@example.com' };

      expect(() => TokenService.generateTokens(user as any))
        .toThrow('JWT_SECRET not configured');
    });
  });

  describe('verifyToken', () => {
    it('should verify token successfully', () => {
      const token = 'valid-token';
      const decodedPayload = { userId: 'user123', email: 'test@example.com', tokenType: 'access' };

      mockJwt.verify.mockReturnValue(decodedPayload as any);

      const result = TokenService.verifyToken(token);

      expect(mockJwt.verify).toHaveBeenCalledWith(token, 'test-secret');
      expect(result).toEqual(decodedPayload);
    });

    it('should throw error if JWT_SECRET is not configured', () => {
      delete process.env.JWT_SECRET;
      
      const token = 'some-token';

      expect(() => TokenService.verifyToken(token))
        .toThrow('JWT_SECRET not configured');
    });

    it('should throw error for invalid token', () => {
      const token = 'invalid-token';
      const error = new Error('Invalid token');

      mockJwt.verify.mockImplementation(() => {
        throw error;
      });

      expect(() => TokenService.verifyToken(token)).toThrow(error);
      expect(mockJwt.verify).toHaveBeenCalledWith(token, 'test-secret');
    });

    it('should verify refresh token when expectedType is refresh', () => {
      const token = 'refresh-token';
      const decodedPayload = { userId: 'user123', email: 'test@example.com', tokenType: 'refresh', sessionId: 'session-123' };

      mockJwt.verify.mockReturnValue(decodedPayload as any);

      const result = TokenService.verifyToken(token, 'refresh');

      expect(mockJwt.verify).toHaveBeenCalledWith(token, 'test-refresh-secret');
      expect(result).toEqual(decodedPayload);
    });

    it('should throw error if REFRESH_TOKEN_SECRET is not configured', () => {
      delete process.env.REFRESH_TOKEN_SECRET;

      expect(() => TokenService.verifyToken('token', 'refresh'))
        .toThrow('REFRESH_TOKEN_SECRET not configured');
    });
  });

  describe('verifyAccessToken', () => {
    it('should throw error when token type is not access', () => {
      const token = 'token';
      mockJwt.verify.mockReturnValue({ tokenType: 'refresh' } as any);

      expect(() => TokenService.verifyAccessToken(token)).toThrow('Invalid token type');
    });
  });

  describe('verifyRefreshToken', () => {
    it('should throw error when token type is not refresh', () => {
      const token = 'token';
      mockJwt.verify.mockReturnValue({ tokenType: 'access' } as any);

      expect(() => TokenService.verifyRefreshToken(token)).toThrow('Invalid token type');
    });

    it('should throw error when the refresh token is missing a session id', () => {
      mockJwt.verify.mockReturnValue({ tokenType: 'refresh' } as any);

      expect(() => TokenService.verifyRefreshToken('token')).toThrow('Invalid refresh token payload');
    });
  });

  describe('email preference tokens', () => {
    it('generates an email preference token', () => {
      mockJwt.sign.mockReturnValue('email-preference-token');

      const result = TokenService.generateEmailPreferenceToken({
        userId: 'user123',
        workspaceId: 'workspace-123',
        email: 'test@example.com',
        preference: 'report_delivery_email',
      });

      expect(mockJwt.sign).toHaveBeenCalledWith(
        {
          userId: 'user123',
          workspaceId: 'workspace-123',
          email: 'test@example.com',
          tokenType: 'email-preference',
          preference: 'report_delivery_email',
        },
        'test-secret',
        { expiresIn: '180d' },
      );
      expect(result).toBe('email-preference-token');
    });

    it('verifies a valid email preference token', () => {
      mockJwt.verify.mockReturnValue({
        userId: 'user123',
        workspaceId: 'workspace-123',
        email: 'test@example.com',
        tokenType: 'email-preference',
        preference: 'report_delivery_email',
      } as any);

      expect(TokenService.verifyEmailPreferenceToken('email-preference-token')).toEqual({
        userId: 'user123',
        workspaceId: 'workspace-123',
        email: 'test@example.com',
        preference: 'report_delivery_email',
      });
      expect(mockJwt.verify).toHaveBeenCalledWith('email-preference-token', 'test-secret');
    });

    it('rejects tokens with the wrong token type', () => {
      mockJwt.verify.mockReturnValue({
        userId: 'user123',
        email: 'test@example.com',
        tokenType: 'access',
      } as any);

      expect(() => TokenService.verifyEmailPreferenceToken('token')).toThrow('Invalid email preference token');
    });

    it('rejects email preference tokens without a workspace id', () => {
      mockJwt.verify.mockReturnValue({
        userId: 'user123',
        email: 'test@example.com',
        tokenType: 'email-preference',
        preference: 'report_delivery_email',
      } as any);

      expect(() => TokenService.verifyEmailPreferenceToken('token')).toThrow('Invalid email preference token payload');
    });
  });

  describe('refresh token hashing', () => {
    it('hashes refresh tokens', () => {
      const mockHash = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('hashed-token'),
      };

      mockCrypto.createHash.mockReturnValue(mockHash as any);

      expect(TokenService.hashRefreshToken('refresh-token')).toBe('hashed-token');
      expect(mockCrypto.createHash).toHaveBeenCalledWith('sha256');
      expect(mockHash.update).toHaveBeenCalledWith('refresh-token');
      expect(mockHash.digest).toHaveBeenCalledWith('hex');
    });

    it('compares hashed refresh tokens safely', () => {
      const mockHash = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('hashed-token'),
      };

      mockCrypto.createHash.mockReturnValue(mockHash as any);
      mockCrypto.timingSafeEqual.mockReturnValue(true);

      expect(TokenService.matchesRefreshTokenHash('refresh-token', 'hashed-token')).toBe(true);
      expect(mockCrypto.timingSafeEqual).toHaveBeenCalledWith(
        Buffer.from('hashed-token'),
        Buffer.from('hashed-token')
      );
    });
  });

  describe('generatePasswordResetToken', () => {
    it('should generate password reset token', () => {
      const user = {
        id: 'user123',
        passwordHash: 'hashedPassword',
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('generated-token'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      
      // Mock Date.now to return a fixed timestamp
      const mockTimestamp = 1234567890;
      jest.spyOn(Date, 'now').mockReturnValue(mockTimestamp);

      const result = TokenService.generatePasswordResetToken(user as any);

      expect(mockCrypto.createHmac).toHaveBeenCalledWith('sha256', 'test-secret');
      expect(mockHmac.update).toHaveBeenCalledWith(`${user.id}:${mockTimestamp}:${user.passwordHash}`);
      expect(mockHmac.digest).toHaveBeenCalledWith('hex');
      expect(result).toBe(`${mockTimestamp}.generated-token`);

      // Restore Date.now
      jest.restoreAllMocks();
    });

    it('should handle user without password hash', () => {
      const user = {
        id: 'user123',
        passwordHash: null,
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('generated-token'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      
      const mockTimestamp = 1234567890;
      jest.spyOn(Date, 'now').mockReturnValue(mockTimestamp);

      const result = TokenService.generatePasswordResetToken(user as any);

      expect(mockHmac.update).toHaveBeenCalledWith(`${user.id}:${mockTimestamp}:`);
      expect(result).toBe(`${mockTimestamp}.generated-token`);

      jest.restoreAllMocks();
    });
  });

  describe('verifyPasswordResetToken', () => {
    it('should verify valid password reset token', () => {
      const token = '1234567890.valid-signature';
      const user = {
        id: 'user123',
        passwordHash: 'hashedPassword',
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('valid-signature'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      mockCrypto.timingSafeEqual.mockReturnValue(true);
      jest.spyOn(Date, 'now').mockReturnValue(1234567890);

      const result = TokenService.verifyPasswordResetToken(token, user as any);

      expect(mockHmac.update).toHaveBeenCalledWith(`${user.id}:1234567890:${user.passwordHash}`);
      expect(result).toBe(true);
      jest.restoreAllMocks();
    });

    it('should verify token when passwordHash is missing', () => {
      const token = '1234567890.valid-signature';
      const user = {
        id: 'user123',
        passwordHash: null,
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('valid-signature'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      mockCrypto.timingSafeEqual.mockReturnValue(true);
      jest.spyOn(Date, 'now').mockReturnValue(1234567890);

      const result = TokenService.verifyPasswordResetToken(token, user as any);

      expect(mockHmac.update).toHaveBeenCalledWith(`${user.id}:1234567890:`);
      expect(result).toBe(true);
      jest.restoreAllMocks();
    });

    it('should reject invalid password reset token', () => {
      const token = '1234567890.invalid-signature';
      const user = {
        id: 'user123',
        passwordHash: 'hashedPassword',
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('different-signature'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      mockCrypto.timingSafeEqual.mockReturnValue(false);
      jest.spyOn(Date, 'now').mockReturnValue(1234567890);

      const result = TokenService.verifyPasswordResetToken(token, user as any);

      expect(result).toBe(false);
      jest.restoreAllMocks();
    });

    it('should return false when signature lengths do not match', () => {
      const token = '1234567890.short';
      const user = {
        id: 'user123',
        passwordHash: 'hashedPassword',
      };

      const mockHmac = {
        update: jest.fn().mockReturnThis(),
        digest: jest.fn().mockReturnValue('valid-signature'),
      };

      mockCrypto.createHmac.mockReturnValue(mockHmac as any);
      jest.spyOn(Date, 'now').mockReturnValue(1234567890);

      const result = TokenService.verifyPasswordResetToken(token, user as any);

      expect(result).toBe(false);
      jest.restoreAllMocks();
    });

    it('should throw when token verification is misconfigured', () => {
      const token = `${Date.now()}.signature`;
      const user = { id: 'user123', passwordHash: 'hashedPassword' };

      delete process.env.JWT_SECRET;

      expect(() => TokenService.verifyPasswordResetToken(token, user as any))
        .toThrow('JWT_SECRET not configured');
    });

    it('should return false when token is missing parts', () => {
      const user = { id: 'user123', passwordHash: 'hashedPassword' };

      expect(TokenService.verifyPasswordResetToken('invalidtoken', user as any)).toBe(false);
    });

    it('should return false when timestamp is invalid', () => {
      const user = { id: 'user123', passwordHash: 'hashedPassword' };

      expect(TokenService.verifyPasswordResetToken('not-a-number.sig', user as any)).toBe(false);
    });

    it('should return false when token is expired', () => {
      const user = { id: 'user123', passwordHash: 'hashedPassword' };
      const timestamp = Date.now() - 10_000;

      jest.spyOn(Date, 'now').mockReturnValue(timestamp + 10_000);

      const token = `${timestamp}.sig`;
      const result = TokenService.verifyPasswordResetToken(token, user as any, 1);

      expect(result).toBe(false);
      jest.restoreAllMocks();
    });
  });

  describe('encodeUserId', () => {
    it('should encode user ID to base64url', () => {
      const userId = 'user123';
      const expectedEncoded = Buffer.from(userId, 'utf-8').toString('base64url');

      const result = TokenService.encodeUserId(userId);

      expect(result).toBe(expectedEncoded);
    });

    it('should handle empty user ID', () => {
      const userId = '';
      const expectedEncoded = Buffer.from(userId, 'utf-8').toString('base64url');

      const result = TokenService.encodeUserId(userId);

      expect(result).toBe(expectedEncoded);
    });

    it('produces a URL-safe encoded value', () => {
      const result = TokenService.encodeUserId('???');

      expect(result).toBe('Pz8_');
      expect(result).not.toContain('/');
      expect(result).not.toContain('+');
      expect(result).not.toContain('=');
    });
  });

  describe('decodeUserId', () => {
    it('should decode base64url encoded user ID', () => {
      const userId = 'user123';
      const encodedUserId = Buffer.from(userId, 'utf-8').toString('base64url');

      const result = TokenService.decodeUserId(encodedUserId);

      expect(result).toBe(userId);
    });

    it('should handle empty encoded ID', () => {
      const encodedUserId = Buffer.from('', 'utf-8').toString('base64url');

      const result = TokenService.decodeUserId(encodedUserId);

      expect(result).toBe('');
    });

    it('decodes URL-safe encoded IDs that would contain slash in base64', () => {
      expect(TokenService.decodeUserId('Pz8_')).toBe('???');
    });

    it('should handle invalid base64 gracefully', () => {
      const invalidEncodedId = 'invalid-base64!@#';
      
      // Buffer.from with base64 doesn't throw for invalid input, it just decodes what it can
      const result = TokenService.decodeUserId(invalidEncodedId);
      
      expect(typeof result).toBe('string');
    });
  });
});
