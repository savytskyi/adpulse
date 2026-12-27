import {Request, Response} from 'express';
import bcrypt from 'bcryptjs';
import type { User } from '../generated/prisma/client';
import prisma from '../lib/database';
import {BadRequestError, ConflictError, ForbiddenError, TooManyRequestsError, UnauthorizedError} from '../middleware/errorHandler';
import {EmailService} from '../services/emailService';
import { findUserByEmail, isEmailTaken } from '../services/userEmail';
import { assertSignInCapacity, checkSignInPassword, claimSignInAttempt, rememberSignIn } from '../services/signInThrottle';
import {TokenService} from '../services/tokenService';
import {AppleAuthService} from "../services/appleAuthService";
import {returnUserValues} from "./userController";
import {handleSocialAuth} from '../utils/socialAuthHelper';
import { captureObservabilityEvent, identifyUserInObservability } from '../lib/observability';
import { recordSignupTouch, trackLoginSuccess, trackSignupSuccess } from '../services/signupTracking';
import { logger } from '../lib/logger';
import { RefreshTokenSessionService } from '../services/refreshTokenSessionService';
import { clearRefreshTokenCookie, getRefreshTokenFromRequest, isAdminClientRequest, setRefreshTokenCookie } from '../utils/authCookies';
import { hasStaffAccess, isUserAccountActive } from '../utils/userAccountStatus';
import { workspaceService } from '../services/workspaceService';

const REGISTRATION_UNAVAILABLE_MESSAGE = 'Registration could not be completed';

function isUniqueConstraintError(error: unknown) {
  return typeof error === 'object'
    && error !== null
    && (error as { code?: unknown }).code === 'P2002';
}

async function createAuthSession(req: Request, res: Response, user: User) {
  if (isAdminClientRequest(req) && !hasStaffAccess(user)) {
    throw new ForbiddenError('Staff access is required');
  }

  const tokens = TokenService.generateTokens(user);
  await RefreshTokenSessionService.createSession(user.id, tokens.refresh);
  setRefreshTokenCookie(req, res, tokens.refresh);

  return {
    access: tokens.access,
  };
}

async function findUserFromRefreshToken(refreshTokenValue: string) {
  const refreshSession = await RefreshTokenSessionService.findValidSession(refreshTokenValue);

  if (!refreshSession) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: refreshSession.decoded.userId },
  });

  if (!isUserAccountActive(user)) {
    return null;
  }

  if (refreshSession.decoded.tokenVersion === undefined || refreshSession.decoded.tokenVersion !== user.tokenVersion) {
    return null;
  }

  return {
    session: refreshSession.session,
    user,
  };
}

async function findUserFromAccessToken(req: Request) {
  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith('Bearer ')) {
    return null;
  }

  try {
    const decoded = TokenService.verifyAccessToken(authorization.slice(7));
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
    });

    if (!isUserAccountActive(user)) {
      return null;
    }

    if (decoded.tokenVersion === undefined || decoded.tokenVersion !== user.tokenVersion) {
      return null;
    }

    return { user, sessionId: decoded.sessionId };
  } catch {
    return null;
  }
}

export const register = async (req: Request, res: Response): Promise<void> => {
  const {email, phoneNumber, name, password, attribution, attributionContext} = req.body;
  if (phoneNumber !== undefined) {
    throw new BadRequestError('Phone registration is not supported');
  }

  if (!email || !password) {
    throw new BadRequestError('Email and password are required');
  }

  let verificationEmailSent = false;
  const emailService = new EmailService();

  if (await isEmailTaken(email)) {
    throw new BadRequestError(REGISTRATION_UNAVAILABLE_MESSAGE);
  }

  emailService.ensureConfigured();

  const passwordHash = await bcrypt.hash(password, 12);

  let user: Awaited<ReturnType<typeof prisma.user.create>>;
  try {
    user = await prisma.user.create({
      data: {
        email,
        phoneNumber: null,
        name,
        passwordHash,
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new BadRequestError(REGISTRATION_UNAVAILABLE_MESSAGE);
    }

    throw error;
  }

  const workspace = await workspaceService.ensureDefaultWorkspace(user);
  await recordSignupTouch({ userId: user.id, workspaceId: workspace.id }, { attribution, attributionContext });

  try {
    await emailService.sendEmailSignupVerification(user);
    verificationEmailSent = true;
  } catch (error) {
    logger.warn('user_registration_verification_email_failed', {
      requestId: req.requestId,
      userId: user.id,
      email: user.email,
      error,
    });
  }

  // Generate tokens
  const tokens = await createAuthSession(req, res, user);

  res.status(201).json({
    user: returnUserValues(user),
    ...tokens,
  });

  trackSignupSuccess({
    userId: user.id,
    workspaceId: workspace.id,
    req,
    authMethod: 'password',
    verificationEmailSent,
  });
  trackLoginSuccess({
    userId: user.id,
    workspaceId: workspace.id,
    req,
    authMethod: 'password',
    isNewUser: true,
  });
  void captureObservabilityEvent({
    distinctId: user.id,
    event: 'user_registered',
    req,
    properties: {
      auth_method: 'password',
      has_email: Boolean(user.email),
      verification_email_sent: verificationEmailSent,
    },
  });

  logger.info('user_registered', {
    requestId: req.requestId,
    userId: user.id,
    hasEmail: Boolean(user.email),
    verificationEmailSent,
    attributionSource: attribution?.source || null,
  });
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const {email, password, attribution, attributionContext} = req.body;

  assertSignInCapacity();
  const attemptKey = await claimSignInAttempt(email, req.ip || '');
  if (!attemptKey) {
    throw new TooManyRequestsError('Too many failed sign-in attempts. Wait 5 minutes and try again.');
  }

  // The field also takes the phone number of an older account.
  const user = email.includes('@')
    ? await findUserByEmail(email)
    : await prisma.user.findFirst({ where: { phoneNumber: email } });

  if (!await checkSignInPassword(password, user?.passwordHash) || !user) {
    throw new UnauthorizedError('Invalid credentials');
  }

  if (!isUserAccountActive(user)) {
    throw new UnauthorizedError('User not found or inactive');
  }

  await rememberSignIn(email, req.ip || '', attemptKey);

  // Generate tokens
  const tokens = await createAuthSession(req, res, user);

  const workspace = await workspaceService.ensureDefaultWorkspace(user);
  await recordSignupTouch({ userId: user.id, workspaceId: workspace.id }, { attribution, attributionContext });

  res.json({
    user: returnUserValues(user),
    ...tokens,
  });

  trackLoginSuccess({
    userId: user.id,
    workspaceId: workspace.id,
    req,
    authMethod: 'password',
  });
  void captureObservabilityEvent({
    distinctId: user.id,
    event: 'user_logged_in',
    req,
    properties: {
      auth_method: 'password',
      email_verified: user.emailVerified,
    },
  });

  logger.info('user_logged_in', {
    requestId: req.requestId,
    userId: user.id,
  });
};

async function rejectRefreshToken(req: Request, res: Response, refreshTokenValue: string): Promise<never> {
  // Clearing the cookie here would erase the replacement that the winning request has just set.
  if (await RefreshTokenSessionService.wasJustRotated(refreshTokenValue)) {
    throw new ConflictError('Session was refreshed by another request');
  }

  clearRefreshTokenCookie(req, res);
  throw new UnauthorizedError('Invalid refresh token');
}

export const refreshToken = async (req: Request, res: Response): Promise<void> => {
  const refreshTokenValue = getRefreshTokenFromRequest(req);

  if (!refreshTokenValue) {
    clearRefreshTokenCookie(req, res);
    res.status(204).send();
    return;
  }

  const refreshSession = await findUserFromRefreshToken(refreshTokenValue);

  if (!refreshSession) {
    return rejectRefreshToken(req, res, refreshTokenValue);
  }

  if (isAdminClientRequest(req) && !hasStaffAccess(refreshSession.user)) {
    clearRefreshTokenCookie(req, res);
    await RefreshTokenSessionService.revokeSession(refreshSession.session.id);
    throw new ForbiddenError('Staff access is required');
  }

  const tokens = TokenService.generateTokens(refreshSession.user);
  const rotated = await RefreshTokenSessionService.rotateSession(
    refreshSession.session.id,
    refreshSession.user.id,
    tokens.refresh,
  );

  if (!rotated) {
    return rejectRefreshToken(req, res, refreshTokenValue);
  }

  setRefreshTokenCookie(req, res, tokens.refresh);
  res.json({ access: tokens.access });
};

export const logout = async (req: Request, res: Response): Promise<void> => {
  const access = await findUserFromAccessToken(req);
  const refreshValue = getRefreshTokenFromRequest(req);
  const refresh = refreshValue && !access?.sessionId ? await findUserFromRefreshToken(refreshValue) : null;
  const device = access?.sessionId
    ? { userId: access.user.id, sessionId: access.sessionId }
    : refresh && (!access || access.user.id === refresh.user.id)
      ? { userId: refresh.user.id, sessionId: refresh.session.id }
      : null;

  if (device) {
    await RefreshTokenSessionService.revokeDeviceSession(device.userId, device.sessionId);
    void captureObservabilityEvent({ distinctId: device.userId, event: 'user_logged_out', req });
  }

  clearRefreshTokenCookie(req, res);
  res.status(204).send();
};

export const logoutEverywhere = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } }),
    prisma.refreshTokenSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  clearRefreshTokenCookie(req, res);
  res.status(204).send();
};

export const googleAuth = async (req: Request, res: Response): Promise<void> => {
  await handleSocialAuth(req, res, 'google');
};

export const appleAuth = async (req: Request, res: Response): Promise<void> => {
  await handleSocialAuth(req, res, 'apple');
};

export const appleWebCallback = async (req: Request, res: Response): Promise<void> => {
  const {code, state} = req.body;
  const idToken =
    req.body.idToken ||
    req.body.id_token ||
    (req.query && (req.query.idToken || req.query.id_token));

  if (!idToken) {
    throw new UnauthorizedError('Token validation failed');
  }

  const appleService = new AppleAuthService();
  const userData = await appleService.validateWebToken(idToken, code);

  if (!userData) {
    throw new UnauthorizedError('Token validation failed');
  }

  // For Android deep link redirect
  if (state && state.startsWith('android:')) {
    const packageId = process.env.APPLE_APP_ID?.trim();

    if (!packageId) {
      throw new Error('APPLE_APP_ID is not configured for Android Apple callback');
    }

    const params = new URLSearchParams({
      id_token: idToken,
      code: code || '',
    });

    const redirectUrl = `intent://callback?${params.toString()}#Intent;package=${packageId};scheme=signinwithapple;end`;

    res.redirect(302, redirectUrl);
    return;
  }

  // Return token data for web
  res.json({
    id_token: idToken,
    code: code || '',
  });
};

export const facebookAuth = async (req: Request, res: Response): Promise<void> => {
  await handleSocialAuth(req, res, 'facebook');
};

export const passwordResetRequest = async (req: Request, res: Response): Promise<void> => {
  const {email} = req.body;
  const emailService = new EmailService();

  emailService.ensureConfigured();

  const user = await findUserByEmail(email);

  // Always return success for security (don't reveal if email exists)
  if (user) {
    await emailService.sendPasswordResetEmail(user);
  }

  res.json({message: 'Password reset email has been sent'});
};

export const passwordResetConfirm = async (req: Request, res: Response): Promise<void> => {
  const {uidb64, token} = req.params;
  const {password} = req.body;

  const userId = TokenService.decodeUserId(uidb64);
  if (!userId) {
    throw new BadRequestError('Invalid reset link');
  }

  const user = await prisma.user.findUnique({where: {id: userId}});
  if (!user) {
    throw new BadRequestError('Invalid reset link');
  }

  const isValidToken = TokenService.verifyPasswordResetToken(token, user);
  if (!isValidToken) {
    throw new BadRequestError('Invalid or expired reset link');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.update({
    where: {id: userId},
    data: {
      passwordHash,
      tokenVersion: { increment: 1 },
    },
  });
  // A way in for the owner of the mailbox while strangers use up the attempts of the account.
  if (user.email) await rememberSignIn(user.email, req.ip || '');

  res.json({message: 'Password has been reset successfully'});

  void captureObservabilityEvent({
    distinctId: userId,
    event: 'password_reset_completed',
    req,
  });
};

export const verifyEmail = async (req: Request, res: Response): Promise<void> => {
  const {token} = req.query;

  if (!token || typeof token !== 'string') {
    throw new BadRequestError('Invalid verification token');
  }

  // Find the verification record
  const verification = await prisma.emailVerification.findFirst({
    where: {
      token,
      isUsed: false,
      expiresAt: {gt: new Date()},
    },
  });

  if (!verification) {
    throw new BadRequestError('Invalid or expired verification token');
  }

  // Update user's email verification status
  const user = await prisma.user.update({
    where: {id: verification.userId},
    data: {
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  // Mark verification as used
  await prisma.emailVerification.update({
    where: {id: verification.id},
    data: {isUsed: true},
  });

  // Return HTML for browsers or JSON for API clients
  const preferredType = req.accepts(['json', 'html']);

  if (preferredType !== 'json') {
    // Return a simple HTML page for web browsers
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Email Verified</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          body {
            font-family: Arial, sans-serif;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            margin: 0;
            background-color: #f5f5f5;
          }
          .container {
            text-align: center;
            padding: 40px;
            background-color: white;
            border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
            max-width: 400px;
          }
          .success-icon {
            color: #4CAF50;
            font-size: 64px;
            margin-bottom: 20px;
          }
          h1 {
            color: #333;
            margin-bottom: 10px;
          }
          p {
            color: #666;
            line-height: 1.5;
          }
          .button {
            display: inline-block;
            margin-top: 20px;
            padding: 12px 24px;
            background-color: #4361EE;
            color: white;
            text-decoration: none;
            border-radius: 6px;
            transition: background-color 0.3s;
          }
          .button:hover {
            background-color: #3F37C9;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="success-icon">✓</div>
          <h1>Email Verified!</h1>
          <p>Your email has been successfully verified. You can now close this window and return to the app.</p>
          <a href="${process.env.FRONTEND_URL || '/'}" class="button">Go to App</a>
        </div>
      </body>
      </html>
    `);
  } else {
    // Return JSON for mobile app
    res.json({
      success: true,
      message: 'Email verified successfully',
      user: returnUserValues(user),
    });
  }

  void identifyUserInObservability(user);
  void captureObservabilityEvent({
    distinctId: user.id,
    event: 'email_verified',
    req,
  });
};

export const resendVerificationEmail = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const user = req.user!;

  if (!user.email) {
    throw new BadRequestError('No email address associated with this account');
  }

  if (user.emailVerified) {
    throw new BadRequestError('Email is already verified');
  }

  // Check if there's a recent verification email sent (within last 5 minutes)
  const recentVerification = await prisma.emailVerification.findFirst({
    where: {
      userId,
      email: user.email,
      createdAt: {gt: new Date(Date.now() - 5 * 60 * 1000)}, // 5 minutes ago
    },
  });

  if (recentVerification) {
    throw new BadRequestError('Verification email was sent recently. Please wait a few minutes before requesting another one.');
  }

  // Send new verification email
  const emailService = new EmailService();
  await emailService.sendEmailSignupVerification(user);

  res.json({
    message: 'Verification email sent successfully',
    email: user.email,
  });

  void captureObservabilityEvent({
    distinctId: userId,
    event: 'verification_email_resent',
    req,
    properties: {
      email: user.email,
    },
  });
};

export const checkEmailVerificationStatus = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;

  res.json({
    emailVerified: user.emailVerified,
    emailVerifiedAt: user.emailVerifiedAt,
    email: user.email,
  });
};
