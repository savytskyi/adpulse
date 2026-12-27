import { jest } from '@jest/globals';
import prisma from '../../lib/database';
import { RefreshTokenSessionService } from '../../services/refreshTokenSessionService';
import { TokenService } from '../../services/tokenService';

jest.mock('../../lib/database', () => ({
  $transaction: jest.fn(),
  refreshTokenSession: {
    create: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
}));

jest.mock('../../services/tokenService', () => ({
  TokenService: {
    verifyRefreshToken: jest.fn(),
    hashRefreshToken: jest.fn(),
    matchesRefreshTokenHash: jest.fn(),
  },
}));

const mockPrisma = prisma as jest.Mocked<typeof prisma>;
const mockTokenService = TokenService as jest.Mocked<typeof TokenService>;

describe('RefreshTokenSessionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback({ refreshTokenSession: mockPrisma.refreshTokenSession })
    );
  });

  describe('createSession', () => {
    it('stores the verified session id, hashed token, and token expiry', async () => {
      const exp = Math.floor((Date.now() + 86_400_000) / 1000);
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
        exp,
        tokenType: 'refresh',
      } as any);
      mockTokenService.hashRefreshToken.mockReturnValue('hashed-refresh-token');

      await RefreshTokenSessionService.createSession('user-1', 'refresh-token');

      expect(mockPrisma.refreshTokenSession.create).toHaveBeenCalledWith({
        data: {
          id: 'session-1',
          userId: 'user-1',
          tokenHash: 'hashed-refresh-token',
          expiresAt: new Date(exp * 1000),
        },
      });
    });

    it('rejects refresh tokens that do not contain a session id and expiry', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        tokenType: 'refresh',
      } as any);

      await expect(
        RefreshTokenSessionService.createSession('user-1', 'refresh-token')
      ).rejects.toThrow('Invalid refresh token payload');

      expect(mockPrisma.refreshTokenSession.create).not.toHaveBeenCalled();
    });
  });

  describe('findValidSession', () => {
    it('returns the session when the token matches an active stored session', async () => {
      const expiresAt = new Date(Date.now() + 60_000);
      const decoded = {
        userId: 'user-1',
        sessionId: 'session-1',
        tokenType: 'refresh',
        tokenVersion: 2,
      };
      const session = {
        id: 'session-1',
        userId: 'user-1',
        tokenHash: 'hashed-token',
        expiresAt,
        lastUsedAt: null,
        revokedAt: null,
        replacedBySessionId: null,
      };

      mockTokenService.verifyRefreshToken.mockReturnValue(decoded as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue(session as never);
      mockTokenService.matchesRefreshTokenHash.mockReturnValue(true);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toEqual({
        decoded,
        session,
      });
    });

    it('returns null when the token cannot be verified', async () => {
      mockTokenService.verifyRefreshToken.mockImplementation(() => {
        throw new Error('Invalid refresh token');
      });

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockPrisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
    });

    it('returns null when the verified token does not contain a session id', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        tokenType: 'refresh',
      } as any);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockPrisma.refreshTokenSession.findUnique).not.toHaveBeenCalled();
    });

    it('returns null when no stored session exists for the verified session id', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
      } as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue(null as never);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockPrisma.refreshTokenSession.findUnique).toHaveBeenCalledWith({
        where: { id: 'session-1' },
      });
      expect(mockTokenService.matchesRefreshTokenHash).not.toHaveBeenCalled();
    });

    it('returns null when the stored session is revoked', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
      } as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue({
        id: 'session-1',
        userId: 'user-1',
        tokenHash: 'hashed-token',
        expiresAt: new Date(Date.now() + 60_000),
        lastUsedAt: null,
        revokedAt: new Date(),
        replacedBySessionId: 'session-2',
      } as never);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockTokenService.matchesRefreshTokenHash).not.toHaveBeenCalled();
    });

    it('returns null when the stored session belongs to another user', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
      } as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue({
        id: 'session-1',
        userId: 'user-2',
        tokenHash: 'hashed-token',
        expiresAt: new Date(Date.now() + 60_000),
        lastUsedAt: null,
        revokedAt: null,
        replacedBySessionId: null,
      } as never);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockTokenService.matchesRefreshTokenHash).not.toHaveBeenCalled();
    });

    it('returns null when the stored session has expired', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
      } as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue({
        id: 'session-1',
        userId: 'user-1',
        tokenHash: 'hashed-token',
        expiresAt: new Date(Date.now() - 1),
        lastUsedAt: null,
        revokedAt: null,
        replacedBySessionId: null,
      } as never);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockTokenService.matchesRefreshTokenHash).not.toHaveBeenCalled();
    });

    it('returns null when the presented refresh token does not match the stored hash', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-1',
      } as any);
      mockPrisma.refreshTokenSession.findUnique.mockResolvedValue({
        id: 'session-1',
        userId: 'user-1',
        tokenHash: 'hashed-token',
        expiresAt: new Date(Date.now() + 60_000),
        lastUsedAt: null,
        revokedAt: null,
        replacedBySessionId: null,
      } as never);
      mockTokenService.matchesRefreshTokenHash.mockReturnValue(false);

      await expect(RefreshTokenSessionService.findValidSession('refresh-token')).resolves.toBeNull();
      expect(mockTokenService.matchesRefreshTokenHash).toHaveBeenCalledWith('refresh-token', 'hashed-token');
    });
  });

  describe('rotateSession', () => {
    it('rotates the session exactly once for a valid session', async () => {
      const futureExp = Math.floor((Date.now() + 60_000) / 1000);

      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-2',
        exp: futureExp,
        tokenType: 'refresh',
      } as any);
      mockTokenService.hashRefreshToken.mockReturnValue('next-hash');
      mockPrisma.refreshTokenSession.updateMany.mockResolvedValue({ count: 1 } as never);
      mockPrisma.refreshTokenSession.create.mockResolvedValue({ id: 'session-2' } as never);

      await expect(
        RefreshTokenSessionService.rotateSession('session-1', 'user-1', 'next-refresh-token')
      ).resolves.toBe(true);

      expect(mockPrisma.refreshTokenSession.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'session-1',
            userId: 'user-1',
            revokedAt: null,
          }),
          data: expect.objectContaining({
            replacedBySessionId: 'session-2',
          }),
        })
      );
      expect(mockPrisma.refreshTokenSession.create).toHaveBeenCalledWith({
        data: {
          id: 'session-2',
          userId: 'user-1',
          tokenHash: 'next-hash',
          expiresAt: new Date(futureExp * 1000),
        },
      });
    });

    it('returns false when the current session was already rotated or revoked', async () => {
      const futureExp = Math.floor((Date.now() + 60_000) / 1000);

      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-2',
        exp: futureExp,
        tokenType: 'refresh',
      } as any);
      mockTokenService.hashRefreshToken.mockReturnValue('next-hash');
      mockPrisma.refreshTokenSession.updateMany.mockResolvedValue({ count: 0 } as never);

      await expect(
        RefreshTokenSessionService.rotateSession('session-1', 'user-1', 'next-refresh-token')
      ).resolves.toBe(false);

      expect(mockPrisma.refreshTokenSession.create).not.toHaveBeenCalled();
    });

    it('rejects rotation when the next refresh token payload cannot create a persisted session', async () => {
      mockTokenService.verifyRefreshToken.mockReturnValue({
        userId: 'user-1',
        sessionId: 'session-2',
        tokenType: 'refresh',
      } as any);

      await expect(
        RefreshTokenSessionService.rotateSession('session-1', 'user-1', 'next-refresh-token')
      ).rejects.toThrow('Invalid refresh token payload');

      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockPrisma.refreshTokenSession.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('revocation', () => {
    it('revokes all active sessions for a user', async () => {
      await RefreshTokenSessionService.revokeUserSessions('user-1');

      expect(mockPrisma.refreshTokenSession.updateMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          revokedAt: null,
        },
        data: {
          revokedAt: expect.any(Date),
        },
      });
    });

    it('revokes one active session by id', async () => {
      await RefreshTokenSessionService.revokeSession('session-1');

      expect(mockPrisma.refreshTokenSession.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'session-1',
          revokedAt: null,
        },
        data: {
          revokedAt: expect.any(Date),
        },
      });
    });
  });
});
