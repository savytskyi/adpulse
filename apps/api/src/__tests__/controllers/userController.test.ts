import { Request, Response } from 'express';
import prisma from '../../lib/database';
import { getProfile, returnUserValues, updateProfile } from '../../controllers/userController';

jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: {
    user: {
      update: jest.fn(),
    },
  },
}));

jest.mock('../../lib/observability', () => ({
  identifyUserInObservability: jest.fn(),
  captureObservabilityEvent: jest.fn(),
}));

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('userController', () => {
  const baseUser = {
    id: 'user-1',
    email: 'alex@example.com',
    phoneNumber: null,
    name: 'Alex',
    profilePhotoUrl: null,
    appleId: null,
    googleId: null,
    facebookId: null,
    bio: null,
    birthdate: null,
    emailVerified: true,
    isStaff: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the public user shape', () => {
    process.env.ADPULSE_DEPLOYMENT = 'hosted';
    const user = returnUserValues(baseUser);
    delete process.env.ADPULSE_DEPLOYMENT;
    expect(user).toEqual(expect.objectContaining({
      id: 'user-1',
      email: 'alex@example.com',
      name: 'Alex',
      gravatarUrl: 'https://gravatar.com/avatar/6db61e6dcbcf2390e4a46af426f26a133a3bee45021422fc7ae86e9136f14110?d=initials&r=g&s=64&name=Alex',
      isStaff: false,
    }));
  });

  it('does not send self-hosted users to Gravatar', () => {
    const previous = process.env.ADPULSE_DEPLOYMENT;
    process.env.ADPULSE_DEPLOYMENT = 'self-hosted';
    try {
      expect(returnUserValues(baseUser).gravatarUrl).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.ADPULSE_DEPLOYMENT;
      else process.env.ADPULSE_DEPLOYMENT = previous;
    }
  });

  it('updates last seen when returning the active profile', async () => {
    mockedPrisma.user.update.mockResolvedValue(baseUser as any);
    const req = { user: baseUser } as unknown as Request;
    const res = { json: jest.fn() } as unknown as Response;

    await getProfile(req, res);

    expect(mockedPrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { lastSeenAt: expect.any(Date) },
    });
    expect((res.json as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({ id: 'user-1' }));
  });

  it('updates only provided profile fields', async () => {
    mockedPrisma.user.update.mockResolvedValue({
      ...baseUser,
      name: 'Updated Alex',
      profilePhotoUrl: 'https://cdn.example.com/alex.png',
    } as any);
    const req = {
      user: baseUser,
      body: {
        name: 'Updated Alex',
        profilePhotoUrl: 'https://cdn.example.com/alex.png',
      },
    } as unknown as Request;
    const res = { json: jest.fn() } as unknown as Response;

    await updateProfile(req, res);

    expect(mockedPrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        name: 'Updated Alex',
        profilePhotoUrl: 'https://cdn.example.com/alex.png',
      },
    });
  });
});
