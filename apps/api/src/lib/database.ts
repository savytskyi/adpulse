import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

function createPrismaAdapter() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL is required to initialize Prisma.');
  }

  return new PrismaPg({ connectionString });
}

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });

// Handle process termination
process.on('beforeExit', () => {
  void prisma.$disconnect();
});

export default prisma;
