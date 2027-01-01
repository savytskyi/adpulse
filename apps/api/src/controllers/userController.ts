import { Request, Response } from 'express';
import type { User } from '../generated/prisma/client';
import prisma from '../lib/database';
import { captureObservabilityEvent, identifyUserInObservability } from '../lib/observability';

export const returnUserValues = (user: User) => {
  return {
    id: user.id,
    email: user.email,
    phoneNumber: user.phoneNumber,
    name: user.name,
    profilePhotoUrl: user.profilePhotoUrl,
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
