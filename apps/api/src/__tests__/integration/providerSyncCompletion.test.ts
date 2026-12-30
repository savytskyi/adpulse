import prisma from '../../lib/database';
import { markPaymentSyncComplete, recordPaymentCoverage } from '../../modules/adPulse/payments/paymentCoverage';

const scope = { userId: 'completion-owner', workspaceId: 'completion-ws' };
const syncedAt = new Date('2026-07-14T12:00:00Z');

beforeEach(async () => {
  await prisma.user.create({ data: { id: scope.userId, name: 'Owner' } });
  await prisma.workspace.create({ data: { id: scope.workspaceId, name: 'Completions', ownerUserId: scope.userId } });
});
afterEach(async () => { await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS reject_completion() CASCADE'); });

const connect = (provider: 'STRIPE' | 'SHOPIFY') => prisma.paymentIntegration.create({ data: { ...scope, provider, status: 'CONNECTED' } });
const completions = () => prisma.providerSyncCompletion.findMany();

async function rejectCompletions() {
  await prisma.$executeRawUnsafe("CREATE FUNCTION reject_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic rejection'; END $$");
  await prisma.$executeRawUnsafe('CREATE TRIGGER reject_completion BEFORE INSERT ON "ProviderSyncCompletion" FOR EACH ROW EXECUTE FUNCTION reject_completion()');
}

it.each([
  ['a payment source with coverage windows', 'STRIPE', (connection: Awaited<ReturnType<typeof connect>>) => recordPaymentCoverage(connection, new Date(0), syncedAt, 'stripe')],
  ['a payment source without them', 'SHOPIFY', (connection: Awaited<ReturnType<typeof connect>>) => markPaymentSyncComplete(connection, syncedAt, 'shopify')],
] as const)('stores the state of %s and the completion together or not at all', async (_name, provider, finish) => {
  const connection = await connect(provider);
  await rejectCompletions();
  await expect(finish(connection)).rejects.toThrow();
  expect(await prisma.paymentIntegration.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({ lastSyncedAt: null });
  expect(await prisma.paymentCoverageWindow.count()).toBe(0);
  expect(await completions()).toEqual([]);

  await prisma.$executeRawUnsafe('DROP FUNCTION reject_completion() CASCADE');
  expect(await finish(connection)).toBe(true);
  expect(await completions()).toHaveLength(1);
});

it('keeps the first of several concurrent completions', async () => {
  const connection = await connect('STRIPE');
  await Promise.all(Array.from({ length: 5 }, () => recordPaymentCoverage(connection, new Date(0), syncedAt, 'stripe')));
  const [first, ...others] = await completions();
  expect(others).toEqual([]);
  await recordPaymentCoverage(connection, new Date(0), new Date('2026-08-14T12:00:00Z'), 'stripe');
  expect(await completions()).toEqual([first]);
});

it('notes neither test-mode data nor the sync of a replaced connection', async () => {
  const stripe = await connect('STRIPE');
  expect(await recordPaymentCoverage(stripe, new Date(0), syncedAt, null)).toBe(true);
  const shopify = await connect('SHOPIFY');
  await prisma.paymentIntegration.updateMany({ data: { generation: { increment: 1 } } });
  expect(await recordPaymentCoverage(stripe, new Date(0), syncedAt, 'stripe')).toBe(false);
  expect(await markPaymentSyncComplete(shopify, syncedAt, 'shopify')).toBe(false);
  expect(await completions()).toEqual([]);
});

it('goes with its workspace', async () => {
  await recordPaymentCoverage(await connect('STRIPE'), new Date(0), syncedAt, 'stripe');
  await prisma.workspace.delete({ where: { id: scope.workspaceId } });
  expect(await completions()).toEqual([]);
});
