import { fork } from 'node:child_process';
import { join } from 'node:path';
import prisma from '../../lib/database';
import { acquireProviderPermit, acquireProviderReadPermit, getProviderRequestStats, recordProviderThrottle, resetProviderThrottle } from '../../lib/providerThrottle';

const target = { provider: 'reddit' as const, bucket: 'reddit' };
const never = new AbortController().signal;
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
type Held = { workspace: string; from: number; to: number; error?: string };

/** Starts real API processes together and collects when each request held a permit. */
async function runReplicas(count: number, workspaces: string[], holdMs: number): Promise<Held[]> {
  const children = Array.from({ length: count }, () => fork(
    join(__dirname, '../helpers/providerReplica.ts'), [JSON.stringify({ ...target, workspaces, holdMs })],
    { env: { ...process.env }, execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] },
  ));
  const next = (child: (typeof children)[number]) => new Promise<unknown>((resolve, reject) => {
    child.once('message', resolve);
    child.once('exit', (code) => reject(new Error(`A replica stopped with code ${code}`)));
  });
  try {
    await Promise.all(children.map(next));
    const results = children.map(next);
    children.forEach((child) => child.send('go'));
    const held = (await Promise.all(results) as Held[][]).flat();
    await Promise.all(children.map((child) => child.exitCode === null && new Promise((resolve) => { child.once('exit', resolve); })));
    return held;
  } finally {
    children.forEach((child) => child.kill());
  }
}

function peak(held: Held[]) {
  const changes = held.flatMap(({ from, to }) => [[from, 1], [to, -1]] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  return changes.reduce((most, [, change]) => { active += change; return Math.max(most, active); }, 0);
}

beforeEach(() => {
  process.env.ADPULSE_PROVIDER_SHARED_LIMITS = 'true';
  process.env.ADPULSE_PROVIDER_CONCURRENCY = '4';
  process.env.ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY = '2';
});
afterEach(() => {
  resetProviderThrottle();
  for (const name of ['ADPULSE_PROVIDER_SHARED_LIMITS', 'ADPULSE_PROVIDER_CONCURRENCY', 'ADPULSE_PROVIDER_WORKSPACE_CONCURRENCY']) delete process.env[name];
});

describe('provider limits across API replicas', () => {
  const workspaces = Array.from({ length: 16 }, (_, index) => `w${index % 4}`);

  it('holds the provider and workspace limits for three processes together', async () => {
    // Without the shared limits each process counts alone. This shows that the test can see an excess.
    process.env.ADPULSE_PROVIDER_SHARED_LIMITS = 'false';
    expect(peak(await runReplicas(3, workspaces, 60))).toBeGreaterThan(4);

    process.env.ADPULSE_PROVIDER_SHARED_LIMITS = 'true';
    const held = await runReplicas(3, workspaces, 60);
    expect(held).toHaveLength(48);
    expect(held.filter(({ error }) => error)).toEqual([]);
    expect(peak(held)).toBeGreaterThan(2);
    expect(peak(held)).toBeLessThanOrEqual(4);
    for (const workspace of new Set(workspaces)) expect(peak(held.filter((entry) => entry.workspace === workspace))).toBeLessThanOrEqual(2);
    expect(await prisma.adPulseProviderPermit.count()).toBe(0);
  }, 30_000);

  it('tells every replica about a pause, for the workspace that was throttled', async () => {
    recordProviderThrottle(target, 'w1', { response: { status: 429, headers: { 'retry-after': '120' } } });
    for (let tries = 0; tries < 50 && !await prisma.adPulseProviderCooldown.count(); tries += 1) await sleep(10);

    expect(await runReplicas(1, ['w1', 'w2'], 1)).toEqual([
      { workspace: 'w1', error: 'ProviderThrottledError' },
      { workspace: 'w2', from: expect.any(Number), to: expect.any(Number) },
    ]);
    // A write goes out under its own caller's rules.
    (await acquireProviderPermit(target, 'w1', never, 1_000))();
  }, 15_000);

  it('frees the places of a process that died, and lets a caller stop waiting', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    await prisma.adPulseProviderPermit.createMany({ data: ['1', '2', '3', '4'].map((id) => ({ id, bucket: 'reddit', workspaceId: `gone-${id}`, expiresAt })) });
    const caller = new AbortController();
    const waiting = acquireProviderReadPermit(target, 'w1', caller.signal, 1_000);
    await sleep(120);
    caller.abort(new Error('left'));
    await expect(waiting).rejects.toThrow('left');
    expect(await prisma.adPulseProviderPermit.count()).toBe(4);

    await prisma.adPulseProviderPermit.updateMany({ where: { id: '1' }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    const release = await acquireProviderReadPermit(target, 'w1', never, 1_000);
    expect(await prisma.adPulseProviderPermit.count({ where: { id: '1' } })).toBe(0);
    release();
  });

  it('keeps the limits of the process when the database does not answer', async () => {
    await prisma.$executeRaw`ALTER TABLE "AdPulseProviderPermit" RENAME TO "AdPulseProviderPermitGone"`;
    try {
      const release = await acquireProviderReadPermit(target, 'w1', never, 1_000);
      expect(getProviderRequestStats().active).toBe(1);
      release();
    } finally {
      await prisma.$executeRaw`ALTER TABLE "AdPulseProviderPermitGone" RENAME TO "AdPulseProviderPermit"`;
    }
  });
});
