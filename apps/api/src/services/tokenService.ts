import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { User } from '../generated/prisma/client';
import { JWTPayload } from '../types';

type SessionUser = Pick<User, 'id' | 'email' | 'tokenVersion'>;

export class TokenService {
  private static readonly ACCESS_TOKEN_EXPIRES_IN = '1h';
  private static readonly REFRESH_TOKEN_EXPIRES_IN = '14d';
  private static readonly EMAIL_PREFERENCE_TOKEN_EXPIRES_IN = '180d';

  private static getAccessSecret(): string {
    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET not configured');
    }
    return process.env.JWT_SECRET;
  }

  private static getRefreshSecret(): string {
    if (!process.env.REFRESH_TOKEN_SECRET) {
      throw new Error('REFRESH_TOKEN_SECRET not configured');
    }
    return process.env.REFRESH_TOKEN_SECRET;
  }

  static generateTokens(user: SessionUser, refreshSessionId: string = crypto.randomUUID()) {
    const accessSecret = this.getAccessSecret();
    const refreshSecret = this.getRefreshSecret();

    const payload = {
      userId: user.id,
      email: user.email,
      tokenType: 'access' as const,
      sessionId: refreshSessionId,
      tokenVersion: user.tokenVersion ?? 0,
    };

    const access = jwt.sign(payload, accessSecret, {
      expiresIn: this.ACCESS_TOKEN_EXPIRES_IN,
    });

    const refresh = jwt.sign(
      {
        userId: user.id,
        email: user.email,
        tokenType: 'refresh' as const,
        tokenVersion: user.tokenVersion ?? 0,
        sessionId: refreshSessionId,
      },
      refreshSecret,
      {
        expiresIn: this.REFRESH_TOKEN_EXPIRES_IN,
      }
    );

    return {
      access,
      refresh,
    };
  }

  static verifyToken(token: string, expectedType: 'access' | 'refresh' = 'access') {
    return expectedType === 'access'
      ? this.verifyAccessToken(token)
      : this.verifyRefreshToken(token);
  }

  static verifyAccessToken(token: string): JWTPayload {
    const decoded = jwt.verify(token, this.getAccessSecret()) as JWTPayload;
    if (decoded.tokenType !== 'access') {
      throw new Error('Invalid token type');
    }
    return decoded;
  }

  static verifyRefreshToken(token: string): JWTPayload {
    const decoded = jwt.verify(token, this.getRefreshSecret()) as JWTPayload;
    if (decoded.tokenType !== 'refresh') {
      throw new Error('Invalid token type');
    }
    if (!decoded.sessionId) {
      throw new Error('Invalid refresh token payload');
    }
    return decoded;
  }

  static generateEmailPreferenceToken(input: {
    userId: string;
    workspaceId: string;
    email: string;
    preference: 'report_delivery_email';
  }) {
    return jwt.sign(
      {
        userId: input.userId,
        workspaceId: input.workspaceId,
        email: input.email,
        tokenType: 'email-preference' as const,
        preference: input.preference,
      },
      this.getAccessSecret(),
      {
        expiresIn: this.EMAIL_PREFERENCE_TOKEN_EXPIRES_IN,
      },
    );
  }

  static verifyEmailPreferenceToken(token: string) {
    const decoded = jwt.verify(token, this.getAccessSecret()) as JWTPayload;

    if (decoded.tokenType !== 'email-preference' || decoded.preference !== 'report_delivery_email') {
      throw new Error('Invalid email preference token');
    }

    if (!decoded.userId || !decoded.workspaceId || !decoded.email) {
      throw new Error('Invalid email preference token payload');
    }

    return {
      userId: decoded.userId,
      workspaceId: decoded.workspaceId,
      email: decoded.email,
      preference: decoded.preference,
    } as const;
  }

  static hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  static matchesRefreshTokenHash(token: string, tokenHash: string): boolean {
    const providedHash = this.hashRefreshToken(token);
    const providedHashBuffer = Buffer.from(providedHash);
    const tokenHashBuffer = Buffer.from(tokenHash);

    if (providedHashBuffer.length !== tokenHashBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(
      providedHashBuffer,
      tokenHashBuffer
    );
  }

  static generatePasswordResetToken(user: User): string {
    const secret = this.getAccessSecret();
    const timestamp = Date.now();
    const data = `${user.id}:${timestamp}:${user.passwordHash || ''}`;
    const signature = crypto
      .createHmac('sha256', secret)
      .update(data)
      .digest('hex');
    return `${timestamp}.${signature}`;
  }

  static verifyPasswordResetToken(
    token: string,
    user: User,
    expiryMs: number = 60 * 60 * 1000
  ): boolean {
    const [timestampStr, signature] = token.split('.');
    if (!timestampStr || !signature) {
      return false;
    }

    const timestamp = Number(timestampStr);
    if (!Number.isFinite(timestamp)) {
      return false;
    }

    if (Date.now() - timestamp > expiryMs) {
      return false;
    }

    const secret = this.getAccessSecret();
    const data = `${user.id}:${timestamp}:${user.passwordHash || ''}`;
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(data)
      .digest('hex');

    const providedSignatureBuffer = Buffer.from(signature);
    const expectedSignatureBuffer = Buffer.from(expectedSignature);
    if (providedSignatureBuffer.length !== expectedSignatureBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(
      providedSignatureBuffer,
      expectedSignatureBuffer
    );
  }

  static encodeUserId(userId: string): string {
    return Buffer.from(userId, 'utf-8').toString('base64url');
  }

  static decodeUserId(encodedId: string): string {
    return Buffer.from(encodedId, 'base64url').toString('utf-8');
  }
}
