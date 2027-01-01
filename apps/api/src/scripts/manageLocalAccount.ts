import '../config/loadEnv';
import { assertDeploymentMode, isSelfHosted } from '../config/deployment';
import prisma from '../lib/database';
import { createLocalAccount, resetLocalAccountPassword } from './localAccounts';

async function main() {
  assertDeploymentMode();
  if (!isSelfHosted()) throw new Error('This command requires ADPULSE_DEPLOYMENT=self-hosted');
  const [action, email, name] = process.argv.slice(2);
  if (!email || (action === 'create' && !name) || !['create', 'reset-password'].includes(action)) {
    throw new Error('Usage: account:local -- create EMAIL NAME | reset-password EMAIL');
  }

  if (action === 'create') {
    await createLocalAccount(email, name);
  } else {
    await resetLocalAccountPassword(email);
  }
}

void main().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const message = code === 'P2002' ? 'An account already uses this email address'
    : code === 'P2025' ? 'No non-deleted account uses this email address'
      : code ? 'Database operation failed' : 'Account operation failed. Check the command and database configuration.';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
