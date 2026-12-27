import type { Prisma } from '../generated/prisma/client';
import prisma from '../lib/database';
import { TokenService } from './tokenService';

/** How long after a rotation a request that carried the old token still counts as a parallel one. */
const PARALLEL_ROTATION_WINDOW_MS = 30_000;

function buildSessionPayload(userId: string, refreshToken: string): Prisma.RefreshTokenSessionUncheckedCreateInput {
  const decoded = TokenService.verifyRefreshToken(refreshToken);

  if (!decoded.sessionId || !decoded.exp) {
    throw new Error('Invalid refresh token payload');
  }

  return {
    id: decoded.sessionId,
    userId,
    tokenHash: TokenService.hashRefreshToken(refreshToken),
    expiresAt: new Date(decoded.exp * 1000),
  };
}

export class RefreshTokenSessionService {
  static async createSession(userId: string, refreshToken: string): Promise<void> {
    await prisma.refreshTokenSession.create({
      data: buildSessionPayload(userId, refreshToken),
    });
  }

  static async findValidSession(refreshToken: string) {
    let decoded;

    try {
      decoded = TokenService.verifyRefreshToken(refreshToken);
    } catch {
      return null;
    }

    if (!decoded.sessionId) {
      return null;
    }

    const session = await prisma.refreshTokenSession.findUnique({
      where: { id: decoded.sessionId },
    });

    if (!session) {
      return null;
    }

    if (session.userId !== decoded.userId || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    if (!TokenService.matchesRefreshTokenHash(refreshToken, session.tokenHash)) {
      return null;
    }

    return {
      decoded,
      session,
    };
  }

  static async rotateSession(currentSessionId: string, userId: string, refreshToken: string): Promise<boolean> {
    const nextSession = buildSessionPayload(userId, refreshToken);
    const now = new Date();

    return prisma.$transaction(async (tx) => {
      const updated = await tx.refreshTokenSession.updateMany({
        where: {
          id: currentSessionId,
          userId,
          revokedAt: null,
          expiresAt: {
            gt: now,
          },
        },
        data: {
          lastUsedAt: now,
          revokedAt: now,
          replacedBySessionId: nextSession.id,
        },
      });

      if (updated.count !== 1) {
        return false;
      }

      await tx.refreshTokenSession.create({
        data: nextSession,
      });

      return true;
    });
  }

  /**
   * True when another request, usually from a second tab, has just exchanged this token. The token stays
   * unusable. The answer only tells the caller that the browser may already hold its replacement.
   */
  static async wasJustRotated(refreshToken: string): Promise<boolean> {
    let decoded;

    try {
      decoded = TokenService.verifyRefreshToken(refreshToken);
    } catch {
      return false;
    }

    const session = decoded.sessionId
      ? await prisma.refreshTokenSession.findUnique({ where: { id: decoded.sessionId } })
      : null;

    if (!(session?.replacedBySessionId && session.revokedAt
      && session.userId === decoded.userId
      && Date.now() - session.revokedAt.getTime() <= PARALLEL_ROTATION_WINDOW_MS
      && TokenService.matchesRefreshTokenHash(refreshToken, session.tokenHash))) return false;
    return this.isActiveDeviceSession(decoded.userId, session.replacedBySessionId);
  }

  /** Follow rotations that took place while the access token was still valid. */
  static async isActiveDeviceSession(userId: string, sessionId: string) {
    const [result] = await prisma.$queryRaw<Array<{ active: boolean }>>`
      WITH RECURSIVE device AS (
        SELECT "id", "revokedAt", "expiresAt", "replacedBySessionId" FROM "RefreshTokenSession"
        WHERE "id" = ${sessionId} AND "userId" = ${userId}
        UNION
        SELECT next."id", next."revokedAt", next."expiresAt", next."replacedBySessionId"
        FROM device JOIN "RefreshTokenSession" next ON next."id" = device."replacedBySessionId"
        WHERE next."userId" = ${userId}
      )
      SELECT EXISTS (SELECT 1 FROM device WHERE "revokedAt" IS NULL AND "expiresAt" > ${new Date()}) AS active
    `;
    return result?.active === true;
  }

  /** If rotation wins the write, follow its committed successor and revoke there. */
  static async revokeDeviceSession(userId: string, sessionId: string) {
    let id: string | null = sessionId;
    while (id) {
      const updated = await prisma.refreshTokenSession.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (updated.count) return;
      const previous: { replacedBySessionId: string | null } | null = await prisma.refreshTokenSession.findUnique({
        where: { id, userId },
        select: { replacedBySessionId: true },
      });
      id = previous?.replacedBySessionId ?? null;
    }
  }

  static async revokeUserSessions(userId: string): Promise<void> {
    await prisma.refreshTokenSession.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  static async revokeSession(sessionId: string): Promise<void> {
    await prisma.refreshTokenSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}
