import '../config/loadEnv';
import { exitOnDeploymentProblem, isSelfHosted } from '../config/deployment';
import prisma from '../lib/database';
import { logger } from '../lib/logger';
import { createLocalAccount } from './localAccounts';
import { seedMockData } from './seedMockData';

async function main() {
  if (!isSelfHosted() || process.env.NODE_ENV !== 'development') {
    throw new Error('The synthetic demo requires self-hosted mode with NODE_ENV=development');
  }
  const database = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  if (database[0]?.name !== 'adpulse_demo' || await prisma.user.count() !== 0 || await prisma.workspace.count() !== 0) {
    throw new Error('The synthetic demo requires an empty, disposable database named adpulse_demo');
  }
  await createLocalAccount('demo-owner@example.com', 'Demo Owner', 'USD');
  await createLocalAccount('demo-guest@example.com', 'Second Demo Owner', 'USD');
  await seedMockData();
}

exitOnDeploymentProblem();
void main().catch((error: unknown) => {
  logger.error('synthetic_demo_seed_failed', { error });
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
