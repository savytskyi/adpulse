import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import prisma from '../../lib/database';

describe('subscription database constraints', () => {
  it('enforces one current subscription per workspace at the database level', async () => {
    const owner = await prisma.user.create({
      data: { email: 'subscription-constraint-owner@example.com', name: 'Subscription Owner' },
    });
    const [workspaceOne, workspaceTwo] = await Promise.all([
      prisma.workspace.create({ data: { name: 'Workspace One', ownerUserId: owner.id } }),
      prisma.workspace.create({ data: { name: 'Workspace Two', ownerUserId: owner.id } }),
    ]);
    const plan = await prisma.subscriptionPlan.create({
      data: { name: 'Constraint Plan', priceCents: 1000, currency: 'USD', interval: 'MONTH' },
    });

    await prisma.subscription.create({
      data: {
        userId: owner.id,
        workspaceId: workspaceOne.id,
        planId: plan.id,
        provider: 'MANUAL',
        status: 'ACTIVE',
      },
    });

    await expect(prisma.subscription.create({
      data: {
        userId: owner.id,
        workspaceId: workspaceOne.id,
        planId: plan.id,
        provider: 'MANUAL',
        status: 'TRIALING',
      },
    })).rejects.toMatchObject({ code: 'P2002' });

    await expect(prisma.subscription.create({
      data: {
        userId: owner.id,
        workspaceId: workspaceTwo.id,
        planId: plan.id,
        provider: 'MANUAL',
        status: 'ACTIVE',
      },
    })).resolves.toMatchObject({ workspaceId: workspaceTwo.id });

    await expect(prisma.subscription.create({
      data: {
        userId: owner.id,
        workspaceId: workspaceOne.id,
        planId: plan.id,
        provider: 'MANUAL',
        status: 'EXPIRED',
      },
    })).resolves.toMatchObject({ workspaceId: workspaceOne.id });
  });

  it('allows one billing account per workspace and one shared subscription per billing account', async () => {
    const [payer, other] = await Promise.all(['payer', 'other'].map((name) => prisma.user.create({
      data: { name, billingAccount: { create: {} } }, include: { billingAccount: true },
    })));
    const workspace = await prisma.workspace.create({ data: { name: 'Shared', ownerUserId: payer.id } });
    const plan = await prisma.subscriptionPlan.create({ data: { name: 'Shared Plan', priceCents: 1000, interval: 'MONTH' } });
    const billingAccountId = payer.billingAccount!.id;
    const subscription = { userId: payer.id, planId: plan.id, provider: 'MANUAL' as const };

    await prisma.billingAccountWorkspace.create({ data: { workspaceId: workspace.id, billingAccountId } });
    await expect(prisma.billingAccountWorkspace.create({
      data: { workspaceId: workspace.id, billingAccountId: other.billingAccount!.id },
    })).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.billingAccount.create({ data: { ownerUserId: payer.id } })).rejects.toMatchObject({ code: 'P2002' });

    await prisma.subscription.create({ data: { ...subscription, billingAccountId } });
    await expect(prisma.subscription.create({ data: { ...subscription, billingAccountId, status: 'INCOMPLETE' } }))
      .rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.subscription.create({ data: { ...subscription, billingAccountId, status: 'EXPIRED' } })).resolves.toBeDefined();
    // Subscriptions of single workspaces may name their payer too.
    await expect(prisma.subscription.create({ data: { ...subscription, billingAccountId, workspaceId: workspace.id } })).resolves.toBeDefined();
    await expect(prisma.subscription.create({ data: subscription })).rejects.toThrow('Subscription_workspace_or_billing_account_check');

    // Deleting the workspace leaves the shared subscription, and deleting the payer leaves nothing.
    await prisma.workspace.delete({ where: { id: workspace.id } });
    expect(await prisma.subscription.count()).toBe(2);
    await prisma.user.delete({ where: { id: payer.id } });
    expect([await prisma.subscription.count(), await prisma.billingAccount.count()]).toEqual([0, 1]);
  });

  it('refuses a second payer of the other kind, and leaves an existing conflict to a person', async () => {
    const payer = await prisma.user.create({ data: { name: 'Payer', billingAccount: { create: {} } }, include: { billingAccount: true } });
    const workspace = await prisma.workspace.create({ data: { name: 'Shared', ownerUserId: payer.id } });
    const plan = await prisma.subscriptionPlan.create({ data: { name: 'Plan', priceCents: 1000, interval: 'MONTH' } });
    const coverage = { workspaceId: workspace.id, billingAccountId: payer.billingAccount!.id };
    const own = { userId: payer.id, workspaceId: workspace.id, planId: plan.id, provider: 'STRIPE' as const, stripeSubscriptionId: 'sub_1' };
    const isRefused = { code: 'P2002' };

    await prisma.billingAccountWorkspace.create({ data: coverage });
    await expect(prisma.subscription.create({ data: { ...own, status: 'PAST_DUE' } })).rejects.toMatchObject(isRefused);
    const { id } = await prisma.subscription.create({ data: { ...own, status: 'EXPIRED' } });
    await expect(prisma.subscription.update({ where: { id }, data: { status: 'ACTIVE' } })).rejects.toMatchObject(isRefused);

    // A removed workspace is free once its paid time is over.
    await prisma.billingAccountWorkspace.update({ where: { workspaceId: workspace.id }, data: { endsAt: new Date(Date.now() + 60_000) } });
    await expect(prisma.subscription.update({ where: { id }, data: { status: 'ACTIVE' } })).rejects.toMatchObject(isRefused);
    await prisma.billingAccountWorkspace.update({ where: { workspaceId: workspace.id }, data: { endsAt: new Date(Date.now() - 60_000) } });
    await prisma.subscription.update({ where: { id }, data: { status: 'ACTIVE' } });
    await expect(prisma.billingAccountWorkspace.update({ where: { workspaceId: workspace.id }, data: { endsAt: null } })).rejects.toMatchObject(isRefused);

    // A conflict from before these triggers: both rows still follow their payer.
    await prisma.$executeRawUnsafe('ALTER TABLE "BillingAccountWorkspace" DISABLE TRIGGER USER');
    await prisma.billingAccountWorkspace.update({ where: { workspaceId: workspace.id }, data: { endsAt: null } });
    await prisma.$executeRawUnsafe('ALTER TABLE "BillingAccountWorkspace" ENABLE TRIGGER USER');
    await prisma.subscription.update({ where: { id }, data: { status: 'PAST_DUE', currentPeriodEnd: new Date() } });
    await prisma.billingAccountWorkspace.update({ where: { workspaceId: workspace.id }, data: { activatedAt: new Date() } });
    await prisma.subscription.update({ where: { id }, data: { status: 'EXPIRED' } });
    expect(await prisma.billingAccountWorkspace.count({ where: { endsAt: null } })).toBe(1);
  });

  it('keeps every earlier subscription as it was when billing accounts are added', async () => {
    const migrationsDir = path.resolve(__dirname, '../../../prisma/migrations');
    const added = '20270101090000_billing_accounts';
    const name = `adpulse_upgrade_test_${randomUUID().replaceAll('-', '')}`;
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${name}`;
    const admin = new Client({ connectionString: process.env.DATABASE_URL });
    const db = new Client({ connectionString: url.toString() });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      await db.connect();
      const apply = async (folder: string) => db.query(await readFile(path.join(migrationsDir, folder, 'migration.sql'), 'utf8'));
      const earlier = (await readdir(migrationsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && entry.name < added).map((entry) => entry.name).sort();
      for (const folder of earlier) await apply(folder);
      await db.query(`
        INSERT INTO "User" (id, name, "updatedAt") VALUES ('owner', 'Owner', now());
        INSERT INTO "Workspace" (id, name, "ownerUserId", "updatedAt") VALUES ('one', 'One', 'owner', now()), ('two', 'Two', 'owner', now());
        INSERT INTO "SubscriptionPlan" (id, name, "priceCents", "interval", "updatedAt") VALUES ('plan', 'Plan', 999, 'MONTH', now());
        INSERT INTO "Subscription" (id, "userId", "workspaceId", "planId", status, provider, "stripeSubscriptionId", "updatedAt") VALUES
          ('active', 'owner', 'one', 'plan', 'ACTIVE', 'STRIPE', 'sub_1', now()),
          ('expired', 'owner', 'one', 'plan', 'EXPIRED', 'STRIPE', 'sub_2', now()),
          ('due', 'owner', 'two', 'plan', 'PAST_DUE', 'STRIPE', 'sub_3', now());
      `);
      const rows = async () => (await db.query(`SELECT to_jsonb(s) - 'billingAccountId' AS row FROM "Subscription" s ORDER BY id`)).rows;
      const before = await rows();
      await apply(added);
      expect(await rows()).toEqual(before);
      expect((await db.query('SELECT count(*)::int AS linked FROM "Subscription" WHERE "billingAccountId" IS NOT NULL')).rows).toEqual([{ linked: 0 }]);
      await expect(db.query(`INSERT INTO "Subscription" (id, "userId", "workspaceId", "planId", status, provider, "updatedAt")
        VALUES ('second', 'owner', 'one', 'plan', 'ACTIVE', 'MANUAL', now())`)).rejects.toThrow('Subscription_active_workspace_key');
    } finally {
      await db.end().catch(() => undefined);
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      await admin.end();
    }
  });
});
