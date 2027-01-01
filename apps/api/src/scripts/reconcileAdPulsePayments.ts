import '../config/loadEnv';
import { exitOnDeploymentProblem } from '../config/deployment';
import { parseArgs } from 'node:util';

async function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      owner: { type: 'string' },
      from: { type: 'string' },
      through: { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  const databaseUrl = process.env.PAYMENT_RECONCILIATION_DATABASE_URL;
  if (!databaseUrl || !values.workspace || !values.owner || !values.from || !values.through) {
    throw new Error('Set PAYMENT_RECONCILIATION_DATABASE_URL and provide --workspace, --owner, --from and --through');
  }
  process.env.DATABASE_URL = databaseUrl;
  const { reconcilePaymentHistory } = await import('../modules/adPulse/payments/paymentReconciliation');
  const { default: prisma } = await import('../lib/database');
  try {
    const result = await reconcilePaymentHistory({ workspaceId: values.workspace, userId: values.owner }, {
      startDate: values.from,
      endDate: values.through,
      apply: values.apply,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

exitOnDeploymentProblem();
main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Payment reconciliation failed'}\n`);
  process.exitCode = 1;
});
