jest.mock('../../lib/database', () => ({
  __esModule: true,
  default: {
    user: {
      findMany: jest.fn(),
    },
  },
}));

import prisma from '../../lib/database';
import { seedMockData } from '../../scripts/seedMockData';

const mockedPrisma = prisma as unknown as {
  user: {
    findMany: jest.Mock;
  };
};

describe('mock data seed script', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'production';
  });

  afterAll(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('refuses to run in production before querying users', async () => {
    await expect(seedMockData()).rejects.toThrow('Refusing to seed local mock data when NODE_ENV=production.');

    expect(mockedPrisma.user.findMany).not.toHaveBeenCalled();
  });
});
