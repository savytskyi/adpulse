import request from 'supertest';
import prisma from '../../lib/database';
import type { ServerExtension } from '../../serverExtension';

const environment = { ...process.env };
beforeEach(async () => {
  Object.assign(process.env, { NODE_ENV: 'production', ADPULSE_SYNTHETIC_DEMO: 'true' });
  await prisma.user.create({ data: { id: 'visitor', name: 'Visitor', email: 'visitor@example.com', emailVerified: true } });
});
afterEach(() => { process.env = { ...environment }; jest.resetModules(); });

/** Each program fixes its extension once, so every case needs its own copy of the modules. */
async function start(extension: Partial<ServerExtension>) {
  jest.resetModules();
  const { communityExtension, installServerExtension } = await import('../../serverExtension');
  // The policy decides the edition, so this stays the community one.
  const source = { ...communityExtension, ...extension };
  installServerExtension(source);
  const [{ issueDemoSession }, { isSyntheticReportingEnabled }, { createApp }, { default: database }, { getAdsProvider }] = await Promise.all([
    import('../../services/demoSessionService'), import('../../modules/adPulse/syntheticData/syntheticData'), import('../../app'), import('../../lib/database'), import('../../modules/adPulse/providers'),
  ]);
  const listSampleAccounts = () => getAdsProvider('meta').listAdAccounts({ metadata: { source: 'mock' } } as never);
  return { issueDemoSession, listSampleAccounts, isSyntheticReportingEnabled, app: createApp({ extension: source }), close: () => database.$disconnect() };
}

it('gives a session without a sign-in, a cookie or a way to renew it, only to a program that serves a demo', async () => {
  const demo = await start({ syntheticDemo: { assertOnlySyntheticData: () => Promise.resolve() } });
  expect(demo.isSyntheticReportingEnabled()).toBe(true);
  await expect(demo.listSampleAccounts()).resolves.toHaveLength(1);
  const { access, ...rest } = await demo.issueDemoSession('visitor');
  expect(rest).toEqual({});
  const me = await request(demo.app).get('/api/users/me').set('authorization', `Bearer ${access}`);
  expect([me.status, me.headers['set-cookie']]).toEqual([200, undefined]);
  const [session] = await prisma.refreshTokenSession.findMany();
  expect(session.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 60 * 1000);
  await expect(demo.issueDemoSession('stranger')).rejects.toThrow('no such person');
  await prisma.user.update({ where: { id: 'visitor' }, data: { isStaff: true } });
  await expect(demo.issueDemoSession('visitor')).rejects.toThrow('no such person');
  await demo.close();
});

it('changes nothing for another production server, whatever the setting says', async () => {
  const usual = await start({});
  expect(usual.isSyntheticReportingEnabled()).toBe(false);
  await expect(usual.listSampleAccounts()).rejects.toThrow('before using it in production');
  await expect(usual.issueDemoSession('visitor')).rejects.toThrow('Only a demo');
  expect(await prisma.refreshTokenSession.count()).toBe(0);
  await usual.close();
});

it('needs the setting as well', async () => {
  process.env.ADPULSE_SYNTHETIC_DEMO = 'false';
  const demo = await start({ syntheticDemo: { assertOnlySyntheticData: () => Promise.resolve() } });
  expect(demo.isSyntheticReportingEnabled()).toBe(false);
  await expect(demo.issueDemoSession('visitor')).rejects.toThrow('Only a demo');
  await demo.close();
});
