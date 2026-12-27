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
});
