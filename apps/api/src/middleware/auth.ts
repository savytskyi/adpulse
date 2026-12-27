import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/database';
import { JWTPayload } from '../types';
import { RefreshTokenSessionService } from '../services/refreshTokenSessionService';
import { TokenService } from '../services/tokenService';
import { ForbiddenError } from './errorHandler';
import { hasStaffAccess, isUserAccountActive } from '../utils/userAccountStatus';

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }

  const token = authHeader.substring(7); // Remove 'Bearer ' prefix

  let decoded: JWTPayload;
  try {
    decoded = TokenService.verifyAccessToken(token) as JWTPayload;
  } catch (error) {
    if (error instanceof Error && error.message.includes('JWT_SECRET')) {
      res.status(500).json({ error: 'Internal server error' });
      return;
    }
    res.status(401).json({ error: 'Invalid token' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
    });

    if (!isUserAccountActive(user)) {
      res.status(401).json({ error: 'User not found or inactive' });
      return;
    }

    if (decoded.tokenVersion === undefined || decoded.tokenVersion !== user.tokenVersion
      || !decoded.sessionId || !await RefreshTokenSessionService.isActiveDeviceSession(user.id, decoded.sessionId)) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const optionalAuth = async (req: Request, _: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(); // Continue without authentication
    }

    const token = authHeader.substring(7);

    let decoded: JWTPayload;
    try {
      decoded = TokenService.verifyAccessToken(token) as JWTPayload;
    } catch (_error) {
      return next(); // Ignore auth errors for optional auth
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
    });

    if (isUserAccountActive(user) && decoded.tokenVersion !== undefined && decoded.tokenVersion === user.tokenVersion
      && decoded.sessionId && await RefreshTokenSessionService.isActiveDeviceSession(user.id, decoded.sessionId)) {
      req.user = user;
    }

    next();
  } catch (_error) {
    next();
  }
};

export const requireStaffAccess = (req: Request, _res: Response, next: NextFunction) => {
  const user = req.user;

  if (!hasStaffAccess(user)) {
    next(new ForbiddenError('Staff access is required'));
    return;
  }

  next();
};
