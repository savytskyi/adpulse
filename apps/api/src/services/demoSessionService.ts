import { randomUUID } from 'node:crypto';
import prisma from '../lib/database';
import { NotFoundError } from '../middleware/errorHandler';
import { isSyntheticReportingEnabled } from '../modules/adPulse/syntheticData/syntheticData';
import { TokenService } from './tokenService';

const SESSION_MS = 60 * 60 * 1000;

/**
 * A session for an anonymous visitor of a demo, as one of its invented people. Nobody signs in, so there is no password,
 * and there is no refresh token and no cookie either: the session ends after an hour, and the visitor gets another one.
 * It works only where synthetic accounts report. The caller decides which people a visitor may be.
 */
export async function issueDemoSession(userId: string): Promise<{ access: string }> {
  if (!isSyntheticReportingEnabled()) throw new Error('Only a demo with synthetic data can issue a session without a sign-in');
  const user = await prisma.user.findFirst({ where: { id: userId, isActive: true, isDeleted: false, isStaff: false }, select: { id: true, email: true, tokenVersion: true } });
  if (!user) throw new NotFoundError('This demo has no such person');
  const id = randomUUID();
  // The refresh token exists only as the digest that the table needs.
  const { access, refresh } = TokenService.generateTokens(user, id);
  await prisma.refreshTokenSession.create({ data: { id, userId: user.id, tokenHash: TokenService.hashRefreshToken(refresh), expiresAt: new Date(Date.now() + SESSION_MS) } });
  return { access };
}
