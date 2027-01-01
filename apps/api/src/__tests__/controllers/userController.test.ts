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

  it.each(['hosted', 'self-hosted'])('names no picture service for a person without a photo when %s (CORE-03)', (deployment) => {
    const previous = process.env.ADPULSE_DEPLOYMENT;
    process.env.ADPULSE_DEPLOYMENT = deployment;
    try {
      const user = returnUserValues(baseUser);
      expect(user).toEqual(expect.objectContaining({ id: 'user-1', email: 'alex@example.com', name: 'Alex', profilePhotoUrl: null, isStaff: false }));
      expect(JSON.stringify(user)).not.toMatch(/gravatar|https?:/i);
      expect(returnUserValues({ ...baseUser, profilePhotoUrl: 'https://cdn.example.com/alex.png' }).profilePhotoUrl).toBe('https://cdn.example.com/alex.png');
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
