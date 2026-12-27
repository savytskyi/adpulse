import { lifecycleWorker } from '../modules/adPulse/scheduling/lifecycleWorker';
import { deleteUserAccount } from '../modules/adPulse/workspaceDeletion/workspaceDeletion';
import { workspaceTransaction } from '../modules/adPulse/workspace/workspaceTransaction';
import { parseStoredChannels } from '../modules/adPulse/delivery/deliveryChannels';
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import prisma from '../lib/database';
import { BadRequestError, ForbiddenError, NotFoundError } from '../middleware/errorHandler';
import { EmailService, isEmailDeliveryConfigured } from '../services/emailService';
import { TokenService } from '../services/tokenService';
import { isEmailTaken } from '../services/userEmail';
import { describeSignupAttribution } from '../services/signupTracking';
import { captureObservabilityEvent, identifyUserInObservability } from '../lib/observability';
import { buildDefaultReportConfigCreateInput } from '../modules/adPulse/delivery/reportConfigDefaults';
import { resolveWorkspaceReportEmailIdentity } from '../modules/adPulse/workspace/workspaceIdentity';
import { isTelegramDeliveryConfigured } from '../modules/adPulse/providers/telegramBots';
import { tenantCreate } from '../modules/adPulse/workspace/workspaceTenant';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderEmailPreferenceResultHtml(title: string, message: string) {
  const frontendBaseUrl = (process.env.FRONTEND_URL || '/').replace(/\/+$/, '');
  const appUrl = frontendBaseUrl ? `${frontendBaseUrl}/app/settings` : '/';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>${escapeHtml(title)}</title>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body {
          font-family: Arial, sans-serif;
          display: flex;
          justify-content: center;
          align-items: center;
          min-height: 100vh;
          margin: 0;
          padding: 24px;
          background-color: #f5f7fb;
          color: #07111f;
        }
        .container {
          width: 100%;
          max-width: 460px;
          text-align: center;
          padding: 32px;
          background-color: white;
          border-radius: 16px;
          box-shadow: 0 10px 30px rgba(7, 17, 31, 0.08);
        }
        h1 {
          margin: 0 0 12px;
        }
        p {
          margin: 0;
          line-height: 1.6;
          color: #516173;
        }
        a {
          display: inline-block;
          margin-top: 20px;
          padding: 12px 18px;
          border-radius: 10px;
          background: #07111f;
          color: white;
          text-decoration: none;
          font-weight: 600;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(message)}</p>
        <a href="${escapeHtml(appUrl)}">Open AdPulse settings</a>
      </div>
    </body>
    </html>
  `;
}

function renderEmailPreferenceConfirmHtml(token: string) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Disable report emails</title>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body {
          font-family: Arial, sans-serif;
          display: flex;
          justify-content: center;
          align-items: center;
          min-height: 100vh;
          margin: 0;
          padding: 24px;
          background-color: #f5f7fb;
          color: #07111f;
        }
        .container {
          width: 100%;
          max-width: 460px;
          padding: 32px;
          background-color: white;
          border-radius: 16px;
          box-shadow: 0 10px 30px rgba(7, 17, 31, 0.08);
        }
        h1 {
          margin: 0 0 12px;
        }
        p {
          margin: 0 0 12px;
          line-height: 1.6;
          color: #516173;
        }
        button, a {
          display: inline-block;
          margin-top: 12px;
          padding: 12px 18px;
          border-radius: 10px;
          font-weight: 600;
          text-decoration: none;
        }
        button {
          border: 0;
          background: #07111f;
          color: white;
          cursor: pointer;
        }
        a {
          color: #07111f;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>Disable report emails?</h1>
        <p>This will turn off scheduled AdPulse report emails for this workspace.</p>
        <p>Other account, security, and billing emails will stay enabled.</p>
        <form method="post" action="/api/settings/email/report-delivery/disable">
          <input type="hidden" name="token" value="${escapeHtml(token)}" />
          <button type="submit">Disable report emails</button>
        </form>
      </div>
    </body>
    </html>
  `;
}

async function resolveReportEmailDeliveryDisableRequest(token: string) {
  const payload = TokenService.verifyEmailPreferenceToken(token);

  const [emailIdentity, workspace] = await Promise.all([
    resolveWorkspaceReportEmailIdentity(payload.userId),
    prisma.workspace.findFirst({
      where: { id: payload.workspaceId, ownerUserId: payload.userId },
      select: { id: true },
    }),
  ]);
  const payloadEmail = payload.email.trim().toLowerCase();

  if (!workspace || !emailIdentity?.email || emailIdentity.email.trim().toLowerCase() !== payloadEmail) {
    throw new BadRequestError('Invalid or expired report email preference link');
  }

  const existingConfig = await prisma.reportConfig.findFirst({
    where: { userId: emailIdentity.configUserId, workspaceId: workspace.id },
    select: {
      deliveryChannels: true,
      isEnabled: true,
    },
  });
  const nextChannels = parseStoredChannels(existingConfig?.deliveryChannels).filter((channel) => channel !== 'email');
  const isEnabled = nextChannels.length > 0 ? Boolean(existingConfig?.isEnabled) : false;

  return {
    user: { id: emailIdentity.configUserId, email: emailIdentity.email },
    workspaceId: workspace.id,
    nextChannels,
    isEnabled,
  };
}

async function applyReportEmailDeliveryDisable(scope: { userId: string; workspaceId: string }) {
  return workspaceTransaction(scope.workspaceId, async (tx) => {
    const current = await tx.reportConfig.findUnique({ where: { workspaceId: scope.workspaceId } });
    const nextChannels = parseStoredChannels(current?.deliveryChannels).filter((channel) => channel !== 'email');
    const isEnabled = nextChannels.length > 0 && Boolean(current?.isEnabled);
    await tx.reportConfig.upsert({
      where: { workspaceId: scope.workspaceId },
      update: { deliveryChannels: nextChannels.map((channel) => channel.toUpperCase()), isEnabled },
      create: {
        ...buildDefaultReportConfigCreateInput({ userId: scope.userId, email: null }),
        ...tenantCreate(scope),
      },
    });
    return { nextChannels, isEnabled };
  });
}

export const getSettingsProfile = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const workspaceId = req.workspace?.id;

  if (!workspaceId) {
    throw new BadRequestError('Active workspace selection is required');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError('User not found');
  }

  const preferredCurrency = (user as typeof user & { preferredCurrency?: string | null }).preferredCurrency || 'EUR';

  res.json({
    id: user.id,
    email: user.email,
    phoneNumber: user.phoneNumber,
    name: user.name,
    bio: user.bio,
    birthdate: user.birthdate,
    profilePhotoUrl: user.profilePhotoUrl,
    emailVerified: user.emailVerified,
    emailVerifiedAt: user.emailVerifiedAt,
    preferredCurrency,
    emailDeliveryConfigured: isEmailDeliveryConfigured(),
    telegramDeliveryConfigured: isTelegramDeliveryConfigured(),
    isStaff: user.isStaff,
    authConnections: {
      google: Boolean(user.googleId),
      apple: Boolean(user.appleId),
      facebook: Boolean(user.facebookId),
      password: Boolean(user.passwordHash),
      phone: Boolean(user.phoneNumber),
    },
    attribution: await describeSignupAttribution({ userId, workspaceId }),
  });
};

// Update user profile
export const updateUserProfile = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { name, bio, birthdate, preferredCurrency } = req.body;
  const userData = {
    ...(name && { name }),
    ...(bio !== undefined && { bio }),
    ...(birthdate !== undefined && { birthdate: birthdate ? new Date(birthdate) : null }),
  };
  const hasPreferredCurrency = preferredCurrency !== undefined;

  if (hasPreferredCurrency && req.workspace && !req.workspace.canWrite) {
    throw new ForbiddenError('Workspace owner access is required');
  }

  let updatedUser;
  let preferredCurrencyValue: string | null | undefined;

  const data = {
    ...userData,
    ...(hasPreferredCurrency && { preferredCurrency }),
  };
  updatedUser = Object.keys(data).length > 0
    ? await prisma.user.update({
      where: { id: userId },
      data,
    })
    : await prisma.user.findUnique({ where: { id: userId } });

  if (!updatedUser) {
    throw new NotFoundError('User not found');
  }

  preferredCurrencyValue = (updatedUser as typeof updatedUser & { preferredCurrency?: string | null }).preferredCurrency;

  res.json({
    id: updatedUser.id,
    email: updatedUser.email,
    phoneNumber: updatedUser.phoneNumber,
    name: updatedUser.name,
    bio: updatedUser.bio,
    birthdate: updatedUser.birthdate,
    profilePhotoUrl: updatedUser.profilePhotoUrl,
    ...(preferredCurrencyValue ? { preferredCurrency: preferredCurrencyValue } : {}),
    googleId: updatedUser.googleId ? 'connected' : null,
    appleId: updatedUser.appleId ? 'connected' : null,
    facebookId: updatedUser.facebookId ? 'connected' : null,
  });

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'settings_profile_updated',
    req,
    properties: {
      updated_name: name !== undefined,
      updated_bio: bio !== undefined,
      updated_birthdate: birthdate !== undefined,
      updated_preferred_currency: preferredCurrency !== undefined,
    },
  });
};

// Request email update
export const requestEmailUpdate = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { newEmail } = req.body;
  const emailService = new EmailService();

  // Check if email already exists
  if (await isEmailTaken(newEmail)) {
    throw new BadRequestError('Email already in use');
  }

  emailService.ensureConfigured();

  // Generate verification token
  const token = randomUUID();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  // Save verification request
  await prisma.emailVerification.create({
    data: {
      userId,
      email: newEmail,
      token,
      expiresAt,
    },
  });

  // Send verification email
  await emailService.sendEmailChangeVerification(req.user!, newEmail, token);

  res.json({
    message: 'Verification email sent',
    expiresAt: expiresAt.toISOString(),
  });

  void captureObservabilityEvent({
    distinctId: userId,
    event: 'email_update_requested',
    req,
  });
};

// Verify email update
export const verifyEmailUpdate = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { token } = req.body;

  const verification = await prisma.emailVerification.findFirst({
    where: {
      token,
      userId,
      isUsed: false,
      expiresAt: { gt: new Date() },
    },
  });

  if (!verification) {
    throw new BadRequestError('Invalid or expired verification token');
  }

  // Update user email
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      email: verification.email,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  // Mark verification as used
  await prisma.emailVerification.update({
    where: { id: verification.id },
    data: { isUsed: true },
  });

  res.json({
    message: 'Email updated successfully',
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      phoneNumber: updatedUser.phoneNumber,
      name: updatedUser.name,
      profilePhotoUrl: updatedUser.profilePhotoUrl,
    },
  });

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'email_updated',
    req,
  });
};

// Verify email update from link (no auth required)
export const verifyEmailUpdateFromLink = async (
  req: Request,
  res: Response
): Promise<void> => {
  const token = req.query.token;

  if (!token || typeof token !== 'string') {
    throw new BadRequestError('Invalid verification token');
  }

  const verification = await prisma.emailVerification.findFirst({
    where: {
      token,
      isUsed: false,
      expiresAt: { gt: new Date() },
    },
  });

  if (!verification) {
    throw new BadRequestError('Invalid or expired verification token');
  }

  const updatedUser = await prisma.user.update({
    where: { id: verification.userId },
    data: {
      email: verification.email,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.emailVerification.update({
    where: { id: verification.id },
    data: { isUsed: true },
  });

  const preferredType = req.accepts(['json', 'html']);

  if (preferredType !== 'json') {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Email Updated</title>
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
          <h1>Email Updated!</h1>
          <p>Your email address has been successfully verified and updated.</p>
          <a href="${process.env.FRONTEND_URL || '/'}" class="button">Go to App</a>
        </div>
      </body>
      </html>
    `);
  } else {
    res.json({
      success: true,
      message: 'Email updated successfully',
      email: updatedUser.email,
    });
  }

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'email_updated',
    req,
    properties: {
      verification_flow: 'link',
    },
  });
};

export const previewReportEmailDeliveryDisableFromLink = async (req: Request, res: Response): Promise<void> => {
  const preferredType = req.accepts(['json', 'html']);
  const token = typeof req.query.token === 'string' ? req.query.token : null;

  const sendInvalidResponse = () => {
    if (preferredType !== 'json') {
      res.status(400).send(renderEmailPreferenceResultHtml(
        'Report email link expired',
        'This report email preference link is invalid, expired, or no longer matches your current email address.',
      ));
      return true;
    }

    return false;
  };

  if (!token) {
    if (sendInvalidResponse()) {
      return;
    }

    throw new BadRequestError('Invalid or expired report email preference link');
  }

  try {
    const nextState = await resolveReportEmailDeliveryDisableRequest(token);

    if (preferredType !== 'json') {
      res.send(renderEmailPreferenceConfirmHtml(token));
      return;
    }

    res.json({
      success: true,
      requiresConfirmation: true,
      deliveryChannels: nextState.nextChannels,
      isEnabled: nextState.isEnabled,
    });
  } catch {
    if (sendInvalidResponse()) {
      return;
    }

    throw new BadRequestError('Invalid or expired report email preference link');
  }
};

export const disableReportEmailDeliveryFromLink = async (req: Request, res: Response): Promise<void> => {
  const preferredType = req.accepts(['json', 'html']);

  let nextState: Awaited<ReturnType<typeof resolveReportEmailDeliveryDisableRequest>>;

  try {
    nextState = await resolveReportEmailDeliveryDisableRequest(req.body.token);
  } catch {
    if (preferredType !== 'json') {
      res.status(400).send(renderEmailPreferenceResultHtml(
        'Report email link expired',
        'This report email preference link is invalid, expired, or no longer matches your current email address.',
      ));
      return;
    }

    throw new BadRequestError('Invalid or expired report email preference link');
  }

  const updated = await applyReportEmailDeliveryDisable({
    userId: nextState.user.id,
    workspaceId: nextState.workspaceId,
  });

  void captureObservabilityEvent({
    distinctId: nextState.user.id,
    event: 'report_email_delivery_disabled',
    req,
    properties: {
      source: 'email_link',
    },
  });

  if (preferredType !== 'json') {
    res.send(renderEmailPreferenceResultHtml(
      'Report emails disabled',
      'Scheduled report emails are now off for this workspace. Other account and security emails stay enabled.',
    ));
    return;
  }

  res.json({
    success: true,
    deliveryChannels: updated.nextChannels,
    isEnabled: updated.isEnabled,
  });
};

// Connect social account
export const connectSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { provider, authToken } = req.body;

  let socialId: string;
  let updateData: Partial<Record<'googleId' | 'appleId' | 'facebookId', string | null>>;

  // Validate token based on provider
  if (provider === 'google') {
    const { GoogleAuthService } = await import('../services/googleAuthService');
    const googleService = new GoogleAuthService();
    const userData = await googleService.validateToken(authToken);

    if (!userData) {
      throw new BadRequestError('Invalid Google token');
    }

    socialId = userData.googleId;
    updateData = { googleId: socialId };
  } else if (provider === 'apple') {
    const { AppleAuthService } = await import('../services/appleAuthService');
    const appleService = new AppleAuthService();
    const userData = await appleService.validateToken(authToken);

    if (!userData) {
      throw new BadRequestError('Invalid Apple token');
    }

    socialId = userData.appleId;
    updateData = { appleId: socialId };
  } else if (provider === 'facebook') {
    const { FacebookAuthService } = await import('../services/facebookAuthService');
    const facebookService = new FacebookAuthService();
    const userData = await facebookService.validateToken(authToken);

    if (!userData) {
      throw new BadRequestError('Invalid Facebook token');
    }

    socialId = userData.facebookId;
    updateData = { facebookId: socialId };
  } else {
    throw new BadRequestError('Invalid provider');
  }

  // Check if social ID is already connected to another account
  const existingUser = await prisma.user.findFirst({
    where: {
      ...updateData,
      NOT: { id: userId },
    },
  });

  if (existingUser) {
    throw new BadRequestError('This social account is already connected to another user');
  }

  // Update user
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: updateData,
  });

  res.json({
    message: `${provider} account connected successfully`,
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      phoneNumber: updatedUser.phoneNumber,
      name: updatedUser.name,
      profilePhotoUrl: updatedUser.profilePhotoUrl,
      googleId: updatedUser.googleId ? 'connected' : null,
      appleId: updatedUser.appleId ? 'connected' : null,
      facebookId: updatedUser.facebookId ? 'connected' : null,
    },
  });

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'social_account_connected',
    req,
    properties: {
      provider,
    },
  });
};

// Disconnect social account
export const disconnectSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { provider } = req.params;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError('User not found');
  }

  // Check if user has password or other auth methods
  const hasPassword = !!user.passwordHash;
  const hasPhone = !!user.phoneNumber;
  const hasOtherSocial =
    (provider !== 'google' && !!user.googleId) ||
    (provider !== 'apple' && !!user.appleId) ||
    (provider !== 'facebook' && !!user.facebookId);

  if (!hasPassword && !hasPhone && !hasOtherSocial) {
    throw new BadRequestError('Cannot disconnect the only authentication method');
  }

  let updateData: Partial<Record<'googleId' | 'appleId' | 'facebookId', string | null>>;
  if (provider === 'google') updateData = { googleId: null };
  else if (provider === 'apple') updateData = { appleId: null };
  else if (provider === 'facebook') updateData = { facebookId: null };
  else throw new BadRequestError('Invalid provider');

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: updateData,
  });

  res.json({
    message: `${provider} account disconnected successfully`,
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      phoneNumber: updatedUser.phoneNumber,
      name: updatedUser.name,
      profilePhotoUrl: updatedUser.profilePhotoUrl,
      googleId: updatedUser.googleId ? 'connected' : null,
      appleId: updatedUser.appleId ? 'connected' : null,
      facebookId: updatedUser.facebookId ? 'connected' : null,
    },
  });

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'social_account_disconnected',
    req,
    properties: {
      provider,
    },
  });
};

// Delete account
export const deleteAccount = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { password } = req.body;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError('User not found');
  }

  // If user has password, verify it
  if (user.passwordHash) {
    if (!password) {
      throw new BadRequestError('Password required to delete account');
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      throw new BadRequestError('Invalid password');
    }
  }

  // Owned workspaces go with the account. Sign-in ends here, the stored data follows in the background.
  const revocations = await deleteUserAccount(userId);
  void lifecycleWorker.poll();

  res.json({ message: 'Account deleted successfully', revocations });

  void captureObservabilityEvent({
    distinctId: userId,
    event: 'account_deleted',
    req,
  });
};
