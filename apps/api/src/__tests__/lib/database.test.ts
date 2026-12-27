import { jest } from '@jest/globals';

const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockAdapter = { provider: 'postgres' };

class MockPrismaClient {
  static lastOptions: any;
  $connect = mockConnect;
  $disconnect = mockDisconnect;

  constructor(options?: any) {
    MockPrismaClient.lastOptions = options;
  }
}

jest.mock('../../generated/prisma/client', () => ({
  PrismaClient: MockPrismaClient,
}));

jest.mock('@prisma/adapter-pg', () => ({
  PrismaPg: jest.fn(() => mockAdapter),
}));

describe('Database Connection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.resetModules();
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  });

  it('should create a PrismaClient instance', async () => {
    const prisma = await import('../../lib/database');
    expect(prisma.default).toBeDefined();
  });

  it('should export the prisma client as default', async () => {
    const { default: prisma } = await import('../../lib/database');
    expect(prisma).toBeTruthy();
  });

  it('should have database connection capabilities', async () => {
    const { default: prisma } = await import('../../lib/database');
    
    // Verify that the prisma client has the expected methods
    expect(typeof prisma.$connect).toBe('function');
    expect(typeof prisma.$disconnect).toBe('function');
  });

  it('does not enable Prisma value logging in development', async () => {
    process.env.NODE_ENV = 'development';

    await import('../../lib/database');
    expect(MockPrismaClient.lastOptions).toEqual({
      adapter: mockAdapter,
          });
  });

  it('does not enable Prisma value logging in production', async () => {
    process.env.NODE_ENV = 'production';

    await import('../../lib/database');
    expect(MockPrismaClient.lastOptions).toEqual({
      adapter: mockAdapter,
          });
  });

  it('should disconnect on beforeExit', async () => {
    await import('../../lib/database');

    process.emit('beforeExit');

    expect(mockDisconnect).toHaveBeenCalled();
  });
});
