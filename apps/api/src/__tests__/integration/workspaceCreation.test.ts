import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../app';
import prisma from '../../lib/database';
import { issueAccessToken } from './sessionFixture';

const app = createApp();

it('creates exactly one default workspace for simultaneous first inventory requests', async () => {
  const user = await prisma.user.create({ data: { name: 'Concurrent owner' } });
  const sessions = await Promise.all([issueAccessToken(user), issueAccessToken(user)]);
  const findFirst = prisma.workspaceMember.findFirst.bind(prisma.workspaceMember);
  let arrivals = 0;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  const lookup = jest.spyOn(prisma.workspaceMember, 'findFirst').mockImplementation((args) => (
    findFirst(args).then(async (result) => {
      if (args?.where?.userId === user.id && !result) {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      }
      return result;
    }) as ReturnType<typeof findFirst>
  ));
  try {
    const responses = await Promise.all(sessions.map((token) => request(app).get('/api/workspaces').auth(token, { type: 'bearer' }).expect(200)));
    expect(arrivals).toBe(2);
    const owned = await prisma.workspace.findMany({ where: { ownerUserId: user.id }, include: { members: true } });
    expect(owned).toHaveLength(1);
    expect(owned[0].members).toEqual([expect.objectContaining({ userId: user.id, role: 'OWNER' })]);
    for (const response of responses) expect(response.body.workspaces.map(({ id }: { id: string }) => id)).toEqual([owned[0].id]);
  } finally {
    lookup.mockRestore();
  }
});

it('replays a committed attempt and allows separate same-name workspace intents', async () => {
  const user = await prisma.user.create({ data: { name: 'Workspace owner' } });
  const [first, second] = await Promise.all([issueAccessToken(user), issueAccessToken(user)]);
  const key = randomUUID();
  const post = (token: string, creationKey: string) => request(app).post('/api/workspaces')
    .auth(token, { type: 'bearer' }).send({ name: 'Campaigns', creationKey }).expect(201);

  // The client can lose this response after commit. Reusing the key must recover the same workspace.
  await post(first, key);
  const original = await prisma.workspace.findFirstOrThrow({ where: { ownerUserId: user.id, creationKey: key } });
  const attempts = await Promise.all([post(first, key), post(second, key), post(second, randomUUID())]);
  expect(attempts.map(({ body }) => body.id).slice(0, 2)).toEqual([original.id, original.id]);
  expect(attempts[2].body.id).not.toBe(original.id);
  expect(await prisma.workspace.count({ where: { ownerUserId: user.id, name: 'Campaigns' } })).toBe(2);
});
