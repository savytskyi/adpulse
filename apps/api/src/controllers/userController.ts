import { Request, Response } from 'express';
import { createHash } from 'crypto';
import { isSelfHosted } from '../config/deployment';
import type { User } from '../generated/prisma/client';
import prisma from '../lib/database';
import { captureObservabilityEvent, identifyUserInObservability } from '../lib/observability';

function buildGravatarUrl(email?: string | null, name?: string | null) {
  const normalizedEmail = email?.trim().toLowerCase();

  // Gravatar would receive a hash of the email address and the name of every signed-in user.
  if (!normalizedEmail || isSelfHosted()) {
    return null;
  }

  const emailHash = createHash('sha256').update(normalizedEmail).digest('hex');
  const params = new URLSearchParams({ d: 'initials', r: 'g', s: '64' });
  const normalizedName = name?.trim();

  if (normalizedName) {
    params.set('name', normalizedName);
  }

  return `https://gravatar.com/avatar/${emailHash}?${params.toString()}`;
}

export const returnUserValues = (user: User) => {
  return {
    id: user.id,
    email: user.email,
    phoneNumber: user.phoneNumber,
    name: user.name,
    profilePhotoUrl: user.profilePhotoUrl,
    gravatarUrl: buildGravatarUrl(user.email, user.name),
    appleId: user.appleId,
    googleId: user.googleId,
    facebookId: user.facebookId,
    bio: user.bio,
    birthdate: user.birthdate,
    emailVerified: user.emailVerified,
    isStaff: Boolean(user.isStaff),
    ...(user.preferredCurrency ? { preferredCurrency: user.preferredCurrency } : {}),
  }
}

export const getProfile = async (req: Request, res: Response): Promise<void> => {
  const user = req.user!;

  // Update last seen timestamp
  await prisma.user.update({
    where: { id: user.id },
    data: { lastSeenAt: new Date() },
  });

  res.json(returnUserValues(user));
};

export const updateProfile = async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const { name, profilePhotoUrl } = req.body;

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(name && { name }),
      ...(profilePhotoUrl && { profilePhotoUrl }),
    },
  });

  res.json(returnUserValues(updatedUser));

  void identifyUserInObservability(updatedUser);
  void captureObservabilityEvent({
    distinctId: updatedUser.id,
    event: 'profile_updated',
    req,
    properties: {
      updated_name: name !== undefined,
      updated_profile_photo_url: profilePhotoUrl !== undefined,
    },
  });
};
