import bcrypt from 'bcryptjs';
import express from 'express';
import request from 'supertest';
import { login } from '../../controllers/authController';
import prisma from '../../lib/database';
import { errorHandler } from '../../middleware/errorHandler';
import authRoutes from '../../routes/auth';
import {
  checkSignInPassword, claimSignInAttempt, FREE_ATTEMPTS, MAX_WAIT_SECONDS, MAX_WAITING_CHECKS, UNUSED_PASSWORD_HASH,
} from '../../services/signInThrottle';
import { TokenService } from '../../services/tokenService';
import { findUserByEmail } from '../../services/userEmail';

const app = express();
app.set('trust proxy', 'loopback');
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use(errorHandler);
const server = app.listen(0, '127.0.0.1');
afterAll(() => server.close());

const PASSWORD = 'correct horse battery';
const OWNER_IP = '198.51.100.7';
let lastAddress = 0;
/** Every request comes from a new address, so the limit per address never answers. */
const newIp = () => { lastAddress += 1; return `10.1.${Math.floor(lastAddress / 250)}.${(lastAddress % 250) + 1}`; };

const signIn = (email: string, password = 'wrong', ip = newIp()) => (
  request(server).post('/api/auth/login').set('X-Forwarded-For', ip).send({ email, password })
);
const createUser = async (email: string) => prisma.user.create({ data: { email, name: 'Person', passwordHash: await bcrypt.hash(PASSWORD, 4) } });
const useUpFreeAttempts = async (email: string) => {
  for (let index = 0; index < FREE_ATTEMPTS; index += 1) expect((await signIn(email)).status).toBe(401);
};
/** Moves every count into the past, as if this many seconds had gone by. */
const letTimePass = (seconds: number) => prisma.$executeRaw`
  UPDATE "RateLimitBucket" SET "updatedAt" = "updatedAt" - make_interval(secs => ${seconds}::int),
    "resetTime" = "resetTime" - make_interval(secs => ${seconds}::int)`;

describe('sign-in attempts per account', () => {
  // The hash for invented accounts is slow on purpose, and no password matches it. Its strength is checked below.
  beforeEach(() => {
    const compare = bcrypt.compare.bind(bcrypt) as (password: string, hash: string) => Promise<boolean>;
    jest.spyOn(bcrypt, 'compare').mockImplementation(async (password: string, hash: string) => hash !== UNUSED_PASSWORD_HASH && compare(password, hash));
  });
  afterEach(() => jest.restoreAllMocks());

  it('stops guesses at one account that come from many addresses, in any spelling', async () => {
    await createUser('target@example.com');
    await useUpFreeAttempts('target@example.com');

    expect((await signIn('target@example.com')).status).toBe(429);
    expect((await signIn(' TARGET@Example.com ')).status).toBe(429);
    // Even the right password has to wait, or the answer would confirm a guess.
    expect((await signIn('target@example.com', PASSWORD)).status).toBe(429);
  });

  it('counts each account separately, and still limits one address that tries many accounts', async () => {
    await createUser('calm@example.com');
    await useUpFreeAttempts('busy@example.com');
    expect((await signIn('busy@example.com')).status).toBe(429);
    expect((await signIn('calm@example.com', PASSWORD)).status).toBe(200);

    const statuses: number[] = [];
    for (let index = 0; index < 61; index += 1) statuses.push((await signIn(`stuffing-${index}@example.com`, 'wrong', '203.0.113.50')).status);
    expect(statuses.slice(0, 60).every((status) => status === 401)).toBe(true);
    expect(statuses[60]).toBe(429);
  });

  it('doubles the wait up to its maximum and never beyond', async () => {
    const waits = [30, 60, 120, 240, MAX_WAIT_SECONDS, MAX_WAIT_SECONDS, MAX_WAIT_SECONDS];
    for (let index = 0; index < FREE_ATTEMPTS; index += 1) expect(await claimSignInAttempt('waits@example.com', newIp())).not.toBeNull();
    for (const wait of waits) {
      await letTimePass(wait - 5);
      expect(await claimSignInAttempt('waits@example.com', newIp())).toBeNull();
      await letTimePass(6);
      expect(await claimSignInAttempt('waits@example.com', newIp())).not.toBeNull();
    }
  });

  it('does not extend the wait for refused attempts', async () => {
    await useUpFreeAttempts('refused@example.com');
    const before = await prisma.rateLimitBucket.findMany();
    for (let index = 0; index < 20; index += 1) expect((await signIn('refused@example.com')).status).toBe(429);
    expect(await prisma.rateLimitBucket.findMany()).toEqual(before);
  });

  it('forgets all failures an hour after the last counted attempt', async () => {
    await createUser('expired@example.com');
    await useUpFreeAttempts('expired@example.com');
    await letTimePass(3_601);
    await useUpFreeAttempts('expired@example.com');
    expect((await signIn('expired@example.com')).status).toBe(429);
  });

  it('forgets the failures after a successful sign-in', async () => {
    await createUser('success@example.com');
    for (let index = 0; index < FREE_ATTEMPTS - 1; index += 1) await signIn('success@example.com');
    expect((await signIn('success@example.com', PASSWORD)).status).toBe(200);
    await useUpFreeAttempts('success@example.com');
  });

  it('lets the owner in from a known address during an attack, without helping the attacker', async () => {
    await createUser('owner@example.com');
    expect((await signIn('owner@example.com', PASSWORD, OWNER_IP)).status).toBe(200);
    await useUpFreeAttempts('owner@example.com');

    expect((await signIn('owner@example.com')).status).toBe(429);
    expect((await signIn('owner@example.com', PASSWORD, OWNER_IP)).status).toBe(200);
    expect((await signIn('owner@example.com')).status).toBe(429);

    // A known address is limited too, and it is known for this account only.
    for (let index = 0; index < FREE_ATTEMPTS; index += 1) expect((await signIn('owner@example.com', 'wrong', OWNER_IP)).status).toBe(401);
    expect((await signIn('owner@example.com', 'wrong', OWNER_IP)).status).toBe(429);
    await useUpFreeAttempts('other@example.com');
    expect((await signIn('other@example.com', 'wrong', OWNER_IP)).status).toBe(429);
  });

  it('lets the owner in from a new address after a password reset', async () => {
    const user = await createUser('reset@example.com');
    await useUpFreeAttempts('reset@example.com');
    const ip = newIp();
    expect((await signIn('reset@example.com', PASSWORD, ip)).status).toBe(429);

    const link = `${TokenService.encodeUserId(user.id)}/${TokenService.generatePasswordResetToken(user)}`;
    const reset = await request(server).post(`/api/auth/password-reset/confirm/${link}`).set('X-Forwarded-For', ip).send({ password: 'a new password' });
    expect(reset.status).toBe(200);
    expect((await signIn('reset@example.com', 'a new password', ip)).status).toBe(200);
    expect((await signIn('reset@example.com')).status).toBe(429);
  });

  it('lets no more than the free attempts through when they arrive together', async () => {
    const user = await createUser('parallel@example.com');
    const compare = jest.mocked(bcrypt.compare);
    const statuses = (await Promise.all(Array.from({ length: 40 }, () => signIn('parallel@example.com')))).map(({ status }) => status);

    expect(statuses.filter((status) => status === 401)).toHaveLength(FREE_ATTEMPTS);
    expect(statuses.filter((status) => status === 429)).toHaveLength(40 - FREE_ATTEMPTS);
    expect(compare).toHaveBeenCalledTimes(FREE_ATTEMPTS);
    expect(compare).toHaveBeenCalledWith('wrong', user.passwordHash);

    // After the wait, one of several waiting requests gets the next attempt.
    await letTimePass(31);
    const next = await Promise.all(Array.from({ length: 10 }, () => claimSignInAttempt('parallel@example.com', newIp())));
    expect(next.filter((key) => key !== null)).toHaveLength(1);
  });

  it('answers the same for an account that exists, one without a password and an invented one', async () => {
    await createUser('real@example.com');
    await prisma.user.create({ data: { email: 'social@example.com', name: 'Person' } });
    const compare = jest.mocked(bcrypt.compare);
    const answers = [];
    for (const email of ['real@example.com', 'social@example.com', 'invented@example.com']) {
      const calls = compare.mock.calls.length;
      const responses = [];
      for (let index = 0; index <= FREE_ATTEMPTS; index += 1) responses.push(await signIn(email));
      answers.push(responses.map(({ status, body }) => ({ status, body })));
      // The password check is the slow part, so it has to run for all of them.
      expect(compare.mock.calls.length - calls).toBe(FREE_ATTEMPTS);
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(bcrypt.getRounds(UNUSED_PASSWORD_HASH)).toBe(12);
  });

  it('checks one password at a time and refuses a flood instead of holding it open', async () => {
    let running = 0;
    let mostRunning = 0;
    jest.mocked(bcrypt.compare).mockImplementation(async () => {
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await new Promise((resolve) => { setTimeout(resolve, 2); });
      running -= 1;
      return false;
    });
    const checks = Promise.allSettled(Array.from({ length: 200 }, (_, index) => checkSignInPassword(`guess ${index}`, null)));
    // A full queue refuses before anything is counted.
    await expect(login({ body: { email: 'crowd@example.com', password: 'wrong' }, headers: {} } as never, {} as never)).rejects.toMatchObject({ statusCode: 429 });
    const results = await checks;
    expect(await prisma.rateLimitBucket.count()).toBe(0);

    expect(mostRunning).toBe(1);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(MAX_WAITING_CHECKS);
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { statusCode: 429 } });

    // A check that fails must not stop the ones after it.
    jest.mocked(bcrypt.compare).mockRejectedValueOnce(new Error('synthetic') as never);
    await expect(checkSignInPassword('guess', null)).rejects.toThrow('synthetic');
    await expect(checkSignInPassword('guess', null)).resolves.toBe(false);
  });

  it('does not find an account by a spelling that would be counted separately', async () => {
    const user = await createUser('Istanbul@example.com');
    const match = jest.spyOn(prisma.user, 'findMany').mockResolvedValue([user] as never);
    await expect(findUserByEmail('istanbul@example.com')).resolves.toMatchObject({ id: user.id });
    await expect(findUserByEmail('\u0130stanbul@example.com')).resolves.toBeNull();
    expect(match).toHaveBeenCalledTimes(2);
  });

  it('stores one short row per invented account, without the address, until it expires', async () => {
    const local = 'x'.repeat(60);
    for (let index = 0; index < 50; index += 1) {
      for (let attempt = 0; attempt < 15; attempt += 1) await claimSignInAttempt(`${local}${index}@example.com`, newIp());
    }
    const rows = await prisma.rateLimitBucket.findMany();
    expect(rows).toHaveLength(50);
    expect(rows.every(({ key }) => /^sign-in:[\da-f]{64}$/.test(key))).toBe(true);

    // The next attempts remove what has expired, also side by side.
    await letTimePass(3_601);
    const keys = await Promise.all(Array.from({ length: 5 }, (_, index) => claimSignInAttempt(`later-${index}@example.com`, newIp())));
    expect((await prisma.rateLimitBucket.findMany()).map(({ key }) => key).sort()).toEqual(keys.sort());
  });
});
