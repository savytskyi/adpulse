import { jest } from '@jest/globals';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { authenticate, optionalAuth } from '../../middleware/auth';
import { RefreshTokenSessionService } from '../../services/refreshTokenSessionService';

jest.mock('../../lib/database', () => ({
  user: {
    findUnique: jest.fn(),
  },
}));

import prisma from '../../lib/database';
const mockPrisma = prisma as jest.Mocked<typeof prisma>;

function sessionToken(userId: string, email: string) {
  return jwt.sign({ userId, email, tokenType: 'access', tokenVersion: 0, sessionId: 'session' }, 'test-secret');
}

describe('Auth Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    mockReq = {
      headers: {},
    };
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    mockNext = jest.fn();
    
    // Mock console.error to prevent noisy test output
    jest.spyOn(console, 'error').mockImplementation(() => {});
    
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret';
    jest.spyOn(RefreshTokenSessionService, 'isActiveDeviceSession').mockResolvedValue(true);
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
    jest.restoreAllMocks();
  });

  describe('authenticate', () => {
    it('should authenticate valid token successfully', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: userId },
      });
      expect(mockReq.user).toEqual(mockUser);
      expect(mockNext).toHaveBeenCalled();
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('requires an active device session for an access token', async () => {
      const user = { id: 'user123', email: 'test@example.com', isActive: true, tokenVersion: 0 };
      mockPrisma.user.findUnique.mockResolvedValue(user);
      mockReq.headers = { authorization: `Bearer ${jwt.sign({ userId: user.id, tokenType: 'access', tokenVersion: 0 }, 'test-secret')}` };
      await authenticate(mockReq as Request, mockRes as Response, mockNext);
      expect(mockRes.status).toHaveBeenLastCalledWith(401);
      expect(mockNext).not.toHaveBeenCalled();

      mockReq.headers = { authorization: `Bearer ${sessionToken(user.id, user.email)}` };
      jest.mocked(RefreshTokenSessionService.isActiveDeviceSession).mockResolvedValue(false);
      await authenticate(mockReq as Request, mockRes as Response, mockNext);
      expect(mockRes.status).toHaveBeenCalledTimes(2);
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request without authorization header', async () => {
      mockReq.headers = {};

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'No token provided' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request with invalid authorization format', async () => {
      mockReq.headers = { authorization: 'InvalidFormat token123' };

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'No token provided' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request with invalid JWT token', async () => {
      mockReq.headers = { authorization: 'Bearer invalid-token' };

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'Invalid token' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request when JWT_SECRET is not configured', async () => {
      delete process.env.JWT_SECRET;
      const token = 'any-token';
      mockReq.headers = { authorization: `Bearer ${token}` };

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'Internal server error' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request when user is not found', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'User not found or inactive' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request when user is inactive', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: false };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'User not found or inactive' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request when user status is inactive', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, isDeleted: false, status: 'INACTIVE', tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'User not found or inactive' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should reject request when user is deleted', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, isDeleted: true, tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'User not found or inactive' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should handle database errors gracefully', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockRejectedValue(new Error('Database error'));

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'Internal server error' });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should handle expired token', async () => {
      const expiredToken = jwt.sign(
        { userId: 'user123', email: 'test@example.com' },
        'test-secret',
        { expiresIn: '-1h' }
      );

      mockReq.headers = { authorization: `Bearer ${expiredToken}` };

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'Invalid token' });
      expect(mockNext).not.toHaveBeenCalled();
    });
  });

  describe('optionalAuth', () => {
    it('should authenticate valid token and set user', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toEqual(mockUser);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when no authorization header', async () => {
      mockReq.headers = {};

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('should continue without auth when authorization format is invalid', async () => {
      mockReq.headers = { authorization: 'InvalidFormat token123' };

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('should continue without auth when JWT_SECRET is not configured', async () => {
      delete process.env.JWT_SECRET;
      mockReq.headers = { authorization: 'Bearer some-token' };

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('should continue without auth when token is invalid', async () => {
      mockReq.headers = { authorization: 'Bearer invalid-token' };

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when user is not found', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when user is inactive', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: false };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when user status is inactive', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, isDeleted: false, status: 'INACTIVE', tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when user is deleted', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');
      const mockUser = { id: userId, email: 'test@example.com', isActive: true, isDeleted: true, tokenVersion: 0 };

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockResolvedValue(mockUser as any);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without auth when database query fails', async () => {
      const userId = 'user123';
      const token = sessionToken(userId, 'test@example.com');

      mockReq.headers = { authorization: `Bearer ${token}` };
      mockPrisma.user.findUnique.mockRejectedValue(new Error('Database error'));

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });
  });
});
