import {Request, Response} from 'express';
import type { Prisma } from '../generated/prisma/client';
import prisma from '../lib/database';
import {ForbiddenError, UnauthorizedError} from '../middleware/errorHandler';
import {TokenService} from '../services/tokenService';
import {GoogleAuthService} from '../services/googleAuthService';
import {AppleAuthService} from '../services/appleAuthService';
import {FacebookAuthService} from '../services/facebookAuthService';
import {returnUserValues} from '../controllers/userController';
import { captureObservabilityEvent } from '../lib/observability';
import { recordSignupTouch, trackLoginSuccess, trackSignupSuccess } from '../services/signupTracking';
import { RefreshTokenSessionService } from '../services/refreshTokenSessionService';
import { isAdminClientRequest, setRefreshTokenCookie } from './authCookies';
import { hasStaffAccess, isUserAccountActive } from './userAccountStatus';
import { workspaceService } from '../services/workspaceService';

interface SocialUserData {
  email?: string;
  name?: string;
  profilePhotoUrl?: string;
  googleId?: string;
  appleId?: string;
  facebookId?: string;
  emailVerified?: boolean;
}

type SocialProvider = 'google' | 'apple' | 'facebook';

interface SocialAuthConfig {
  provider: SocialProvider;
  idField: 'googleId' | 'appleId' | 'facebookId';
  defaultName: string;
  includeProfilePhoto?: boolean;
}

const PROVIDER_CONFIGS: Record<SocialProvider, SocialAuthConfig> = {
  google: {
    provider: 'google',
    idField: 'googleId',
    defaultName: 'Google User',
    includeProfilePhoto: true,
  },
  apple: {
    provider: 'apple',
    idField: 'appleId',
    defaultName: 'Apple User',
    includeProfilePhoto: false,
  },
  facebook: {
    provider: 'facebook',
    idField: 'facebookId',
    defaultName: 'Facebook User',
    includeProfilePhoto: true,
  },
};

async function validateSocialToken(
  provider: SocialProvider,
  authToken: string,
  name?: string
): Promise<SocialUserData | null> {
  switch (provider) {
    case 'google': {
      const googleService = new GoogleAuthService();
      return await googleService.validateToken(authToken);
    }
    case 'apple': {
      const appleService = new AppleAuthService();
      return await appleService.validateToken(authToken, name);
    }
    case 'facebook': {
      const facebookService = new FacebookAuthService();
      return await facebookService.validateToken(authToken);
    }
    default:
      return null;
  }
}

async function findOrLinkExistingUser(
  userData: SocialUserData,
  config: SocialAuthConfig,
  name?: string
) {
  const socialId = userData[config.idField];
  if (!socialId) return null;

  // Check if user exists with this social ID
  let user = await prisma.user.findUnique({
    where: config.idField === 'googleId' ? {googleId: socialId} :
           config.idField === 'appleId' ? {appleId: socialId} :
           {facebookId: socialId},
  });

  if (user && !isUserAccountActive(user)) {
    throw new UnauthorizedError('User not found or inactive');
  }

  // If not found and email exists, try to link existing email user
  if (!user && userData.email) {
    user = await prisma.user.findUnique({
      where: {email: userData.email},
    });

    if (user) {
      if (!isUserAccountActive(user)) {
        throw new UnauthorizedError('User not found or inactive');
      }

      if (!userData.emailVerified) {
        throw new UnauthorizedError('Provider email must be verified before linking accounts');
      }

      // Link social account to existing user
      const updateData: Prisma.UserUpdateInput = {};

      // Set the appropriate social ID field
      if (config.idField === 'googleId') {
        updateData.googleId = socialId;
      } else if (config.idField === 'appleId') {
        updateData.appleId = socialId;
      } else {
        updateData.facebookId = socialId;
      }

      // Handle provider-specific linking logic
      if (config.provider === 'google' || config.provider === 'facebook') {
        updateData.profilePhotoUrl = user.profilePhotoUrl || userData.profilePhotoUrl;
      }
      if (config.provider === 'apple' && name) {
        updateData.name = user.name || name;
      }
      if (userData.emailVerified && userData.email && user.email === userData.email && !user.emailVerified) {
        updateData.emailVerified = true;
        updateData.emailVerifiedAt = new Date();
      }

      user = await prisma.user.update({
        where: {id: user.id},
        data: updateData,
      });
    }
  }

  return user;
}

async function createNewSocialUser(
  userData: SocialUserData,
  config: SocialAuthConfig,
  name?: string
) {
  const socialId = userData[config.idField];
  if (!socialId) return null;

  const createData: Prisma.UserCreateInput = {
    email: userData.email || null,
    name: config.provider === 'apple' ? 
      (name || userData.name || config.defaultName) : 
      (userData.name || config.defaultName),
  };

  if (userData.emailVerified && userData.email) {
    createData.emailVerified = true;
    createData.emailVerifiedAt = new Date();
  }

  // Set the appropriate social ID field
  if (config.idField === 'googleId') {
    createData.googleId = socialId;
  } else if (config.idField === 'appleId') {
    createData.appleId = socialId;
  } else {
    createData.facebookId = socialId;
  }

  if (config.includeProfilePhoto && userData.profilePhotoUrl) {
    createData.profilePhotoUrl = userData.profilePhotoUrl;
  }

  return await prisma.user.create({data: createData});
}

export async function handleSocialAuth(
  req: Request,
  res: Response,
  provider: SocialProvider
): Promise<void> {
  const {authToken, name, attribution, attributionContext} = req.body;
  const config = PROVIDER_CONFIGS[provider];

  // Validate token with provider service
  const userData = await validateSocialToken(provider, authToken, name);

  if (!userData) {
    throw new UnauthorizedError('Token validation failed');
  }

  // Try to find or link existing user
  let user = await findOrLinkExistingUser(userData, config, name);
  let isNewUser = false;

  // Create new user if not found
  if (!user) {
    user = await createNewSocialUser(userData, config, name);
    isNewUser = true;
  }

  if (!user) {
    throw new UnauthorizedError('Failed to create or find user');
  }

  if (isAdminClientRequest(req) && !hasStaffAccess(user)) {
    throw new ForbiddenError('Staff access is required');
  }

  const workspace = await workspaceService.ensureDefaultWorkspace(user);
  await recordSignupTouch({ userId: user.id, workspaceId: workspace.id }, { attribution, attributionContext });

  const tokens = TokenService.generateTokens(user);
  await RefreshTokenSessionService.createSession(user.id, tokens.refresh);
  setRefreshTokenCookie(req, res, tokens.refresh);

  res.json({
    user: returnUserValues(user),
    isNewUser,
    access: tokens.access,
  });

  if (isNewUser) {
    trackSignupSuccess({
      userId: user.id,
      workspaceId: workspace.id,
      req,
      authMethod: provider,
    });
  }
  trackLoginSuccess({
    userId: user.id,
    workspaceId: workspace.id,
    req,
    authMethod: provider,
    isNewUser,
  });
  void captureObservabilityEvent({
    distinctId: user.id,
    event: isNewUser ? 'user_registered' : 'social_auth_completed',
    req,
    properties: {
      auth_method: provider,
      is_new_user: isNewUser,
      has_email: Boolean(user.email),
    },
  });
}
