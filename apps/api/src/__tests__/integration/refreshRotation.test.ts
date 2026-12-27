import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { authenticate } from '../../middleware/auth';
import { errorHandler } from '../../middleware/errorHandler';
import authRoutes from '../../routes/auth';
import { RefreshTokenSessionService } from '../../services/refreshTokenSessionService';
import { TokenService } from '../../services/tokenService';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.get('/protected', authenticate, (_req, res) => res.sendStatus(204));
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const cookieName = 'adpulse_refresh_token';
const refresh = (token: string) => request(server).post('/api/auth/refresh').set('Cookie', `${cookieName}=${token}`).send();
const readCookie = (response: request.Response) => {
  const header = ([] as string[]).concat(response.headers['set-cookie'] || []).find((value) => value.startsWith(`${cookieName}=`));
  return header?.slice(cookieName.length + 1).split(';')[0];
};

async function signIn(id: string) {
  const user = await prisma.user.create({ data: { id, email: `${id}@example.test`, name: id } });
  const tokens = TokenService.generateTokens(user);
  await RefreshTokenSessionService.createSession(user.id, tokens.refresh);
  return tokens.refresh;
}

/** Holds every caller until the given number of them has arrived. */
function barrier(parties: number) {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  let waiting = 0;
  return () => {
    waiting += 1;
    if (waiting === parties) open();
    return opened;
  };
}

describe('refresh token rotation between tabs', () => {
  afterEach(() => jest.restoreAllMocks());

  it('gives one of two parallel requests the new session and leaves the cookie of the other alone', async () => {
    const token = await signIn('parallel-tabs');
    const bothRead = barrier(2);
    const findValidSession = RefreshTokenSessionService.findValidSession.bind(RefreshTokenSessionService);
    jest.spyOn(RefreshTokenSessionService, 'findValidSession').mockImplementation(async (value) => {
      const session = await findValidSession(value);
      if (value === token) await bothRead();
      return session;
    });

    const responses = await Promise.all([refresh(token), refresh(token)]);
    const winner = responses.find((response) => response.status === 200)!;
    const loser = responses.find((response) => response !== winner)!;

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(loser.body).toEqual({ error: 'Session was refreshed by another request' });
    expect(readCookie(loser)).toBeUndefined();
    expect(await prisma.refreshTokenSession.count({ where: { userId: 'parallel-tabs', revokedAt: null } })).toBe(1);

    // The browser now holds the winner's cookie, so the other tab succeeds on its next request.
    const retry = await refresh(readCookie(winner)!);
    expect(retry.status).toBe(200);
    expect(await prisma.refreshTokenSession.count({ where: { userId: 'parallel-tabs', revokedAt: null } })).toBe(1);
  });

  it('leaves one live session after every round of five tabs that refresh together', async () => {
    let token = await signIn('five-tabs');
    for (let round = 0; round < 4; round += 1) {
      const responses = await Promise.all(Array.from({ length: 5 }, () => refresh(token)));
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409, 409, 409, 409]);
      expect(responses.filter((response) => response.status === 409 && readCookie(response) !== undefined)).toEqual([]);
      expect(await prisma.refreshTokenSession.count({ where: { userId: 'five-tabs', revokedAt: null } })).toBe(1);
      token = readCookie(responses.find(({ status }) => status === 200)!)!;
    }
  });

  it('never accepts a rotated token again, inside or outside the parallel window', async () => {
    const token = await signIn('replayed-token');
    expect((await refresh(token)).status).toBe(200);

    const replay = await refresh(token);
    expect(replay.status).toBe(409);
    expect(replay.body.access).toBeUndefined();
    expect(readCookie(replay)).toBeUndefined();

    await prisma.refreshTokenSession.updateMany({
      where: { userId: 'replayed-token', revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    const lateReplay = await refresh(token);
    expect(lateReplay.status).toBe(401);
    expect(readCookie(lateReplay)).toBe('');
    expect(await prisma.refreshTokenSession.count({ where: { userId: 'replayed-token' } })).toBe(2);
  });

  it('treats a signed-out session as invalid, not as a parallel refresh', async () => {
    const token = await signIn('signed-out');
    await RefreshTokenSessionService.revokeUserSessions('signed-out');

    const response = await refresh(token);
    expect(response.status).toBe(401);
    expect(readCookie(response)).toBe('');
  });
});

describe('device sign-out', () => {
  async function createIndependentSessions() {
    const user = await prisma.user.create({ data: { id: 'devices', email: 'devices@example.test', name: 'Devices' } });
    const first = TokenService.generateTokens(user);
    const second = TokenService.generateTokens(user);
    await Promise.all([first, second].map(({ refresh }) => RefreshTokenSessionService.createSession(user.id, refresh)));
    return { first, second };
  }

  const checkAccess = (access: string) => request(server).get('/protected').set('Authorization', `Bearer ${access}`);
  const logout = (access: string, token: string, everywhere = false) => request(server)
    .post(everywhere ? '/api/auth/logout-everywhere' : '/api/auth/logout')
    .set('Authorization', `Bearer ${access}`).set('Cookie', `${cookieName}=${token}`).send();

  it('revokes the signed-out rotation chain while an independent device keeps access', async () => {
    const { first, second } = await createIndependentSessions();
    const [rotated, secondRotation] = await Promise.all([refresh(first.refresh), refresh(second.refresh)]);
    expect(rotated.status).toBe(200);
    expect(secondRotation.status).toBe(200);
    await checkAccess(first.access).expect(204);
    await logout(first.access, first.refresh).expect(204);

    await checkAccess(first.access).expect(401);
    await checkAccess(rotated.body.access).expect(401);
    await refresh(first.refresh).expect(401);
    await refresh(readCookie(rotated)!).expect(401);
    await checkAccess(second.access).expect(204);
    await refresh(readCookie(secondRotation)!).expect(200);
  });

  it('revokes every device only through the explicit account-wide endpoint', async () => {
    const { first, second } = await createIndependentSessions();
    await logout(first.access, first.refresh, true).expect(204);
    await checkAccess(first.access).expect(401);
    await checkAccess(second.access).expect(401);
    await refresh(second.refresh).expect(401);
  });

  it('leaves the device revoked when refresh and sign-out race', async () => {
    const { first, second } = await createIndependentSessions();
    const [rotation, signOut] = await Promise.all([refresh(first.refresh), logout(first.access, first.refresh)]);
    expect(signOut.status).toBe(204);
    if (rotation.status === 200) {
      await checkAccess(rotation.body.access).expect(401);
      await refresh(readCookie(rotation)!).expect(401);
    } else {
      expect(rotation.status).toBe(401);
    }
    await checkAccess(second.access).expect(204);
    expect(await prisma.refreshTokenSession.count({ where: { userId: 'devices', revokedAt: null } })).toBe(1);
  });
});
